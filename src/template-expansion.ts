import type { Diagnostics } from './diagnostics';
import {
	isProvidedConfigurationElement,
	prepareScope,
	substituteInstanceDynamicAttributes,
	substituteOrdinaryDynamicAttributes,
	substituteProvidedDynamicAttributes,
} from './dynamic-parameters';
import type { createTemplateNestingGuard } from './template-nesting';
import type { SavedTemplate } from './template-discovery';

/** One expanded instance and the configuration presence retained for its lifetime. */
export interface InstanceRecord {
	readonly element: Element;
	readonly template: SavedTemplate;
	/** Captured after template defaults, before later validation or attribute removal. */
	readonly selectablePresent: boolean;
	/** Captured after template defaults, before later validation or attribute removal. */
	readonly selectedPresent: boolean;
}

/** New elements and source values collected for later configuration processing without another document traversal. */
export interface PreparationResult {
	readonly instances: InstanceRecord[];
	/** Recognized provided elements, including those with no dynamic attributes; excludes the already handled wic-debug. */
	readonly providedElements: Element[];
	/** Authored WIC values indexed during substitution; resolved values remain in the element's attributes. */
	readonly originalAttributeValues: WeakMap<Element, ReadonlyMap<string, string>>;
}

/**
 * Applies one saved template's defaults and resolved content to an instance.
 * Nested expansion belongs to the caller, which enforces the nesting limit throughout the nested operation.
 *
 * @param element Instance whose direct replacements supply content for this expansion.
 * @param template Saved definition already matched to this instance by its caller.
 * @param allocateId Shared runtime allocator that preserves authored IDs and assigns missing ones.
 * @returns The expanded element, its saved definition, and its post-default configuration presence.
 */
export function expandInstance(
	element: Element,
	template: SavedTemplate,
	allocateId: (element: Element) => string,
): InstanceRecord {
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

	// Save presence independently of later expression validation and configuration cleanup.
	const record: InstanceRecord = {
		element,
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
 * Creates one expansion and dynamic-substitution operation for an initial document and later new subtrees.
 * Each instance expands before its own substitution; its resolved scope ID is available before visiting descendants.
 * Retain this operation so later calls reuse saved scope IDs after configuration cleanup or DOM attribute changes.
 *
 * @param templates Previously discovered definitions keyed by browser-normalized HTML tag names.
 * @param allocateId Shared runtime allocator reused by every expansion.
 * @param guard Shared nesting guard that counts occurrences through their complete nested expansion.
 * @param diagnostics Shared reporting service for scope settings and missing dynamic scope depth.
 * @param keepConfigurations Saved initial debug flag; false removes processed directives and true preserves them.
 * @returns An operation accepting a document, fragment or element root and returning only its new preparation records.
 * Prepare the initial document before later subtree calls; external ancestor scopes use their saved IDs and actual positions.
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

	return root => {
		// Keep records for this preparation separate from all earlier instances and provided elements.
		const result: PreparationResult = {
			instances: [], providedElements: [], originalAttributeValues: new WeakMap(),
		};

		// Follow actual external ancestry using saved scopes, even after their attributes have been removed or edited.
		const ancestorScopeIds: string[] = [];
		for (let ancestor = root.parentElement; ancestor; ancestor = ancestor.parentElement) {
			const scopeId = preparedScopeIds.get(ancestor);
			if (scopeId !== undefined) ancestorScopeIds.push(scopeId);
		}

		// Read children only after their parent's expansion has produced the content that will survive.
		function visitChildren(parent: ParentNode, scopeIds: readonly string[]): void {
			Array.from(parent.children).forEach(child => visit(child, scopeIds));
		}

		function prepareElement(element: Element, scopeIds: readonly string[], instance?: InstanceRecord): void {
			// Classify once for substitution and collect provided elements even when none of their values contain @.
			const scopeId = prepareScope(element, allocateId, diagnostics);
			let originalValues: ReadonlyMap<string, string> | undefined;
			let ordinaryDirective = false;
			if (instance) {
				originalValues = substituteInstanceDynamicAttributes(element, scopeIds, diagnostics);
			} else if (isProvidedConfigurationElement(element)) {
				result.providedElements.push(element);
				originalValues = substituteProvidedDynamicAttributes(element, scopeIds, diagnostics);
			} else if (element.namespaceURI === 'http://www.w3.org/1999/xhtml'
				&& !element.localName.startsWith('wic-')) {
				ordinaryDirective = substituteOrdinaryDynamicAttributes(element, scopeIds, diagnostics);
			}

			// Keep the lookup built during substitution directly; later diagnostics need no record scan or reindexing.
			if (originalValues) result.originalAttributeValues.set(element, originalValues);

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
		}

		function visit(element: Element, scopeIds: readonly string[]): void {
			// Native declarations remain inert; previously prepared elements retain their configuration and instance records.
			const isHtml = element.namespaceURI === 'http://www.w3.org/1999/xhtml';
			if (isHtml && element.localName === 'template') return;
			if (preparedElements.has(element)) {
				const scopeId = preparedScopeIds.get(element);
				return visitChildren(element, scopeId === undefined ? scopeIds : [scopeId, ...scopeIds]);
			}

			// Ordinary and provided elements share the same scope-aware walk without creating instance records.
			const template = isHtml ? templates.get(element.localName) : undefined;
			if (!template) return prepareElement(element, scopeIds);

			// Refuse excess invocations before any preparation; accepted parents remain active through their descendants.
			guard(template, element, () => {
				const instance = expandInstance(element, template, allocateId);
				result.instances.push(instance);
				prepareElement(element, scopeIds, instance);
			});
		}

		// Include an element root itself; documents and fragments supply their child elements.
		if ('localName' in root) visit(root, ancestorScopeIds);
		else visitChildren(root, ancestorScopeIds);
		return result;
	};
}
