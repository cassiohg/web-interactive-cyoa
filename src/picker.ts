import { flush } from '@solidjs/signals';
import type { CapturedAttributes, WicElementConfiguration } from './configuration-data';
import { diagnostics } from './diagnostics';
import {
	isInDisplayCopy, isInDisplayTree, observeDisplayCopies, requestDisplayUpdate, synchronizeDisplayCopies,
	registerDisplayCopy, withdrawDisplayCopy,
} from './display-copies';
import { authoredInlineStyle, setHidden } from './hidden';
import { copyMirror, findDuplicateId } from './mirror-copying';
import { applyProvidedState, initializeProvidedStates, type ProvidedStates } from './reactivity';
import { findSavedTemplate, type SavedTemplate } from './template-discovery';
import { traverseElements, type PreparationBatch, type PreparedInstanceConfiguration } from './template-expansion';
import { createTemplateNestingGuard } from './template-nesting';
import { getOptionalAttribute, querySavedSelector, rejectSavedAttribute } from './wic-elements-with-targets';
import type { WicState } from './wic-state';

interface PickerExpansion {
	readonly fragment: DocumentFragment;
	preparation?: PreparationBatch;
}

interface PickerSettings {
	readonly kind: 'picker';
	readonly template: SavedTemplate | null;
	readonly menuEmpty: SavedTemplate | null;
	readonly repeatable: boolean;
	readonly independent: boolean;
	expansion?: PickerExpansion;
}

export type PickerConfiguration = WicElementConfiguration & PickerSettings & ProvidedStates;

interface Picker {
	readonly configuration: PickerConfiguration;
	readonly matches: Set<Element>;
	readonly menu: HTMLElement;
	readonly emptyDisplay: HTMLElement;
	readonly copies: Map<Element, Element>;
	readonly collisions: Map<Element, string>;
	emptyMenu?: readonly Node[];
	emptyMenuCollision?: string;
	sources: readonly Element[];
	assigned: Element | null;
	frozen: boolean;
}

export interface PickerState {
	readonly entries: Map<Element, Picker>;
	readonly shared: Map<SavedTemplate, PickerExpansion>;
	readonly assignments: Map<Element, Set<Picker>>;
	readonly options: WeakMap<EventTarget, { readonly picker: Picker; readonly source: Element }>;
	open: Picker | null;
}

export interface PickerUpdate {
	readonly picker: Picker;
	readonly sources: readonly Element[];
	readonly replacements: ReadonlySet<Element>;
	readonly open: boolean;
	readonly menuEmpty: boolean;
	readonly changed: boolean;
}

/** Saves the picker settings that can be validated before source queries. */
export function readPickerSettings(
	element: Element, attributes: CapturedAttributes, templates: ReadonlyMap<string, SavedTemplate>,
): PickerSettings {
	const templateAttribute = getOptionalAttribute(attributes, 'template');
	let template = templateAttribute && findSavedTemplate(templates, templateAttribute.resolvedValue);
	if (templateAttribute && (!template || template.unwrap)) {
		rejectSavedAttribute(element, 'template', templateAttribute, template
			? 'The wic-picker template cannot declare or inherit unwrap.'
			: 'The wic-picker template must name a saved template.');
		template = undefined;
	} else if (!templateAttribute && !getOptionalAttribute(attributes, 'selector')) {
		diagnostics.error({
			source: element, reason: 'The wic-picker element requires a nonempty selector or template.',
		});
	}
	const emptyAttribute = getOptionalAttribute(attributes, 'menu-empty');
	const menuEmpty = emptyAttribute && findSavedTemplate(templates, emptyAttribute.resolvedValue);
	if (emptyAttribute && !menuEmpty) {
		rejectSavedAttribute(element, 'menu-empty', emptyAttribute, 'The wic-picker menu-empty must name a saved template.');
	}
	return {
		kind: 'picker', template: template ?? null, menuEmpty: menuEmpty ?? null,
		repeatable: attributes.has('repeatable'), independent: attributes.has('independent'),
	};
}

/** Prepares detached source instances before the current batch resolves any expression copies. */
export function preparePickerSources(state: WicState, preparation: PreparationBatch): PreparationBatch[] {
	const batches = [preparation];
	const guard = createTemplateNestingGuard(state.templateNestingLimit);
	function prepare(configuration: PickerConfiguration): void {
		const { template, independent, element } = configuration;
		if (!template) return;
		const existing = independent ? undefined : state.pickers.shared.get(template);
		if (existing) {
			configuration.expansion = existing;
			return;
		}

		// Save shared identity before traversal so nested pickers can refer back to this expansion.
		const fragment = element.ownerDocument.createDocumentFragment();
		const selector = getOptionalAttribute(configuration.attributes, 'selector');
		try {
			if (selector) fragment.querySelectorAll(selector.resolvedValue);
		} catch {
			// Resolve and report the rejected selector with the other references after publication.
			return;
		}
		const root = createTemplateInstance(configuration, 'template', template);
		if (!root) return;
		fragment.append(root);
		const expansion: PickerExpansion = { fragment };
		configuration.expansion = expansion;
		if (!independent) state.pickers.shared.set(template, expansion);
		const batch = traverseElements(fragment, state, guard, prepare);
		if (!batch.wicElementsConfigurations.has(root)) {
			configuration.expansion = undefined;
			if (!independent) state.pickers.shared.delete(template);
			return;
		}
		expansion.preparation = batch;
		observeDisplayCopies(state, fragment);
		batches.push(batch);
	}
	for (const configuration of preparation.wicElementsWithTargets.values()) {
		if (configuration.kind === 'picker') prepare(configuration);
	}
	return batches;
}

function createTemplateInstance(
	configuration: PickerConfiguration, name: 'template' | 'menu-empty', template: SavedTemplate,
): Element | undefined {
	try {
		return configuration.element.ownerDocument.createElement(template.id);
	} catch (error) {
		rejectSavedAttribute(configuration.element, name, configuration.attributes.get(name)!,
			`Unable to create the picker template instance. ${String(error)}`);
	}
}

function getInstance(state: WicState, element: Element): PreparedInstanceConfiguration | undefined {
	const prepared = state.preparedElements.get(element);
	return typeof prepared === 'object' && prepared.kind === 'instance' ? prepared : undefined;
}

/** Resolves a saved selector against the published document or its prepared detached expansion. */
export function resolvePickerSources(
	state: WicState, configuration: PickerConfiguration, newInstances?: ReadonlySet<Element>,
): Element[] {
	const { element, attributes, expansion } = configuration;
	const attribute = getOptionalAttribute(attributes, 'selector');
	if (attribute?.rejected) return [];
	const root = getOptionalAttribute(attributes, 'template') ? expansion?.fragment : element.ownerDocument;
	if (!root) {
		if (attribute) querySavedSelector(element, 'selector', attribute,
			selector => element.ownerDocument.createDocumentFragment().querySelectorAll(selector));
		return [];
	}
	const matches = attribute
		? querySavedSelector(element, 'selector', attribute, selector => root.querySelectorAll(selector))
		: expansion?.preparation?.wicElementsConfigurations.keys();
	return Array.from(matches ?? []).filter(match =>
		(!newInstances || newInstances.has(match)) && !match.contains(element) && !!getInstance(state, match) &&
		!isInDisplayCopy(match, state.displayCopies.roots));
}

/** Registers a picker after every provided-element selector has queried the same DOM. */
export function registerPickers(
	state: WicState, resolved: ReadonlyMap<PickerConfiguration, readonly Element[]>,
): void {
	for (const [configuration, matches] of resolved) {
		const { element } = configuration;
		let picker = state.pickers.entries.get(element);
		if (!picker) {
			const { attributes, template } = configuration;
			const sourceError = attributes.get('template')?.rejected || attributes.get('selector')?.rejected ||
				(!template && !getOptionalAttribute(attributes, 'selector'));
			element.classList.toggle('error', sourceError);
			initializeProvidedStates(configuration, { frozen: false });
			// Keep authored nodes live in a container whose visibility is independent of their own WIC states.
			const emptyDisplay = element.ownerDocument.createElement('div');
			emptyDisplay.style.display = 'contents';
			const menu = element.ownerDocument.createElement('wic-picker-options');
			setHidden(menu, true, state.hiddenStyles, state.showAnimations);
			emptyDisplay.append(...element.childNodes);
			element.append(emptyDisplay, menu);
			picker = {
				configuration, menu, emptyDisplay, matches: new Set(), copies: new Map(), collisions: new Map(),
				sources: [], assigned: null, frozen: false,
			};
			state.pickers.entries.set(element, picker);
		}
		for (const match of matches) picker.matches.add(match);
	}
	if (resolved.size) requestDisplayUpdate(state);
}

function getAvailableInstance(state: WicState, picker: Picker, source: Element) {
	const { element, expansion, repeatable } = picker.configuration;
	if (!picker.matches.has(source) || source.contains(element) || isInDisplayCopy(source, state.displayCopies.roots)) return;
	if (expansion ? !expansion.fragment.contains(source) : !source.isConnected) return;
	const instance = getInstance(state, source);
	const selection = instance?.state;
	if (!instance || !selection) return;
	const held = state.pickers.assignments.has(source);
	if (expansion) {
		const canSelect = selection.selectable && !selection.locked && !!instance.changeSelection;
		if (selection.selected ? repeatable && held : canSelect) return instance;
	} else if (selection.selected && (repeatable || !held)) {
		return instance;
	}
}

function setAssignment(state: WicState, picker: Picker, next: Element | null): void {
	const assignments = state.pickers.assignments;
	const previous = picker.assigned;
	if (previous) {
		const holders = assignments.get(previous)!;
		holders.delete(picker);
		if (!holders.size) assignments.delete(previous);
	}
	picker.assigned = next;
	if (next) {
		let holders = assignments.get(next);
		if (!holders) assignments.set(next, holders = new Set());
		holders.add(picker);
	}
}

function closeMenu(state: WicState, picker: Picker): void {
	if (state.pickers.open === picker) state.pickers.open = null;
}

/** Applies the picker's saved freeze expression and closes its menu when it freezes. */
export function setPickerFrozen(state: WicState, configuration: PickerConfiguration, frozen: boolean): void {
	const picker = state.pickers.entries.get(configuration.element);
	if (!picker) return;
	picker.frozen = frozen;
	applyProvidedState(configuration, 'frozen', frozen);
	if (frozen) closeMenu(state, picker);
	requestDisplayUpdate(state);
}

/** A click and a bounded reset release the slot under the same source selection rules. */
function clearPickerSlot(state: WicState, picker: Picker): void {
	const source = picker.assigned;
	if (!source) return;
	setAssignment(state, picker, null);
	const { template, repeatable, independent } = picker.configuration;
	if (template && (!repeatable || independent || !state.pickers.assignments.has(source))) {
		getInstance(state, source)?.changeSelection?.(false);
	}
}

/** Clears a filled slot or toggles an empty slot using the current applied picker state. */
export function handlePickerClick(state: WicState, configuration: PickerConfiguration): void {
	flush();
	const picker = state.pickers.entries.get(configuration.element);
	if (!picker || picker.frozen) return;
	if (picker.assigned) {
		clearPickerSlot(state, picker);
		state.pickers.open = picker;
	} else {
		state.pickers.open = state.pickers.open === picker ? null : picker;
	}
	requestDisplayUpdate(state);
}

/** Handles a rendered option, including stale copies which should still consume their click. */
export function handlePickerOptionClick(state: WicState, target: EventTarget): boolean {
	const option = state.pickers.options.get(target);
	if (!option) return false;
	const { picker, source } = option;
	if (state.pickers.open !== picker || (target as Element).parentNode !== picker.menu) return true;
	flush();
	synchronizeDisplayCopies(state);
	if (state.pickers.open !== picker || picker.frozen || picker.copies.get(source)?.parentNode !== picker.menu) return true;
	const instance = getAvailableInstance(state, picker, source);
	if (!instance) return true;
	if (!instance.state?.selected && !instance.changeSelection?.(true)) return true;
	setAssignment(state, picker, source);
	closeMenu(state, picker);
	requestDisplayUpdate(state);
	return true;
}

/** Collects each picker's current display sources and releases assignments whose originals were deselected. */
export function planPickerCopies(state: WicState): Map<Element, Element[]> {
	const plans = new Map<Element, Element[]>();
	for (const [element, picker] of state.pickers.entries) {
		if (picker.assigned && !getInstance(state, picker.assigned)?.state?.selected) {
			setAssignment(state, picker, null);
			closeMenu(state, picker);
		}
		const sources: Element[] = [];
		if (isInDisplayTree(state, element)) {
			if (picker.assigned && (!getOptionalAttribute(picker.configuration.attributes, 'selector') ||
				!picker.assigned.contains(element)) && !isInDisplayCopy(picker.assigned, state.displayCopies.roots)) {
				sources.push(picker.assigned);
			}
			if (state.pickers.open === picker) {
				for (const source of picker.matches) {
					if (getAvailableInstance(state, picker, source)) sources.push(source);
				}
				sources.sort((left, right) => left.compareDocumentPosition(right) & 2 ? 1 : -1);
			}
		}
		plans.set(element, sources);
	}
	return plans;
}

/** Plans which picker copies and visibility need to change before any receiver publishes new copies. */
export function planPickerUpdate(
	state: WicState, element: Element, sources: readonly Element[], changes: readonly MutationRecord[],
	nestedChanged: (source: Element) => boolean,
	dirtyShows: readonly Element[],
): PickerUpdate {
	const picker = state.pickers.entries.get(element)!;
	const open = state.pickers.open === picker && isInDisplayTree(state, element);
	const host = open ? picker.menu : element;
	const menuEmpty = open && sources.length === 0 && !!picker.configuration.menuEmpty;
	const replacements = new Set<Element>();
	for (const source of sources) {
		const root = picker.copies.get(source);
		if (root?.parentNode !== host || nestedChanged(source) ||
			dirtyShows.some(show => source.contains(show)) ||
			changes.some(record => source.contains(record.target))) replacements.add(source);
	}
	const hasFallback = !!picker.emptyMenu?.some(node => node.parentNode === picker.menu);
	const changed = replacements.size > 0 ||
		picker.sources.length !== sources.length || sources.some((source, index) => picker.sources[index] !== source) ||
		picker.menu.hidden === open || picker.emptyDisplay.hidden !== !!picker.assigned || menuEmpty !== hasFallback;
	return { picker, sources, replacements, open, menuEmpty, changed };
}

/** Withdraws picker copies and their IDs before any replacement is mounted. */
export function withdrawPickerCopies(state: WicState, update: PickerUpdate): void {
	const { picker, sources, replacements } = update;
	for (const [source, root] of picker.copies) {
		if (sources.includes(source) && !replacements.has(source)) continue;
		withdrawDisplayCopy(state, picker.configuration.element, source, sources.includes(source));
		root.remove();
		picker.copies.delete(source);
	}
	for (const source of picker.collisions.keys()) {
		if (!sources.includes(source)) picker.collisions.delete(source);
	}
	if (!update.menuEmpty) for (const node of picker.emptyMenu ?? []) node.parentNode?.removeChild(node);
}

function expandEmptyMenu(state: WicState, picker: Picker): readonly Node[] {
	const { configuration } = picker;
	const instance = createTemplateInstance(configuration, 'menu-empty', configuration.menuEmpty!);
	if (!instance) return [];

	// Keep the result of ordinary instance expansion together for the display copy and ID rewriting.
	const displaySource = instance.ownerDocument.createDocumentFragment();
	displaySource.append(instance);

	// Expand display markup in its own preparation records. The visible result is a copy with no live behavior.
	const preparation = traverseElements(displaySource, {
		...state, sources: new Map(state.sources), preparedElements: new WeakMap(), preparedScopeIds: new WeakMap(),
		preparedIndexScopes: new WeakMap(),
	});
	if (!state.keepConfigurations) {
		for (const [element, record] of preparation.wicElementsConfigurations) {
			for (const name of record.attributes.keys()) if (name !== 'id') element.removeAttribute(name);
		}
	}
	const copy = copyMirror(displaySource, configuration.id!, state.summaries.excluded, null, 'picker');
	const nodes = Array.from(copy.childNodes);
	for (const node of nodes) state.displayCopies.roots.add(node);
	return nodes;
}

/** Publishes admitted picker copies and updates the two authored-display visibility states. */
export function applyPickerUpdate(
	state: WicState, update: PickerUpdate, visibilityStyles: Map<Node, string | null>,
): void {
	const { picker, sources, open, menuEmpty } = update;
	const { element, id } = picker.configuration;
	const host = open ? picker.menu : element;

	// Check IDs in display order, then retain and reorder surviving roots without replacing them.
	const stagedIds = new Set<string>();
	for (const source of sources) {
		if (picker.copies.has(source)) continue;
		const style = authoredInlineStyle(source, state.hiddenStyles);
		const pairs: [Element, Element][] = [];
		const copy = copyMirror(source, id!, state.summaries.excluded, style, 'picker', pairs);
		const ids = new Set<string>();
		const duplicate = findDuplicateId(copy, stagedIds, ids);
		if (duplicate !== undefined) {
			if (picker.collisions.get(source) !== duplicate) diagnostics.error({
				source: element, reason: 'Duplicate picker copy ID.', details: { id: duplicate, sourceInstance: source },
			});
			picker.collisions.set(source, duplicate);
			continue;
		}
		picker.collisions.delete(source);
		for (const value of ids) stagedIds.add(value);
		state.displayCopies.roots.add(copy);
		registerDisplayCopy(state, element, source, pairs);
		picker.copies.set(source, copy);
		if (open) state.pickers.options.set(copy, { picker, source });
	}
	let next: Element | null = open ? null : picker.menu;
	for (let index = sources.length - 1; index >= 0; index--) {
		const copy = picker.copies.get(sources[index]!);
		if (!copy) continue;
		if (copy.parentNode !== host || copy.nextSibling !== next) host.insertBefore(copy, next);
		next = copy;
	}

	// Mount expanded fallback markup only while an open menu has no options.
	if (menuEmpty) {
		picker.emptyMenu ??= expandEmptyMenu(state, picker);
		const missing = picker.emptyMenu.filter(node => node.parentNode !== picker.menu);
		const ids = new Set<string>();
		let duplicate: string | undefined;
		for (const node of missing) {
			if (node.nodeType !== 1) continue;
			duplicate = findDuplicateId(node as Element, stagedIds, ids);
			if (duplicate !== undefined) break;
		}
		if (duplicate === undefined) picker.menu.append(...missing);
		else if (picker.emptyMenuCollision !== duplicate) {
			diagnostics.error({ source: element, reason: 'Duplicate menu-empty copy ID.', details: { id: duplicate } });
		}
		picker.emptyMenuCollision = duplicate;
	}
	if (picker.menu.hidden === open) {
		setHidden(picker.menu, !open, state.hiddenStyles, state.showAnimations);
		visibilityStyles.set(picker.menu, picker.menu.getAttribute('style'));
	}
	if (picker.emptyDisplay.hidden !== !!picker.assigned) {
		setHidden(picker.emptyDisplay, !!picker.assigned, state.hiddenStyles, state.showAnimations);
		visibilityStyles.set(picker.emptyDisplay, picker.emptyDisplay.getAttribute('style'));
	}
	picker.sources = sources;
}

/** Returns the detached expansion owned by a picker that is being removed. */
export function ownedPickerExpansion(state: WicState, element: Element): PickerExpansion | undefined {
	const configuration = state.pickers.entries.get(element)?.configuration;
	return configuration?.independent ? configuration.expansion : undefined;
}

/** Releases removed pickers and their sources before instance selection records are disposed. */
export function removePickerElements(state: WicState, elements: ReadonlySet<Element>): void {
	if (!state.pickers.entries.size) return;
	for (const [element, picker] of state.pickers.entries) {
		const removed = elements.has(element);
		const source = picker.assigned;
		if (removed || (source && elements.has(source))) {
			setAssignment(state, picker, null);
			closeMenu(state, picker);
			if (removed && source && picker.configuration.template && !elements.has(source)) {
				getInstance(state, source)?.changeSelection?.(false);
			}
		}
		if (removed) {
			for (const [copySource, copy] of picker.copies) {
				withdrawDisplayCopy(state, element, copySource, false);
				copy.remove();
			}
			state.pickers.entries.delete(element);
		} else {
			for (const source of elements) picker.matches.delete(source);
		}
	}
	requestDisplayUpdate(state);
}

/**
 * Clears assignments and closes menus even for frozen pickers. A global reset restores all sources separately.
 * @param state The shared picker and assignment records.
 * @param elements The matched subtrees, or undefined for a global reset.
 */
export function resetPickers(state: WicState, elements?: ReadonlySet<Element>): void {
	for (const [element, picker] of state.pickers.entries) {
		if (elements && !elements.has(element)) continue;
		if (elements) clearPickerSlot(state, picker);
		else picker.assigned = null;
		closeMenu(state, picker);
		picker.frozen = false;
		applyProvidedState(picker.configuration, 'frozen', false);
	}
	if (!elements) state.pickers.assignments.clear();
	// A picker outside the reset can also lose its assigned source when that instance is reset.
	requestDisplayUpdate(state);
}
