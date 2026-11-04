import type { Diagnostics } from './diagnostics';
import { HTML_NAMESPACE_URI } from './constants';
import { captureConfiguration } from './configuration-capture';
import type { CapturedAttributes } from './configuration-data';
import { extractConfiguration } from './configuration-extraction';
import { parseConfigurationExpressions } from './configuration-parsing';
import {
	createAndRegisterInstanceState,
	finalizeConfigurationAttributes,
	finalizePendingConfigurationAttributes,
	registerParsedConfiguration,
	removeClipboardWrapper,
	resolveAvailableListCopies,
	resolvePendingListCopies,
	validateControlConfiguration,
	validateLocalConfiguration,
} from './configuration-processing';
import {
	isProvidedConfigurationElement,
	prepareScope,
	substituteInstanceDynamicAttributes,
	substituteOrdinaryDynamicAttributes,
	substituteProvidedDynamicAttributes,
} from './dynamic-parameters';
import type { createTemplateNestingGuard } from './template-nesting';
import type { SavedTemplate } from './template-discovery';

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
 * @returns One record containing saved metadata and an empty attribute map for the caller's configuration processing.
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

	// Inherit all defaults except the declaration ID, preserving even empty instance overrides.
	template.attributes.forEach((value, name) => {
		if (name !== 'id' && !element.hasAttribute(name)) element.setAttribute(name, value);
	});
	allocateId(element);

	// Keep the instance's attribute storage and saved presence together before later validation or cleanup.
	const record: PreparedInstance = {
		attributes: new Map(),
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
 * @param allocateId Shared runtime allocator reused by every expansion.
 * @param guard Shared nesting guard that counts occurrences through their complete nested expansion.
 * @param diagnostics Shared reporting service for scope, extraction, syntax and expression-tree errors.
 * @param keepConfigurations Saved debug flag; false removes processed directives and true preserves them.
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
	// Preserve prepared identities and scope values without keeping removed elements alive.
	const preparedElements = new WeakSet<Element>();
	const preparedScopeIds = new WeakMap<Element, string>();

	// These preparation helpers share operation services and receive each batch's result explicitly.
	/** Substitutes an expanded instance and processes configuration in its existing combined record. */
	function prepareInstance(
		element: Element,
		scopeIds: readonly string[],
		instance: PreparedInstance,
		result: PreparationResult,
	): CapturedAttributes {
		// The visit already registered this record; substitution and processing reuse its attribute storage.
		const originalValues = substituteInstanceDynamicAttributes(element, scopeIds, diagnostics);
		processConfiguration(element, instance.attributes, originalValues, result, instance);
		return instance.attributes;
	}

	/** Registers and prepares one provided element, returning its same map for post-descendant clipboard handling. */
	function prepareProvidedElement(
		element: Element,
		scopeIds: readonly string[],
		result: PreparationResult,
	): CapturedAttributes {
		// Register provided configuration storage before substitution or processing writes results into it.
		const attributes: CapturedAttributes = new Map();
		result.providedElements.set(element, attributes);

		// Consume local substitution originals immediately through the common configuration-processing sequence.
		const originalValues = substituteProvidedDynamicAttributes(element, scopeIds, diagnostics);
		processConfiguration(element, attributes, originalValues, result);
		return attributes;
	}

	/** Processes one substituted owner's configuration in its already registered attribute map. */
	function processConfiguration(
		element: Element,
		attributes: CapturedAttributes,
		originalValues: ReadonlyMap<string, string> | undefined,
		result: PreparationResult,
		instance?: PreparedInstance,
	): void {
		// Capture consumes substitution's local originals while resolved values are still available on this element.
		captureConfiguration(element, attributes, originalValues, instance !== undefined);

		// Extraction retains source text; parsing saves validated trees before the remaining local container checks.
		extractConfiguration(element, attributes, diagnostics);
		parseConfigurationExpressions(element, attributes, diagnostics);
		validateLocalConfiguration(element, attributes, diagnostics);
		if (!instance) validateControlConfiguration(element, attributes, templates, diagnostics);

		// Parsed definitions can be published now; copies must leave targets pending until their records are ready.
		registerParsedConfiguration(element, attributes);
		resolveAvailableListCopies(element, attributes, result, diagnostics);

		// Instance state storage can be registered now, while evaluation waits for the batch's registrations.
		if (instance) createAndRegisterInstanceState(element, instance);

		// Attribute presentation can finish only when saved configuration and any required list results are ready.
		finalizeConfigurationAttributes(element, attributes, keepConfigurations);
	}

	return root => {
		// Keep records for this preparation separate from all earlier instances and provided elements.
		const result: PreparationResult = { instances: new Map(), providedElements: new Map() };

		// Follow actual external ancestry using saved scopes, even after their attributes have been removed or edited.
		const ancestorScopeIds: string[] = [];
		for (let ancestor = root.parentElement; ancestor; ancestor = ancestor.parentElement) {
			const scopeId = preparedScopeIds.get(ancestor);
			if (scopeId !== undefined) ancestorScopeIds.push(scopeId);
		}

		// These traversal helpers coordinate the current batch's element visits and scope lifecycle.
		function visit(element: Element, scopeIds: readonly string[]): void {
			// Native declarations stay inert; prepared elements retain their configuration and instance records.
			const isHtml = element.namespaceURI === HTML_NAMESPACE_URI;
			if (isHtml && element.localName === 'template') return;
			if (preparedElements.has(element)) {
				const scopeId = preparedScopeIds.get(element);
				return visitChildren(element, scopeId === undefined ? scopeIds : [scopeId, ...scopeIds]);
			}

			// Ordinary and provided elements share the same scope-aware walk without creating instance records.
			const template = isHtml ? templates.get(element.localName) : undefined;
			if (!template) return visitUnpreparedElement(element, scopeIds);

			// Refuse excess invocations before any preparation; accepted parents remain active through their descendants.
			guard(template, element, () => {
				const instance = expandInstance(element, template, allocateId);
				result.instances.set(element, instance);
				visitUnpreparedElement(element, scopeIds, instance);
			});
		}

		function visitUnpreparedElement(element: Element, scopeIds: readonly string[], instance?: PreparedInstance): void {
			// Prepare shared scope context before dispatching the work specific to this element's kind.
			const scopeId = prepareScope(element, allocateId, diagnostics);
			let attributes: CapturedAttributes | undefined;
			let ordinaryDirective = false;
			if (instance) {
				attributes = prepareInstance(element, scopeIds, instance, result);
			} else if (isProvidedConfigurationElement(element)) {
				attributes = prepareProvidedElement(element, scopeIds, result);
			} else if (element.namespaceURI === HTML_NAMESPACE_URI && !element.localName.startsWith('wic-')) {
				ordinaryDirective = substituteOrdinaryDynamicAttributes(element, scopeIds, diagnostics);
			}

			// Preparation saves this element's final scope ID after its attributes resolve against ancestor scopes.
			// Descendants and later subtree calls use this saved identity after directive removal or later ID edits.
			if (scopeId !== undefined) preparedScopeIds.set(element, element.id);

			// This visit removes only the directives it processed because later configuration parsing does not use them.
			// The saved debug flag preserves those directives without requiring preparation to read debug elements again.
			if (!keepConfigurations) {
				if (scopeId !== undefined) element.removeAttribute('scope');
				if (ordinaryDirective) element.removeAttribute('wic-dynamic');
			}

			// Preparation records this element before visiting its children so later calls cannot process it again.
			preparedElements.add(element);
			visitChildren(element, scopeId === undefined ? scopeIds : [element.id, ...scopeIds]);

			// Moving the clipboard’s children into its parent must wait until its current children have
			// completed this same preparation traversal.
			if (attributes && element.localName === 'wic-clipboard' && !keepConfigurations) {
				removeClipboardWrapper(element, attributes);
			}
		}

		// Read children only after their parent's expansion has produced the content that will survive.
		function visitChildren(parent: ParentNode, scopeIds: readonly string[]): void {
			Array.from(parent.children).forEach(child => visit(child, scopeIds));
		}

		// Include an element root itself; documents and fragments supply their child elements.
		if ('localName' in root) visit(root, ancestorScopeIds);
		else visitChildren(root, ancestorScopeIds);

		// These empty batch operations wait until traversal has registered every owner that can satisfy a forward copy.
		resolvePendingListCopies(result, diagnostics);
		finalizePendingConfigurationAttributes(result, keepConfigurations);
		return result;
	};
}
