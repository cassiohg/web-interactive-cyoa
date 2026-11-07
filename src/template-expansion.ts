import type { Diagnostics } from './diagnostics';
import { HTML_NAMESPACE_URI } from './constants';
import { PROVIDED_ATTRIBUTES, type CapturedAttributes } from './configuration-data';
import { createConfigurationProcessor } from './configuration-processing';
import type { createTemplateNestingGuard } from './template-nesting';
import type { SavedTemplate } from './template-discovery';
import { readConfigurationDefinition } from './configuration-definitions';
import {
	createCopyResolutionBatch, materializeConfiguration, serializeConfiguration, type ConfigurationOwner,
} from './configuration-copying';
import { createScopeFactory, EMPTY_SCOPE, type ScopeContext } from './configuration-scopes';

/** One instance's captured attributes and expansion metadata, keyed by its actual element in preparation. */
export interface PreparedInstance {
	readonly attributes: CapturedAttributes;
	readonly template: SavedTemplate;
	/** Captured after template defaults, before later validation or attribute removal. */
	readonly selectablePresent: boolean;
	/** Captured after template defaults, before later validation or attribute removal. */
	readonly selectedPresent: boolean;
}

/** New elements keyed to their records populated directly during preparation. */
export interface PreparationResult {
	readonly instances: Map<Element, PreparedInstance>;
	/** Recognized provided elements, including those with no dynamic attributes; excludes the already handled wic-debug. */
	readonly providedElements: Map<Element, CapturedAttributes>;
}

/**
 * Applies one saved template's defaults and resolved content to an instance.
 * Nested expansion belongs to the caller, which enforces the nesting limit throughout the nested operation.
 *
 * @param element Instance whose direct replacements supply content for this expansion.
 * @param template Saved definition already matched to this instance by its caller.
 * @param allocateId Shared runtime allocator that preserves authored IDs and assigns missing ones.
 * @returns Saved metadata and an attribute map seeded with inherited definitions for the caller's capture step.
 */
export function expandInstance(
	element: Element,
	template: SavedTemplate,
	allocateId: (element: Element) => string,
): PreparedInstance {
	// Retain direct sources before replacing content; later same-name sources take precedence.
	const replacements = new Map<string, Element>();
	Array.from(element.children).forEach(child => {
		if (child.localName !== 'replacement') return;
		const name = child.getAttribute('for');
		if (name !== null) replacements.set(name, child);
	});

	// Inherit accepted defaults, sharing their syntax-checked definitions while preserving every authored override.
	const attributes: CapturedAttributes = new Map();
	template.attributes.forEach((value, name) => {
		if (name === 'id' || element.hasAttribute(name)) return;
		element.setAttribute(name, value);
		const configuration = template.configurations.get(name);
		if (configuration) {
			attributes.set(name, {
				kind: configuration.kind, originalValue: value, resolvedValue: value, definition: configuration.definition,
			});
		}
	});
	allocateId(element);

	// Keep the instance's attribute storage and saved presence together before later validation or cleanup.
	const record: PreparedInstance = {
		attributes,
		template,
		selectablePresent: element.hasAttribute('selectable'),
		selectedPresent: element.hasAttribute('selected'),
	};

	// Capture only original placeholders, including forwarding layers but excluding native template content.
	const content = template.cloneContent();
	const placeholders = content.querySelectorAll('placeholder[for]');
	placeholders.forEach(placeholder => {
		// An earlier replacement may have discarded this placeholder along with its enclosing default.
		if (!content.contains(placeholder)) return;
		const replacement = replacements.get(placeholder.getAttribute('for')!);

		if (replacement) {
			// Give each destination independent copies; supplied placeholders are outside the captured set.
			placeholder.replaceWith(...Array.from(replacement.childNodes, child => child.cloneNode(true)));
		} else {
			// Promote the original default children so their surviving placeholders remain in this pass.
			placeholder.replaceWith(...Array.from(placeholder.childNodes));
		}
	});

	// Replace only this instance's content, preserving nested replacement wrappers for their later callers.
	element.replaceChildren(content);
	return record;
}

/**
 * Creates one template expansion and configuration preparation operation for an initial document and later subtrees.
 * Each instance expands before its own substitution; its resolved scope ID is available before visiting descendants.
 * Retain this operation so later calls reuse saved scope IDs after configuration cleanup or DOM attribute changes.
 *
 * @param templates Previously discovered definitions keyed by browser-normalized HTML tag names.
 * @param allocateId Shared runtime allocator reused by expansion and scope preparation.
 * @param guard Shared nesting guard that counts occurrences through their complete nested expansion.
 * @param diagnostics Shared reporting service for scope, source syntax and copy-resolution errors.
 * @param keepConfigurations Saved flag controlling removal or accepted-value presentation of configurations.
 * @returns An operation accepting a document, fragment or element root and returning only its new preparation records.
 * Prepare the initial document before later subtree calls; external ancestor scopes use saved IDs and actual positions.
 * Already prepared elements are traversed without expanding or substituting them again.
 */
export function createPreparation(
	templates: ReadonlyMap<string, SavedTemplate>,
	allocateId: (element: Element) => string,
	guard: ReturnType<typeof createTemplateNestingGuard>,
	diagnostics: Diagnostics,
	keepConfigurations: boolean,
): (root: Document | DocumentFragment | Element) => PreparationResult {
	// Scope/traversal bookkeeping uses weak keys; the separate source registry retains eligible definitions.
	const preparedElements = new WeakSet<Element>();
	const preparedScopeIds = new WeakMap<Element, string>();

	// Definitions outlive local results and removed template/clipboard elements; each later batch creates fresh links.
	const sources = new Map<string, ConfigurationOwner>();
	const extendScope = createScopeFactory();
	for (const template of templates.values()) {
		sources.set(template.id, {
			element: template.element, id: template.id, attributes: template.configurations, scope: EMPTY_SCOPE,
			copyable: true, receiver: false,
		});
		if (!keepConfigurations) template.element.remove();
	}

	// Configuration capture receives shared ancestor context and leaves expression/list parameters reusable.
	const configuration = createConfigurationProcessor(diagnostics);

	/** Keeps generated identities distinct from saved sources whose declaration or wrapper has left the DOM. */
	function allocatePreparedId(element: Element): string {
		if (element.hasAttribute('id')) return allocateId(element);
		let id = allocateId(element);
		while (sources.has(id)) {
			element.removeAttribute('id');
			id = allocateId(element);
		}
		return id;
	}

	/** Ensures a present scope has an ID and reports whether traversal must save and propagate its final identity. */
	function prepareScope(element: Element): boolean {
		// Attribute presence establishes a scope; unrelated elements need no ID or diagnostics.
		const scopeValue = element.getAttribute('scope');
		if (scopeValue === null) return false;

		// Share allocation with expansion while preserving authored IDs, including empty and dynamic values.
		allocatePreparedId(element);
		if (scopeValue !== '') {
			// Report the original ignored value before this element's attribute path can change it.
			diagnostics.warn({
				source: element,
				attributeName: 'scope',
				attributeValue: scopeValue,
				reason: 'The scope attribute ignores its value.',
			});
		}

		// Scope presence remains true even for an empty ID; traversal saves the final ID after substitution.
		return true;
	}

	return root => {
		// Keep records for this preparation separate from all earlier instances and provided elements.
		const result: PreparationResult = { instances: new Map(), providedElements: new Map() };
		const owners: ConfigurationOwner[] = [];

		// Follow actual external ancestry using saved scopes, even after their attributes have been removed or edited.
		const ancestorScopeIds: string[] = [];
		for (let ancestor = root.parentElement; ancestor; ancestor = ancestor.parentElement) {
			const scopeId = preparedScopeIds.get(ancestor);
			if (scopeId !== undefined) ancestorScopeIds.push(scopeId);
		}
		let ancestorScope = EMPTY_SCOPE;
		for (let index = ancestorScopeIds.length - 1; index >= 0; index--) {
			ancestorScope = extendScope(ancestorScope, ancestorScopeIds[index]!);
		}

		// These traversal helpers coordinate the current batch's element visits and scope lifecycle.
		function visit(element: Element, scope: ScopeContext): void {
			// Native declarations stay inert; prepared elements retain their configuration and instance records.
			const isHtml = element.namespaceURI === HTML_NAMESPACE_URI;
			if (isHtml && element.localName === 'template') return;
			if (preparedElements.has(element)) {
				const scopeId = preparedScopeIds.get(element);
				return visitChildren(element, scopeId === undefined ? scope : extendScope(scope, scopeId));
			}

			// Ordinary and provided elements share the same scope-aware walk without creating instance records.
			const template = isHtml ? templates.get(element.localName) : undefined;
			if (!template) return visitUnpreparedElement(element, scope);

			// Refuse excess invocations before any preparation; accepted parents remain active through their descendants.
			guard(template, element, () => {
				const instance = expandInstance(element, template, allocatePreparedId);
				result.instances.set(element, instance);
				visitUnpreparedElement(element, scope, instance);
			});
		}

		function visitUnpreparedElement(element: Element, scope: ScopeContext, instance?: PreparedInstance): void {
			// Prepare shared scope context before dispatching the work specific to this element's kind.
			const scopePresent = prepareScope(element);
			let ordinaryDirective = false;
			if (instance) {
				configuration.processInstanceConfiguration(element, scope, instance.attributes);
			} else if (element.namespaceURI === HTML_NAMESPACE_URI && PROVIDED_ATTRIBUTES[element.localName]) {
				configuration.processProvidedConfiguration(element, scope, result.providedElements);
			} else if (element.namespaceURI === HTML_NAMESPACE_URI && !element.localName.startsWith('wic-')) {
				ordinaryDirective = configuration.processOrdinaryAttributes(element, scope);
			}
			const attributes = instance?.attributes ?? result.providedElements.get(element);
			if (attributes) {
				const clipboard = element.localName === 'wic-clipboard';
				const owner: ConfigurationOwner = {
					element, attributes, id: attributes.get('id')?.resolvedValue ?? null, scope,
					copyable: !!instance || clipboard, receiver: !clipboard,
				};
				owners.push(owner);
				if (owner.id !== null) sources.set(owner.id, owner);
			}

			// Preparation saves this element's final scope ID after its attributes resolve against ancestor scopes.
			// Descendants and later subtree calls use this saved identity after directive removal or later ID edits.
			if (scopePresent) preparedScopeIds.set(element, element.id);

			// Directive cleanup follows scope capture so descendants and later subtree calls retain the prepared identity.
			if (!keepConfigurations) {
				if (scopePresent) element.removeAttribute('scope');
				if (ordinaryDirective) element.removeAttribute('wic-dynamic');
			}

			// Preparation records this element before visiting its children so later calls cannot process it again.
			preparedElements.add(element);
			visitChildren(element, scopePresent ? extendScope(scope, element.id) : scope);
		}

		// Read children only after their parent's expansion has produced the content that will survive.
		function visitChildren(parent: ParentNode, scope: ScopeContext): void {
			Array.from(parent.children).forEach(child => visit(child, scope));
		}

		// Include an element root itself; documents and fragments supply their child elements.
		if ('localName' in root) visit(root, ancestorScope);
		else visitChildren(root, ancestorScope);

		// Syntax validation starts after traversal has established every owner and ID; inherited definitions are shared.
		for (const owner of owners) {
			for (const [name, attribute] of owner.attributes) {
				if (!attribute.kind || attribute.definition !== undefined) continue;
				attribute.definition = readConfigurationDefinition(
					owner.element, name, attribute.kind, attribute.originalValue, diagnostics,
				);
			}
		}

		// The batch resolves only new receivers; retained definitions can be reconsidered in their receiving scope.
		const batch = createCopyResolutionBatch(sources, owners.filter(owner => owner.receiver), diagnostics);
		for (const owner of owners) {
			for (const [name, attribute] of owner.attributes) {
				if (attribute.kind) {
					if (owner.receiver) {
						attribute.resolved = materializeConfiguration(batch.get(owner, name));
						attribute.resolvedValue = serializeConfiguration(attribute.resolved);
					} else attribute.resolvedValue = attribute.definition?.text ?? '';
				}
				if (name === 'id') continue;
				const rejected = attribute.kind && (!attribute.definition ||
					(owner.receiver && attribute.resolved === null && attribute.definition.kind === 'expression' &&
						attribute.definition.parts !== null));
				if (!keepConfigurations || rejected) owner.element.removeAttribute(name);
				else owner.element.setAttribute(name, attribute.resolvedValue);
			}
		}

		// Saved clipboard sources survive wrapper promotion, which happens after their descendant scopes and records settle.
		if (!keepConfigurations) {
			for (const owner of owners) {
				if (owner.element.localName === 'wic-clipboard') {
					owner.element.replaceWith(...Array.from(owner.element.childNodes));
				}
			}
		}

		return result;
	};
}
