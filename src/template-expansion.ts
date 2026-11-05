import type { Diagnostics } from './diagnostics';
import { HTML_NAMESPACE_URI } from './constants';
import { PROVIDED_ATTRIBUTES, type CapturedAttributes } from './configuration-data';
import { createConfigurationProcessor } from './configuration-processing';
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
 * Placeholder for removing a clipboard wrapper and promoting its children after their preparation finishes.
 * @param _element HTML clipboard whose configuration is saved and whose descendants have already been visited.
 * @returns Nothing; wrapper removal is not implemented yet.
 */
function removeClipboardWrapper(_element: Element): void {}

/**
 * Creates one template expansion and configuration preparation operation for an initial document and later subtrees.
 * Each instance expands before its own substitution; its resolved scope ID is available before visiting descendants.
 * Retain this operation so later calls reuse saved scope IDs after configuration cleanup or DOM attribute changes.
 *
 * @param templates Previously discovered definitions keyed by browser-normalized HTML tag names.
 * @param allocateId Shared runtime allocator reused by expansion and scope preparation.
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

	// Configuration processing receives ancestor scope context and writes directly into the preparation maps.
	const configuration = createConfigurationProcessor(diagnostics);

	/** Ensures a present scope has an ID and reports whether traversal must save and propagate its final identity. */
	function prepareScope(element: Element): boolean {
		// Attribute presence establishes a scope; unrelated elements need no ID or diagnostics.
		const scopeValue = element.getAttribute('scope');
		if (scopeValue === null) return false;

		// Share allocation with expansion while preserving authored IDs, including empty and dynamic values.
		allocateId(element);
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
			const scopePresent = prepareScope(element);
			let ordinaryDirective = false;
			if (instance) {
				configuration.processInstanceConfiguration(element, scopeIds, instance.attributes);
			} else if (element.namespaceURI === HTML_NAMESPACE_URI && PROVIDED_ATTRIBUTES.has(element.localName)) {
				configuration.processProvidedConfiguration(element, scopeIds, result.providedElements);
			} else if (element.namespaceURI === HTML_NAMESPACE_URI && !element.localName.startsWith('wic-')) {
				ordinaryDirective = configuration.processOrdinaryAttributes(element, scopeIds);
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
			visitChildren(element, scopePresent ? [element.id, ...scopeIds] : scopeIds);

			// Clipboard promotion waits until the current children have completed this same preparation traversal.
			if (element.namespaceURI === HTML_NAMESPACE_URI && element.localName === 'wic-clipboard' && !keepConfigurations) {
				removeClipboardWrapper(element);
			}
		}

		// Read children only after their parent's expansion has produced the content that will survive.
		function visitChildren(parent: ParentNode, scopeIds: readonly string[]): void {
			Array.from(parent.children).forEach(child => visit(child, scopeIds));
		}

		// Include an element root itself; documents and fragments supply their child elements.
		if ('localName' in root) visit(root, ancestorScopeIds);
		else visitChildren(root, ancestorScopeIds);

		return result;
	};
}
