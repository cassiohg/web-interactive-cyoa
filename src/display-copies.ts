import { diagnostics } from './diagnostics';
import { applyPickerUpdate, planPickerCopies, planPickerUpdate, withdrawPickerCopies, type PickerUpdate } from './picker';
import {
	captureShowAnimation, clearShowAnimation, playPendingShowAnimations, playShowAnimation, removeShowAnimation,
	restoreShowAnimation, type ShowAnimationProperties, type ShowAnimationSnapshot,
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
	element: Element | null;
	snapshot?: ShowAnimationSnapshot;
	continuePlayback: boolean;
	pendingRestore: boolean;
}

type ShowSource = Element | CopiedShow;

interface CopyRoot {
	shows: Map<ShowSource, CopiedShow>;
	active: boolean;
}

interface ShowUpdate {
	readonly element: Element;
	readonly animation: ShowAnimationProperties | null;
}

export interface DisplayCopiesState {
	readonly roots: WeakSet<EventTarget>;
	readonly observers: Map<Document | DocumentFragment, MutationObserver>;
	readonly records: MutationRecord[];
	readonly copyRoots: Map<Element, Map<Element, CopyRoot>>;
	readonly copiedShows: WeakMap<Element, CopiedShow>;
	readonly showsByOriginal: Map<Element, Set<CopiedShow>>;
	readonly pendingRestores: Set<CopiedShow>;
	readonly dirtyShows: Set<Element>;
	readonly showUpdates: ShowUpdate[];
	admitted: Copies;
	blocked: Map<Element, Set<Element>>;
	pending: boolean;
	scheduled: boolean;
	synchronizing: boolean;
}

/** Creates the records for copy planning and show animation propagation in one WIC lifetime. */
export function createDisplayCopiesState(): DisplayCopiesState {
	return {
		roots: new WeakSet(), observers: new Map(), records: [], admitted: new Map(), blocked: new Map(),
		copyRoots: new Map(), copiedShows: new WeakMap(), showsByOriginal: new Map(), pendingRestores: new Set(),
		dirtyShows: new Set(), showUpdates: [], pending: false, scheduled: false, synchronizing: false,
	};
}

/** Records a show assignment independently of DOM observation, including equal-text assignments. */
export function requestShowUpdate(
	state: WicState, element: Element, contentChanged: boolean, animation?: ShowAnimationProperties | null,
): void {
	const display = state.displayCopies;
	// Text assignments only need a copy update if the page has a renderer, but playback also uses the pass for originals.
	const updateCopies = contentChanged && !!(state.summaries.entries.size || state.pickers.entries.size);
	if (updateCopies) display.dirtyShows.add(element);
	if (animation !== undefined) display.showUpdates.push({ element, animation });
	if (updateCopies || animation !== undefined) requestDisplayUpdate(state);
}

/** Captures copied-show playback before a root is withdrawn, retaining its identities for replacement. */
export function withdrawDisplayCopy(state: WicState, receiver: Element, source: Element, replacing: boolean): void {
	const display = state.displayCopies;
	const roots = display.copyRoots.get(receiver);
	const root = roots?.get(source);
	if (!root) return;
	for (const show of root.shows.values()) {
		const element = show.element;
		if (!element) continue;
		if (replacing && !show.pendingRestore) show.snapshot = captureShowAnimation(state.showAnimations, element);
		removeShowAnimation(state.showAnimations, element);
		display.copiedShows.delete(element);
		const copies = display.showsByOriginal.get(show.original);
		copies?.delete(show);
		if (!copies?.size) display.showsByOriginal.delete(show.original);
		show.element = null;
		if (!replacing) display.pendingRestores.delete(show);
	}
	root.active = false;
	if (!replacing) {
		roots!.delete(source);
		if (!roots!.size) display.copyRoots.delete(receiver);
	}
}

/** Registers admitted show pairs after collision checking; playback is restored after all roots are mounted. */
export function registerDisplayCopy(
	state: WicState, receiver: Element, source: Element, pairs: readonly [Element, Element][],
): void {
	const display = state.displayCopies;
	const roots = display.copyRoots.get(receiver);
	const root = roots?.get(source);
	const shows = new Map<ShowSource, CopiedShow>();
	for (const [original, element] of pairs) {
		if (original.localName !== 'wic-show') continue;
		const copiedSource = display.copiedShows.get(original);
		const prepared = state.preparedElements.get(original);
		if (!copiedSource && !(typeof prepared === 'object' && prepared.kind === 'show' && prepared.animate)) continue;
		const key = copiedSource ?? original;
		let show = root?.shows.get(key);
		const existing = !!show;
		if (!show) {
			show = { original: copiedSource?.original ?? original, element: null, continuePlayback: false,
				pendingRestore: false };
			show.snapshot = copiedSource?.pendingRestore ? copiedSource.snapshot
				: captureShowAnimation(state.showAnimations, original);
		}
		show.continuePlayback = existing;
		show.pendingRestore = true;
		show.element = element;
		display.pendingRestores.add(show);
		display.copiedShows.set(element, show);
		let copies = display.showsByOriginal.get(show.original);
		if (!copies) display.showsByOriginal.set(show.original, copies = new Set());
		copies.add(show);
		shows.set(key, show);
	}
	// Shows absent from the replacement no longer have a corresponding copy.
	for (const [key, show] of root?.shows ?? []) if (!shows.has(key)) display.pendingRestores.delete(show);
	if (shows.size) {
		const receiverRoots = roots ?? new Map<Element, CopyRoot>();
		receiverRoots.set(source, { shows, active: true });
		if (!roots) display.copyRoots.set(receiver, receiverRoots);
	} else if (roots) {
		roots.delete(source);
		if (!roots.size) display.copyRoots.delete(receiver);
	}
}

function finishDisplayAnimations(state: WicState): void {
	const display = state.displayCopies;
	for (const show of display.pendingRestores) {
		if (show.element && show.snapshot) {
			restoreShowAnimation(state.showAnimations, show.element, show.snapshot, show.continuePlayback);
		}
		show.snapshot = undefined;
		show.pendingRestore = false;
	}
	display.pendingRestores.clear();
	for (const { element, animation } of display.showUpdates.splice(0)) {
		// Colors and other reactive DOM effects have settled. Discover each display's own current CSS after mounting copies.
		const prepared = state.preparedElements.get(element);
		if (typeof prepared !== 'object' || prepared.kind !== 'show') continue;
		if (animation === null) clearShowAnimation(state.showAnimations, element);
		else playShowAnimation(state.showAnimations, element, animation);
		for (const show of display.showsByOriginal.get(element) ?? []) {
			if (!show.element) continue;
			if (animation === null) clearShowAnimation(state.showAnimations, show.element);
			else playShowAnimation(state.showAnimations, show.element, animation);
		}
	}
	// Failed admissions have no mounted replacement and must not retain old show records.
	for (const [receiver, roots] of display.copyRoots) {
		for (const [source, root] of roots) if (!root.active) roots.delete(source);
		if (!roots.size) display.copyRoots.delete(receiver);
	}
	playPendingShowAnimations(state.showAnimations);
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

/** Schedules a display pass after changes to picker or instance state. */
export function requestDisplayUpdate(state: WicState): void {
	const display = state.displayCopies;
	display.pending = true;
	if (display.scheduled || display.synchronizing || !state.clicksEnabled) return;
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
