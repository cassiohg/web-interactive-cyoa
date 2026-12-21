import { diagnostics } from './diagnostics';
import { applyPickerUpdate, planPickerCopies, planPickerUpdate, withdrawPickerCopies, type PickerUpdate } from './picker';
import {
	captureShowAnimation, playShowAnimation, removeShowAnimation, restoreShowAnimation, stopShowAnimation,
	type ShowAnimationProperties, type ShowAnimationSnapshot,
} from './show-animations';
import {
	applySummaryUpdate, planSummaryCopies, planSummaryUpdate, withdrawSummaryCopies,
	type SummaryUpdate,
} from './summary';
import type { WicState } from './wic-state';

type Dependencies = Map<Element, Set<Element>>;
type SourceDependencies = Map<Element, ReadonlySet<Element>>;
type Copies = Map<Element, SourceDependencies>;

interface ProposedCopy {
	readonly receiver: Element;
	readonly source: Element;
	readonly dependencies: ReadonlySet<Element>;
}

// A copied show keeps its identity when its surrounding copy is rebuilt. An outer copy can therefore use
// the inner record as its source even when both levels are rebuilt in the same synchronization pass.
interface CopiedShow {
	readonly original: Element;
	element: Element;
}

/** A mounted mirror or picker copy owns its animated wic-show elements until it is withdrawn. */
export interface DisplayCopy {
	readonly root: Element;
	shows?: Map<Element | CopiedShow, CopiedShow>;
}

interface ShowUpdate {
	readonly element: Element;
	readonly animation: ShowAnimationProperties | null;
	readonly play: boolean;
}

export interface DisplayCopiesState {
	readonly roots: WeakSet<EventTarget>;
	readonly observers: Map<Document | DocumentFragment, MutationObserver>;
	readonly records: MutationRecord[];
	readonly copiedShows: WeakMap<Element, CopiedShow>;
	readonly showsByOriginal: Map<Element, Set<CopiedShow>>;
	readonly restores: Map<CopiedShow, ShowAnimationSnapshot>;
	readonly dirtyShows: Set<Element>;
	readonly showUpdates: ShowUpdate[];
	admitted: Copies;
	blocked: Map<Element, Set<Element>>;
	/** A picker or source change requires copy planning. Playback alone needs only the scheduled pass. */
	pending: boolean;
	scheduled: boolean;
	synchronizing: boolean;
}

/** Creates the records for copy planning and show animation propagation in one WIC lifetime. */
export function createDisplayCopiesState(): DisplayCopiesState {
	return {
		roots: new WeakSet(), observers: new Map(), records: [], admitted: new Map(), blocked: new Map(),
		copiedShows: new WeakMap(), showsByOriginal: new Map(), restores: new Map(),
		dirtyShows: new Set(), showUpdates: [], pending: false, scheduled: false, synchronizing: false,
	};
}

/**
 * Records a wic-show assignment independently of DOM observation, including equal-text assignments.
 * @param state The WIC lifetime owning the wic-show and its copies.
 * @param element The prepared original wic-show.
 * @param contentChanged Whether WIC changed the element's children, text or error class.
 * @param animation The assigned CSS values, null to clear them, or undefined to leave them unchanged.
 * @param play Whether WIC should play the assignment on each renderable wic-show.
 */
export function requestShowUpdate(
	state: WicState, element: Element, contentChanged: boolean,
	animation: ShowAnimationProperties | null | undefined, play: boolean,
): void {
	const display = state.displayCopies;
	// A picker can still display an assigned source detached outside the observed roots.
	if (contentChanged && (state.summaries.entries.size || state.pickers.entries.size)) {
		display.dirtyShows.add(element);
		display.pending = true;
	}
	if (animation !== undefined) display.showUpdates.push({ element, animation, play });
	scheduleDisplayUpdate(state);
}

/**
 * Withdraws a copy and releases its animation handles before the renderer mounts any replacements.
 * @param state The WIC lifetime owning the copy.
 * @param copy The outgoing mirror or picker copy.
 * @param replacing Whether this update plans another copy of the same source for this receiver.
 */
export function withdrawDisplayCopy(state: WicState, copy: DisplayCopy, replacing = false): void {
	const display = state.displayCopies;
	for (const show of copy.shows?.values() ?? []) {
		// WIC restores playback after all replacements mount. Repeated withdrawals must keep the first snapshot.
		if (replacing && !display.restores.has(show)) {
			const snapshot = captureShowAnimation(state.showAnimations, show.element);
			if (snapshot) display.restores.set(show, snapshot);
		}
		removeShowAnimation(state.showAnimations, show.element);
		display.copiedShows.delete(show.element);
		const copies = display.showsByOriginal.get(show.original)!;
		copies.delete(show);
		if (!copies.size) display.showsByOriginal.delete(show.original);
	}
	copy.root.remove();
}

/**
 * Registers a copy after its IDs pass collision checks.
 * @param state The WIC lifetime owning the copy.
 * @param copy The admitted root and its copied wic-show records.
 * @param pairs Original and copied elements retained by the mirror traversal.
 * @param previous The withdrawn copy of this source, when replacing one.
 */
export function registerDisplayCopy(
	state: WicState, copy: DisplayCopy, pairs: readonly [Element, Element][], previous?: DisplayCopy,
): void {
	const display = state.displayCopies;
	display.roots.add(copy.root);
	for (const [source, element] of pairs) {
		if (source.localName !== 'wic-show') continue;
		// An inner copy supplies a stable key even if its DOM element changed earlier in this pass.
		const inner = display.copiedShows.get(source);
		const original = inner?.original ?? source;
		const prepared = state.preparedElements.get(original);
		if (typeof prepared !== 'object' || prepared.kind !== 'show' || !prepared.animate) continue;
		const key = inner ?? source;
		let show = previous?.shows?.get(key);
		if (show) show.element = element;
		else {
			show = { original, element };
			// A new copy starts at the current value without inheriting the source's playback time.
			const snapshot = captureShowAnimation(state.showAnimations, original, true);
			if (snapshot) display.restores.set(show, snapshot);
		}
		// Enclosing copies look up the copied element. Assignments reach all copies through the original.
		(copy.shows ??= new Map()).set(key, show);
		display.copiedShows.set(element, show);
		let copies = display.showsByOriginal.get(original);
		if (!copies) display.showsByOriginal.set(original, copies = new Set());
		copies.add(show);
	}
}

/** The original and all its copies receive the same assignment, including a return to a saved wic-roll result. */
function applyShowUpdate(state: WicState, element: Element, { animation, play }: ShowUpdate): void {
	if (animation && play) playShowAnimation(state.showAnimations, element, animation);
	else stopShowAnimation(state.showAnimations, element, animation);
}

function finishDisplayAnimations(state: WicState): void {
	const { showUpdates, showsByOriginal, restores, copiedShows } = state.displayCopies;
	// Colors and copy mounting have settled. A fresh assignment always supersedes the old copy's playback.
	for (const update of showUpdates) {
		const { element } = update;
		const prepared = state.preparedElements.get(element);
		if (typeof prepared !== 'object' || prepared.kind !== 'show') continue;
		applyShowUpdate(state, element, update);
		for (const show of showsByOriginal.get(element) ?? []) {
			restores.delete(show);
			applyShowUpdate(state, show.element, update);
		}
	}
	showUpdates.length = 0;

	// A rejected or omitted replacement has no registered element and loses its snapshot with this pass.
	for (const [show, snapshot] of restores) {
		if (copiedShows.has(show.element)) restoreShowAnimation(state.showAnimations, show.element, snapshot);
	}
	restores.clear();
}

/**
 * Checks whether a node belongs to a generated display copy, including a shadow tree under that copy.
 * @param node The node to check, including the copy root itself.
 * @param roots The generated roots tracked by identity.
 */
export function isInDisplayCopy(node: Node, roots: WeakSet<EventTarget>): boolean {
	let current: Node | null = node;
	while (current) {
		if (roots.has(current)) return true;
		current = current.parentNode ?? (current.nodeType === 11 ? (current as ShadowRoot).host ?? null : null);
	}
	return false;
}

/** Reports whether a receiver belongs to the document or a prepared detached option expansion. */
export function isInDisplayTree(state: WicState, element: Element): boolean {
	const root = element.getRootNode() as Document | DocumentFragment;
	return (element.isConnected || state.displayCopies.observers.has(root)) &&
		!isInDisplayCopy(element, state.displayCopies.roots);
}

/** Feeds document and detached-source DOM mutations to the same display update pass. */
export function observeDisplayCopies(state: WicState, root: Document | DocumentFragment): void {
	const { observers, records } = state.displayCopies;
	if (observers.has(root)) return;
	const document = root.nodeType === 9 ? root as Document : root.ownerDocument!;
	const Observer = document.defaultView?.MutationObserver;
	if (!Observer) return;
	const observer = new Observer(changes => {
		for (const change of changes) records.push(change);
		if (state.clicksEnabled) synchronizeDisplayCopies(state);
	});
	observer.observe(root, { subtree: true, attributes: true, childList: true, characterData: true });
	observers.set(root, observer);
}

/** Stops observing an independent expansion when WIC disposes its prepared elements. */
export function unobserveDisplayCopies(state: WicState, root: DocumentFragment): void {
	state.displayCopies.observers.get(root)?.disconnect();
	state.displayCopies.observers.delete(root);
}

/**
 * Requests copy planning after a change to picker or instance state.
 * @param state The WIC lifetime whose summaries and pickers share a display pass.
 */
export function requestDisplayUpdate(state: WicState): void {
	state.displayCopies.pending = true;
	scheduleDisplayUpdate(state);
}

/**
 * Schedules outstanding work after reactive effects settle, including playback that needs no copy planning.
 * @param state The WIC lifetime whose activation or current pass may already be handling these updates.
 */
export function scheduleDisplayUpdate(state: WicState): void {
	const display = state.displayCopies;
	if (display.scheduled || display.synchronizing || !state.clicksEnabled) return;
	if (!display.pending && !state.summaries.pending.size && !display.showUpdates.length) return;
	display.scheduled = true;
	queueMicrotask(() => {
		display.scheduled = false;
		if (state.clicksEnabled) synchronizeDisplayCopies(state);
	});
}

/** Settles both kinds of copy before observing subsequent changes. */
export function synchronizeDisplayCopies(state: WicState): void {
	const display = state.displayCopies;
	if (display.synchronizing) return;
	display.synchronizing = true;
	try {
		let changes = takeRecords(display);
		while (display.pending || state.summaries.pending.size || changes.length) {
			display.pending = false;
			const dirtyShows = Array.from(display.dirtyShows);
			display.dirtyShows.clear();
			const visibilityStyles = updateDisplayCopies(state, changes, dirtyShows);
			// The update order already reflects generated writes in any copies that include them.
			changes = takeRecords(display).filter(record => isSourceMutation(record, display.roots, visibilityStyles));
		}
		finishDisplayAnimations(state);
	} finally {
		display.synchronizing = false;
	}
}

function takeRecords(display: DisplayCopiesState): MutationRecord[] {
	const records = display.records.splice(0);
	for (const observer of display.observers.values()) {
		for (const record of observer.takeRecords()) records.push(record);
	}
	return records;
}

function isSourceMutation(
	record: MutationRecord, roots: WeakSet<EventTarget>, visibilityStyles: ReadonlyMap<Node, string | null>,
): boolean {
	if (record.type === 'childList') {
		const nodes = [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)];
		return nodes.some(node => !roots.has(node));
	}
	if (record.type !== 'attributes') return true;
	if (visibilityStyles.has(record.target)) {
		if (record.attributeName === 'hidden') return false;
		if (record.attributeName === 'style') {
			return (record.target as Element).getAttribute('style') !== visibilityStyles.get(record.target);
		}
	}
	return true;
}

/** Finds prepared controls that will be included in a source's copy. */
function includedControls(state: WicState, source: Element): Set<Element> {
	const included = new Set<Element>();
	for (const element of source.querySelectorAll('wic-summary, wic-picker')) {
		if (!state.summaries.entries.has(element) && !state.pickers.entries.has(element)) continue;
		let ancestor: Element | null = element;
		while (ancestor && ancestor !== source && !state.summaries.excluded.has(ancestor) &&
			!state.displayCopies.roots.has(ancestor)) ancestor = ancestor.parentElement;
		if (ancestor === source) included.add(element);
	}
	return included;
}

/** Visits dependencies before consumers without growing the JavaScript call stack. */
function finishingOrder(graph: ReadonlyMap<Element, ReadonlySet<Element>>): Element[] {
	const order: Element[] = [];
	const visited = new Set<Element>();
	for (const root of graph.keys()) {
		if (visited.has(root)) continue;
		visited.add(root);
		const stack = [{ element: root, dependencies: graph.get(root)!.values() }];
		while (stack.length) {
			const { element, dependencies } = stack.at(-1)!;
			const next = dependencies.next();
			if (next.done) {
				order.push(element);
				stack.pop();
			} else if (!visited.has(next.value)) {
				visited.add(next.value);
				stack.push({ element: next.value, dependencies: graph.get(next.value)!.values() });
			}
		}
	}
	return order;
}

/** Preserves the persistent omissions for cycles consisting entirely of summaries. */
function excludeSummaryCycles(state: WicState, graph: Dependencies): Element[] {
	const incoming: Dependencies = new Map(Array.from(graph.keys(), element => [element, new Set()]));
	for (const [receiver, dependencies] of graph) {
		for (const dependency of dependencies) incoming.get(dependency)!.add(receiver);
	}
	const visited = new Set<Element>();
	const excluded: Element[] = [];
	for (const root of finishingOrder(graph).reverse()) {
		if (visited.has(root)) continue;
		const component = new Set([root]);
		visited.add(root);
		for (const element of component) {
			for (const previous of incoming.get(element)!) {
				if (visited.has(previous)) continue;
				visited.add(previous);
				component.add(previous);
			}
		}
		if (component.size === 1 && !graph.get(root)!.has(root)) continue;
		const summaries = Array.from(component);
		for (const element of summaries) {
			state.summaries.excluded.add(element);
			excluded.push(element);
		}
		diagnostics.error({ source: root, reason: 'Summary cycle.', details: { summaries } });
	}
	return excluded;
}

function closesCycle(graph: Dependencies, receiver: Element, dependencies: ReadonlySet<Element>): boolean {
	const visited = new Set(dependencies);
	for (const element of visited) {
		if (element === receiver) return true;
		for (const dependency of graph.get(element)!) visited.add(dependency);
	}
	return false;
}

/** Admits unchanged copies first and omits an individual new or changed copy when it would complete a cycle. */
function admitCopies(
	state: WicState, plans: ReadonlyMap<Element, Element[]>, nested: ReadonlyMap<Element, Set<Element>>,
): Dependencies {
	const display = state.displayCopies;
	const graph: Dependencies = new Map();
	const admitted: Copies = new Map();
	const blocked = new Map<Element, Set<Element>>();
	const proposed: ProposedCopy[] = [];
	for (const [receiver, sources] of plans) {
		const previous = display.admitted.get(receiver);
		const accepted: SourceDependencies = new Map();
		const edges = new Set<Element>();
		admitted.set(receiver, accepted);
		graph.set(receiver, edges);
		for (const source of sources) {
			const dependencies = nested.get(source)!;
			const old = previous?.get(source);
			if (dependencies.size && (!old || old.size !== dependencies.size ||
				!Array.from(dependencies).every(dependency => old.has(dependency)))) {
				proposed.push({ receiver, source, dependencies });
			} else {
				accepted.set(source, dependencies);
				for (const dependency of dependencies) edges.add(dependency);
			}
		}
	}

	for (const { receiver, source, dependencies } of proposed) {
		if (closesCycle(graph, receiver, dependencies)) {
			let rejected = blocked.get(receiver);
			if (!rejected) blocked.set(receiver, rejected = new Set());
			rejected.add(source);
			if (!display.blocked.get(receiver)?.has(source)) diagnostics.error({
				source: receiver, reason: 'Recursive display copy.', details: { sourceInstance: source },
			});
			continue;
		}
		admitted.get(receiver)!.set(source, dependencies);
		const edges = graph.get(receiver)!;
		for (const dependency of dependencies) edges.add(dependency);
	}
	display.admitted = admitted;
	display.blocked = blocked;
	return graph;
}

/** Plans both renderers against one graph, then mounts each permitted update in dependency order. */
function updateDisplayCopies(
	state: WicState, changes: readonly MutationRecord[], dirtyShows: readonly Element[],
): Map<Node, string | null> {
	const summaries = planSummaryCopies(state);
	const plans = new Map([...summaries, ...planPickerCopies(state)]);
	const nested = new Map<Element, Set<Element>>();
	for (const sources of plans.values()) {
		for (const source of sources) if (!nested.has(source)) nested.set(source, includedControls(state, source));
	}

	// Apply the separate summary-only policy before admitting each picker or summary copy.
	const summaryGraph: Dependencies = new Map();
	for (const [summary, sources] of summaries) {
		const dependencies = new Set<Element>();
		for (const source of sources) {
			for (const element of nested.get(source)!) if (summaries.has(element)) dependencies.add(element);
		}
		summaryGraph.set(summary, dependencies);
	}
	const excluded = excludeSummaryCycles(state, summaryGraph);
	if (excluded.length) {
		for (const source of nested.keys()) {
			if (excluded.some(element => source.contains(element))) nested.set(source, includedControls(state, source));
		}
	}
	const graph = admitCopies(state, plans, nested);
	const changed = new Set<Element>();
	const updates: (PickerUpdate | SummaryUpdate)[] = [];
	for (const element of finishingOrder(graph)) {
		const admitted = state.displayCopies.admitted.get(element)!;
		const sources = plans.get(element)!.filter(source => admitted.has(source));
		const nestedChanged = (source: Element) => {
			for (const dependency of admitted.get(source)!) if (changed.has(dependency)) return true;
			return false;
		};
		const update = summaries.has(element)
			? planSummaryUpdate(state, element, sources, changes, excluded, nestedChanged, dirtyShows)
			: planPickerUpdate(state, element, sources, changes, nestedChanged, dirtyShows);
		if (update.changed) changed.add(element);
		updates.push(update);
	}

	// Withdraw replaced IDs together so one receiver's stale copy cannot block another receiver's new copy.
	for (const update of updates) {
		if ('summary' in update) withdrawSummaryCopies(state, update);
		else withdrawPickerCopies(state, update);
	}
	const visibilityStyles = new Map<Node, string | null>();
	for (const update of updates) {
		if ('summary' in update) applySummaryUpdate(state, update, visibilityStyles);
		else applyPickerUpdate(state, update, visibilityStyles);
	}
	return visibilityStyles;
}
