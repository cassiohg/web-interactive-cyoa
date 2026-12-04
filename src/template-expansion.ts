import { diagnostics } from './diagnostics';
import { HTML_NAMESPACE_URI } from './constants';
import {
	INSTANCE_ATTRIBUTES, PROVIDED_ATTRIBUTES, type CapturedAttributes, type WicElementConfiguration,
} from './configuration-data';
import {
	captureInstanceConfiguration, processOrdinaryAttributes, processProvidedConfiguration,
} from './configuration-capturing';
import { readConfigurationDefinition } from './configuration-reading';
import { createTemplateNestingGuard } from './template-nesting';
import type { SavedTemplate } from './template-discovery';
import { extendScope, EMPTY_SCOPE, type IndexScope, type ScopeCache, type ScopeContext } from './configuration-scopes';
import { allocateId, type ReservedIds } from './id-allocator';
import { isInDisplayCopy } from './display-copies';
import type { PickerConfiguration } from './picker';
import type { WicElementWithTargets } from './wic-elements-with-targets';
import type { WicState } from './wic-state';
import type { InstanceStateName } from './expression-evaluation';

/** One instance's captured attributes and expansion metadata, keyed by its actual element in preparation. */
export interface PreparedInstance {
	readonly attributes: CapturedAttributes;
	readonly template: SavedTemplate;
	/** Captured after template defaults, before later validation or attribute removal. */
	readonly selectablePresent: boolean;
	/** Captured after template defaults, before later validation or attribute removal. */
	readonly selectedPresent: boolean;
	/** Behavior configuration was present after defaults and before instance validation. */
	readonly reactive: boolean;
}

/** Prepared instance with state installed during initialization and its click operation during reactivity setup. */
export type PreparedInstanceConfiguration = WicElementConfiguration & PreparedInstance & {
	readonly kind: 'instance';
	state?: Readonly<Record<InstanceStateName, boolean>>;
	/** The selected value to restore when the current force-selection ends. */
	selectedBeforeForce?: boolean;
	/** State fields to exclude from the one-time DOM update after reference resolution. */
	mutableStates?: Readonly<Record<InstanceStateName, boolean>>;
	setState?: (next: Partial<Record<InstanceStateName, boolean>>) => void;
	toggleSelection?: () => void;
	changeSelection?: (selected: boolean) => boolean;
};

/** Complete configuration for an element prepared by traversal. */
export type PreparedElementConfiguration = (WicElementWithTargets
	| (WicElementConfiguration & { readonly kind: 'provided' })
	| PreparedInstanceConfiguration) & { disposeReactivity?: () => void };

/** Configurations for one traversal, with target-bearing configurations indexed in both maps. */
export interface PreparationBatch {
	readonly wicElementsConfigurations: ReadonlyMap<Element, PreparedElementConfiguration>;
	readonly wicElementsWithTargets: ReadonlyMap<Element, WicElementWithTargets>; /* A subset of wicElementsConfigurations
	* containing only elements that have reference to other elements
	* because they can be iterated by specific validation function that needs to happens after elements traversal, 
	* unlike most validation that happens during traversal. This subset produces a smaller iteration than
	* wicElementsConfigurations which holds all WIC elements.
	*/
}

/**
 * Applies one saved template's defaults and resolved content to an instance.
 * Nested expansion belongs to the caller, which enforces the nesting limit throughout the nested operation.
 *
 * @param element Instance whose direct replacements supply content for this expansion.
 * @param template Saved definition already matched to this instance by its caller.
 * @param reservedIds Saved source IDs to avoid when generating an ID.
 * @returns Saved metadata and an attribute map seeded with inherited definitions for the caller's capture step.
 */
export function expandInstance(
	element: Element,
	template: SavedTemplate,
	reservedIds?: ReservedIds,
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
	// Keep the instance's attribute storage and saved presence together before later validation or cleanup.
	const selectablePresent = element.hasAttribute('selectable') || template.configurations.has('selectable');
	const selectedPresent = element.hasAttribute('selected');
	const reactive = selectablePresent || selectedPresent ||
		INSTANCE_ATTRIBUTES.some(([name, kind]) => kind !== undefined && element.hasAttribute(name));
	if (reactive || element.hasAttribute('scope')) allocateId(element, reservedIds);
	const record: PreparedInstance = {
		attributes, template, selectablePresent, selectedPresent, reactive,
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
 * Expands templates and prepares configuration definitions for an initial document or later subtree.
 * Each instance expands before its own substitution; its resolved scope ID is available before visiting descendants.
 *
 * @param root Document, fragment or element to visit.
 * @param state Saved templates, sources and dynamic parameter scopes shared across traversals.
 * @param guard Active expansion limit, shared through nested detached picker sources.
 * @param preparePicker Optional callback for expanding a picker encountered in a detached source.
 * @returns Newly prepared configurations and the subset whose target references need resolution.
 */
export function traverseElements(
	root: Document | DocumentFragment | Element, state: WicState,
	guard = createTemplateNestingGuard(state.templateNestingLimit),
	preparePicker?: (configuration: PickerConfiguration) => void,
): PreparationBatch {
	const {
		templates, sources, preparedElements, preparedScopeIds, preparedIndexScopes, keepConfigurations, parameters,
	} = state;
	// Retain scope contexts through their configurations, so removing a clone releases its generated scope IDs.
	const scopeCache: ScopeCache = new WeakMap();
	const indexScopes: IndexScope[] = [];
	const indexedContexts = new Map<ScopeContext, ScopeContext>();

	/** Ensures a present scope has an ID and reports whether traversal must save and propagate its final identity. */
	function prepareScope(element: Element): boolean {
		// Attribute presence establishes a scope; unrelated elements need no ID or diagnostics.
		const scopeValue = element.getAttribute('scope');
		if (scopeValue === null) return false;

		// Share allocation with expansion while preserving authored IDs, including empty and dynamic values.
		allocateId(element, sources);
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

	// Keep records for this preparation separate from all earlier instances and provided elements.
	const wicElementsConfigurations = new Map<Element, PreparedElementConfiguration>();
	const wicElementsWithTargets = new Map<Element, WicElementWithTargets>();
	if (isInDisplayCopy(root, state.displayCopies.roots)) {
		return { wicElementsConfigurations, wicElementsWithTargets };
	}

	// Follow actual external ancestry using saved scopes, even after their attributes have been removed or edited.
	const ancestorScopeIds: string[] = [];
	for (let ancestor = root.parentElement; ancestor; ancestor = ancestor.parentElement) {
		const scopeId = preparedScopeIds.get(ancestor);
		if (scopeId !== undefined) ancestorScopeIds.push(scopeId);
		const indexScope = preparedIndexScopes.get(ancestor);
		if (indexScope) indexScopes.push(indexScope);
	}
	indexScopes.reverse();
	let ancestorScope = EMPTY_SCOPE;
	for (let index = ancestorScopeIds.length - 1; index >= 0; index--) {
		ancestorScope = extendScope(scopeCache, ancestorScope, ancestorScopeIds[index]!);
	}

	// These traversal helpers coordinate the current batch's element visits and scope lifecycle.
	function visit(element: Element, scope: ScopeContext): void {
		// Native declarations stay inert; prepared elements retain their configuration and instance records.
		if (state.displayCopies.roots.has(element)) return;
		const isHtml = element.namespaceURI === HTML_NAMESPACE_URI;
		if (isHtml && element.localName === 'template') return;
		if (preparedElements.has(element)) {
			const scopeId = preparedScopeIds.get(element);
			return visitChildren(
				element, scopeId === undefined ? scope : extendScope(scopeCache, scope, scopeId),
				preparedIndexScopes.get(element),
			);
		}

		// Ordinary and provided elements share the same scope-aware walk without creating instance records.
		const template = isHtml ? templates.get(element.localName) : undefined;
		if (!template) return visitUnpreparedElement(element, scope);

		// Refuse excess invocations before any preparation; accepted parents remain active through their descendants.
		guard(template, element, () => {
			const instance = expandInstance(element, template, sources);
			visitUnpreparedElement(element, scope, instance);
		});
	}

	function visitUnpreparedElement(element: Element, ancestorScope: ScopeContext, instance?: PreparedInstance): void {
		// Prepare shared scope context before dispatching the work specific to this element's kind.
		const scopePresent = prepareScope(element);
		const indexValue = element.getAttribute('index');
		const indexScope: IndexScope | undefined = indexValue === null ? undefined : { next: 0 };
		if (indexValue !== null && indexValue !== '') {
			diagnostics.warn({
				source: element, attributeName: 'index', attributeValue: indexValue, reason: 'The index attribute ignores its value.',
			});
		}
		const scope = scopeAtVisit(ancestorScope);
		const indexDepths = scope.indexValues ? new Set<number>() : undefined;
		const capture = { parameters, indexDepths };
		let ordinaryDirective = false;
		let configuration: PreparedElementConfiguration | undefined;
		if (instance) {
			captureInstanceConfiguration(element, scope, instance.attributes, capture);
			configuration = {
				...instance, kind: 'instance', element, id: instance.attributes.get('id')?.resolvedValue ?? null,
				scope, copyable: true, receiver: true,
			};
		} else if (element.namespaceURI === HTML_NAMESPACE_URI && PROVIDED_ATTRIBUTES[element.localName]) {
			if (element.localName === 'wic-summary' || element.localName === 'wic-picker') allocateId(element, sources);
			configuration = processProvidedConfiguration(element, scope, templates, capture);
			if (configuration.kind !== 'provided') wicElementsWithTargets.set(element, configuration);
		} else if (element.namespaceURI === HTML_NAMESPACE_URI && !element.localName.startsWith('wic-')) {
			ordinaryDirective = processOrdinaryAttributes(element, scope, capture);
		}
		// Consume each locally referenced index once before any descendant is prepared.
		if (indexDepths?.size) {
			for (const depth of indexDepths) {
				const referenced = indexScopes[indexScopes.length - depth];
				if (referenced) referenced.next++;
			}
			indexedContexts.clear();
		}
		const clipboard = configuration?.receiver === false;
		if (configuration) {
			wicElementsConfigurations.set(element, configuration);
			if (configuration.id !== null) sources.set(configuration.id, configuration);

			// Reuse inherited definitions and check clipboard syntax without binding it to a receiver.
			for (const [name, attribute] of configuration.attributes) {
				if (!attribute.kind || attribute.definition !== undefined) continue;
				attribute.definition = readConfigurationDefinition(
					element, name, attribute.kind, attribute.originalValue, clipboard, parameters,
				);
			}
		}

		// Preparation saves this element's final scope ID after its attributes resolve against ancestor scopes.
		// Descendants and later subtree calls use this saved identity after directive removal or later ID edits.
		if (scopePresent) preparedScopeIds.set(element, element.id);
		if (indexScope) preparedIndexScopes.set(element, indexScope);

		// Directive cleanup follows scope capture so descendants and later subtree calls retain the prepared identity.
		if (!keepConfigurations) {
			if (scopePresent) element.removeAttribute('scope');
			if (indexScope) element.removeAttribute('index');
			if (ordinaryDirective) element.removeAttribute('wic-dynamic');
		}

		// Preparation records this element before visiting its children so later calls cannot process it again.
		preparedElements.set(element, configuration ?? 'other');
		if (clipboard) {
			// Keep the registered source, and discard its children without preparing them in either retention mode.
			if (!keepConfigurations) element.remove();
			element.replaceChildren();
			return;
		}
		if (configuration?.kind === 'picker') preparePicker?.(configuration);
		if (configuration?.kind === 'provided' && element.localName === 'wic-counter') {
			element.replaceChildren();
			return;
		}
		visitChildren(element, scopePresent ? extendScope(scopeCache, ancestorScope, element.id) : ancestorScope, indexScope);
	}

	/** Shares the same saved values until a scope advances or the traversal changes ancestry. */
	function scopeAtVisit(ancestorScope: ScopeContext): ScopeContext {
		if (!indexScopes.length) return ancestorScope;
		let scope = indexedContexts.get(ancestorScope);
		if (!scope) {
			scope = { ...ancestorScope, indexValues: indexScopes.map(indexScope => indexScope.next) };
			indexedContexts.set(ancestorScope, scope);
		}
		return scope;
	}

	// Read children only after their parent's expansion has produced the content that will survive.
	function visitChildren(parent: ParentNode, scope: ScopeContext, indexScope?: IndexScope): void {
		if (indexScope) {
			indexScopes.push(indexScope);
			indexedContexts.clear();
		}
		try {
			Array.from(parent.children).forEach(child => visit(child, scope));
		} finally {
			if (indexScope) {
				indexScopes.pop();
				indexedContexts.clear();
			}
		}
	}

	// Include an element root itself; documents and fragments supply their child elements.
	if ('localName' in root) visit(root, ancestorScope);
	else visitChildren(root, ancestorScope);

	return { wicElementsConfigurations, wicElementsWithTargets };
}
