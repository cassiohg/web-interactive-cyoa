import { discardBareAttributeValue, indexAttributeDepth } from './bare-attributes';
import { HTML_NAMESPACE_URI } from './constants';
import {
	INSTANCE_ATTRIBUTES, PROVIDED_ATTRIBUTES, type CapturedAttributes, type WicElementConfiguration,
} from './configuration-data';
import {
	captureInstanceConfiguration, processOrdinaryAttributes, processProvidedConfiguration,
} from './configuration-capturing';
import { readTemplateArguments, substituteTemplateArguments, type TemplateArguments } from './template-arguments';
import { createTemplateNestingGuard } from './template-nesting';
import type { SavedTemplate } from './template-discovery';
import {
	extendScope, EMPTY_SCOPE, substituteParameterValue, type IndexScope, type ScopeCache, type ScopeContext,
} from './configuration-scopes';
import { diagnostics } from './diagnostics';
import { allocateId, type ReservedIds } from './id-allocator';
import { isInDisplayCopy } from './display-copies';
import type { IncrementConfiguration } from './increments';
import type { PickerConfiguration } from './picker';
import type { RollConfiguration } from './rolls';
import type { WicElementWithTargets } from './wic-elements-with-targets';
import type { WicState } from './wic-state';
import type { InstanceStateName } from './expression-evaluation';

const MAX_INITIAL_INDEX = Math.floor(Number.MAX_SAFE_INTEGER / 2);

/** One instance's captured attributes and expansion metadata, keyed by its actual element in preparation. */
export interface PreparedInstance {
	readonly attributes: CapturedAttributes;
	readonly template: SavedTemplate;
	/** Captured after template defaults, before later validation or attribute removal. */
	readonly selectablePresent: boolean;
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
export type PreparedElementConfiguration = (WicElementWithTargets | IncrementConfiguration | RollConfiguration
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

/** Adds the last direct replacement for each name that nearer sources left open. */
function collectReplacements(parent: ParentNode, incoming = new Map<string, Element>()): Map<string, Element> {
	// Walking backwards selects the last direct replacement while preserving every nearer source's priority.
	for (let child = parent.lastElementChild; child; child = child.previousElementSibling) {
		if (child.localName !== 'r!') continue;
		const name = child.getAttribute('for');
		if (name !== null && !incoming.has(name)) incoming.set(name, child);
	}
	return incoming;
}

/** Tracks only attributes that still need substitutions after the current traversal. */
interface Expansion {
	readonly templates: ReadonlyMap<string, SavedTemplate>;
	pending?: WeakMap<Attr, readonly TemplateArguments[]>;
}

/** A replacement can forward a nested receiver through several templates before its final location is known. */
function cloneReplacement(replacement: Element, expansion?: Expansion): Node[] {
	const pending = expansion?.pending;
	if (!pending) return Array.from(replacement.childNodes, child => child.cloneNode(true));

	// cloneNode copies the attribute strings. Carry their pending declarations over to the new attributes too.
	const clone = replacement.cloneNode(true) as Element;
	const originals = replacement.querySelectorAll('*');
	const copies = clone.querySelectorAll('*');
	originals.forEach((original, index) => {
		for (const attribute of original.attributes) {
			const args = pending.get(attribute);
			if (args) pending.set(copies[index]!.getAttributeNode(attribute.name)!, args);
		}
	});
	return Array.from(clone.childNodes);
}

/** Resolves one template's placeholders before collecting any replacements to pass to its base. */
function replacePlaceholders(
	content: DocumentFragment, replacements?: ReadonlyMap<string, Element>, expansion?: Expansion,
): void {
	// Capture the original named elements, including forwarding layers but excluding native template content.
	const namedElements = content.querySelectorAll('[for]');
	namedElements.forEach(placeholder => {
		if (placeholder.localName !== 'p?') return;
		// An earlier replacement may have discarded this placeholder along with its enclosing default.
		if (!content.contains(placeholder)) return;
		const replacement = replacements?.get(placeholder.getAttribute('for')!);

		if (replacement) {
			// Give each destination independent copies; supplied placeholders are outside the captured set.
			placeholder.replaceWith(...cloneReplacement(replacement, expansion));
		} else {
			// Promote the original default children so their surviving placeholders remain in this pass.
			placeholder.replaceWith(...Array.from(placeholder.childNodes));
		}
	});
}

/** Applies only defaults supplied by this declaration, using the values it received from nearer specializations. */
function applyTemplateDefaults(
	element: Element, attributes: CapturedAttributes, current: SavedTemplate, args?: TemplateArguments,
): void {
	for (const [name, value] of current.attributes) {
		// An authored or already applied attribute wins even when empty.
		if (name === 'id' || element.hasAttribute(name)) continue;

		// The HTML parser accepts some index attribute names that setAttribute rejects.
		const indexAttribute = current.indexAttributes?.get(name);
		if (indexAttribute) {
			element.setAttributeNode(indexAttribute.cloneNode() as Attr);
			continue;
		}

		// Defaults use only the declaring template's arguments, even when the words occur solely in copied text.
		const configuration = current.configurations.get(name);
		if (configuration) {
			const attribute = { ...configuration };
			if (args) attribute.templateArguments = [args];
			attributes.set(name, attribute);
			element.setAttribute(name, value);
		} else {
			element.setAttribute(name, args ? substituteTemplateArguments(value, args.matcher, args.values) : value);
		}
	}
}

/** Substitute markup now and leave each receiver's expression and list strings intact until copying finishes. */
function applyContentArguments(content: DocumentFragment, args: TemplateArguments, expansion?: Expansion): void {
	for (const child of content.querySelectorAll('*')) {
		const definitions = child.namespaceURI === HTML_NAMESPACE_URI
			? PROVIDED_ATTRIBUTES[child.localName] ?? (expansion?.templates.has(child.localName) ? INSTANCE_ATTRIBUTES : undefined)
			: undefined;
		for (const attribute of child.attributes) {
			if ((definitions === INSTANCE_ATTRIBUTES && attribute.name === 'with') ||
				definitions?.some(([name, kind]) => kind && attribute.name === name)) {
				if (expansion) {
					const pending = expansion.pending ??= new WeakMap();
					const earlier = pending.get(attribute);
					pending.set(attribute, earlier ? [...earlier, args] : [args]);
				}
				continue;
			}
			const value = substituteTemplateArguments(attribute.value, args.matcher, args.values);
			if (value !== attribute.value) attribute.value = value;
		}
	}
}

/** Resolves one inheritance chain. Only retained instances supply an attribute map for applying defaults. */
function resolveTemplateContent(
	element: Element, template: SavedTemplate, attributes?: CapturedAttributes, expansion?: Expansion,
): DocumentFragment | undefined {
	const keep = element.getAttributeNode('keep-content');
	if (keep) discardBareAttributeValue(keep);
	const keepContent = keep || template.keepContent;
	const replacements = keepContent ? undefined : collectReplacements(element);
	const incoming = readTemplateArguments(element, 'with') ?? new Map<string, string>();

	// Enclosing templates substitute only assignment values, so inserted separators cannot create entries.
	const assignments = element.getAttributeNode('with');
	const passes = assignments && expansion?.pending?.get(assignments);
	if (passes) {
		for (const { matcher, values } of passes) {
			for (const [name, value] of incoming) incoming.set(name, substituteTemplateArguments(value, matcher, values));
		}
	}

	let current = template;
	for (;;) {
		const content = replacements && current.cloneContent();
		if (content) replacePlaceholders(content, replacements, expansion);

		// Each deferred pass needs its own values. Local defaults never enter the forwarded inputs.
		let args: TemplateArguments | undefined;
		if (current.argumentMatcher) {
			const values = new Map(current.argumentDefaults);
			for (const name of values.keys()) {
				const supplied = incoming.get(name);
				if (supplied !== undefined) values.set(name, supplied);
			}
			args = { matcher: current.argumentMatcher, values };
		}
		if (attributes) applyTemplateDefaults(element, attributes, current, args);
		if (content && args) applyContentArguments(content, args, expansion);
		if (!current.baseTemplate) return content;

		// Discovery has already selected the last valid assignment for each name in this declaration.
		if (current.assignments) {
			for (const [name, value] of current.assignments) {
				if (!incoming.has(name)) {
					incoming.set(name, args ? substituteTemplateArguments(value, args.matcher, args.values) : value);
				}
			}
		}
		if (content) collectReplacements(content, replacements);
		current = current.baseTemplate;
	}
}

/**
 * Applies the defaults and resolved content to a template instance that retains its element.
 * Nested expansion belongs to the caller, which enforces the nesting limit throughout the nested operation.
 *
 * @param element Instance whose with attribute supplies arguments and whose direct children can supply replacements.
 * @param template Saved definition already matched to this instance by its caller.
 * @param reservedIds Saved source IDs to avoid when generating an ID.
 * @param expansion Current traversal and pending arguments for cloned attributes.
 * @returns Saved metadata and an attribute map seeded with inherited defaults for the caller's capture step.
 */
export function expandInstance(
	element: Element,
	template: SavedTemplate,
	reservedIds?: ReservedIds,
	expansion?: Expansion,
): PreparedInstance {
	// Each declaration supplies its defaults before passing any new argument values to its base.
	const attributes: CapturedAttributes = new Map();
	const content = resolveTemplateContent(element, template, attributes, expansion);

	// Save selectable presence and determine reactivity before later validation or cleanup.
	const selectablePresent = element.hasAttribute('selectable');
	const reactive = selectablePresent ||
		INSTANCE_ATTRIBUTES.some(([name, kind]) => kind !== undefined && element.hasAttribute(name));
	if (reactive || element.hasAttribute('scope')) allocateId(element, reservedIds);
	const record: PreparedInstance = {
		attributes, template, selectablePresent, reactive,
	};

	// Replace only this instance's content, preserving nested replacement wrappers for their later callers.
	if (content) element.replaceChildren(content);
	return record;
}

/**
 * Expands templates and prepares configuration definitions for an initial document or later subtree.
 * Each instance expands before dynamic substitution. Its resolved scope ID is available before visiting descendants.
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
	const index = parameters.strings.index;
	const expansion: Expansion = { templates };
	// Retain scope contexts through their configurations, so removing a clone releases its generated scope IDs.
	const scopeCache: ScopeCache = new WeakMap();
	const indexScopes: IndexScope[] = [];
	const indexedContexts = new Map<ScopeContext, ScopeContext>();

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
			if (template.unwrap) {
				// Promote the resolved content and visit its elements before continuing to the next sibling.
				const content = resolveTemplateContent(element, template, undefined, expansion);
				const children = Array.from((content ?? element).children);
				if (content) element.replaceWith(content);
				else element.replaceWith(...Array.from(element.childNodes));
				for (const child of children) visit(child, scope);
			} else {
				const instance = expandInstance(element, template, sources, expansion);
				visitUnpreparedElement(element, scope, instance);
			}
		});
	}

	function visitUnpreparedElement(element: Element, ancestorScope: ScopeContext, instance?: PreparedInstance): void {
		// Clear ignored values on bare attributes before ordinary attribute substitution.
		const scopeAttribute = element.getAttributeNode('scope');
		if (scopeAttribute) {
			allocateId(element, sources);
			discardBareAttributeValue(scopeAttribute);
		}
		const indexScopeAttribute = element.getAttributeNode('index');
		const originalIndexValue = indexScopeAttribute?.value ?? '';
		const indexAttributeDepths = prepareIndexAttributes(element);

		// Snapshot the enclosing values before preparing this element and its children.
		const scope = scopeAtVisit(ancestorScope);
		let ordinaryDirective = false;
		let configuration: PreparedElementConfiguration | undefined;
		if (instance) {
			captureInstanceConfiguration(element, scope, instance.attributes, parameters);
			configuration = {
				...instance, kind: 'instance', element, id: instance.attributes.get('id')?.resolvedValue ?? null,
				scope, receiver: true,
			};
		} else if (element.namespaceURI === HTML_NAMESPACE_URI && PROVIDED_ATTRIBUTES[element.localName]) {
			if (element.localName === 'wic-summary' || element.localName === 'wic-picker') allocateId(element, sources);
			configuration = processProvidedConfiguration(element, scope, templates, parameters);
			if (configuration.kind !== 'provided' && configuration.kind !== 'increment' && configuration.kind !== 'roll' &&
				(configuration.kind !== 'show' || configuration.paired)) {
				wicElementsWithTargets.set(element, configuration);
			}
		} else if (element.namespaceURI === HTML_NAMESPACE_URI && !element.localName.startsWith('wic-')) {
			ordinaryDirective = processOrdinaryAttributes(element, scope, parameters);
		}

		// Ordinary markup has already applied its opt-in substitutions. Instances and provided elements apply them here.
		const indexScope = indexScopeAttribute
			? prepareIndexScope(indexScopeAttribute, originalIndexValue, scope, configuration !== undefined)
			: undefined;
		const clipboard = configuration?.receiver === false;
		if (configuration) {
			wicElementsConfigurations.set(element, configuration);
			if (configuration.id !== null) sources.set(configuration.id, configuration);

			// A parent template can supply arguments for attributes authored on a nested receiver.
			if (expansion.pending) {
				for (const [name, attribute] of configuration.attributes) {
					if (!attribute.kind || attribute.rejected || attribute.templateArguments) continue;
					const pending = expansion.pending.get(element.getAttributeNode(name)!);
					if (pending) attribute.templateArguments = pending;
				}
			}
		}

		// Preparation saves this element's final scope ID after its attributes resolve against ancestor scopes.
		// Descendants and later subtree calls use this saved identity after directive removal or later ID edits.
		if (scopeAttribute) preparedScopeIds.set(element, element.id);
		if (indexScope) preparedIndexScopes.set(element, indexScope);

		// Directive cleanup follows scope capture so descendants and later subtree calls retain the prepared identity.
		if (!keepConfigurations) {
			if (instance) {
				element.removeAttribute('with');
				element.removeAttribute('keep-content');
			}
			if (scopeAttribute) element.removeAttribute('scope');
			if (indexScope) element.removeAttribute('index');
			if (indexAttributeDepths) {
				for (const depth of indexAttributeDepths) element.removeAttribute(index.repeat(depth));
			}
			if (ordinaryDirective) element.removeAttribute('wic-dynamic');
		}

		// Preparation records this element before visiting its children so later calls cannot process it again.
		preparedElements.set(element, configuration ?? 'other');
		const show = configuration?.kind === 'show';
		if (clipboard || show) {
			// Discard authored children in either retention mode and keep the registered clipboard source.
			if (clipboard && !keepConfigurations) element.remove();
			element.replaceChildren();
		} else {
			if (configuration?.kind === 'picker') preparePicker?.(configuration);
			const childScope = scopeAttribute ? extendScope(scopeCache, ancestorScope, element.id) : ancestorScope;
			visitChildren(element, childScope, indexScope);
		}

		// The child visit restores the enclosing stack. Advance each scope selected by a bare index attribute.
		if (indexAttributeDepths) {
			for (const depth of indexAttributeDepths) {
				const referenced = indexScopes[indexScopes.length - depth];
				if (!referenced) continue;
				referenced.next++;
				indexedContexts.clear();
			}
		}
	}

	/** Reads the initial value using the enclosing context before traversal enters the new index scope. */
	function prepareIndexScope(attribute: Attr, originalValue: string, scope: ScopeContext, dynamic: boolean): IndexScope {
		const element = attribute.ownerElement!;
		const value = dynamic
			? substituteParameterValue(originalValue, scope, element, attribute.name, originalValue, parameters)
			: attribute.value;
		const initialValue = value.trim();
		const next = Number(initialValue);
		if (!/^[0-9]*$/.test(initialValue) || next > MAX_INITIAL_INDEX) {
			diagnostics.error({
				source: element, attributeName: attribute.name, attributeValue: originalValue, offendingPart: initialValue,
				reason: `The index attribute must contain only decimal digits and be between 0 and ${MAX_INITIAL_INDEX}.`,
			});
			if (keepConfigurations) attribute.value = '';
			return { next: 0 };
		}
		if (keepConfigurations && attribute.value !== initialValue) attribute.value = initialValue;
		return { next };
	}

	/** Accepts each bare index attribute and saves its depth for cleanup and advancement on exit. */
	function prepareIndexAttributes(element: Element): Set<number> | undefined {
		const { localName } = element;
		if (element.namespaceURI === HTML_NAMESPACE_URI && (localName === 'wic-debug' || localName === 'wic-settings')) {
			return;
		}

		let depths: Set<number> | undefined;
		for (const attribute of element.attributes) {
			const depth = indexAttributeDepth(attribute.name, index);
			if (!depth) continue;
			discardBareAttributeValue(attribute);
			(depths ??= new Set()).add(depth);
		}
		return depths;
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
