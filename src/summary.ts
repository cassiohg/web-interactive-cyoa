import type { WicElementConfiguration } from './configuration-data';
import { HTML_NAMESPACE_URI } from './constants';
import { diagnostics } from './diagnostics';
import { copyMirror, mirrorRootClass } from './mirror-copying';
import { querySavedSelector } from './wic-elements-with-targets';
import type { WicState } from './wic-state';

/** A prepared summary and its current outermost source instances in document order. */
export type SummaryConfiguration = WicElementConfiguration & {
	readonly kind: 'summary';
	sources: readonly Element[];
};

interface Summary {
	readonly configuration: SummaryConfiguration;
	readonly matches: Set<Element>;
	readonly mirrors: Map<Element, Element>;
	readonly collisions: Map<Element, string>;
}

/** Records shared by preparation, DOM observation and cleanup for one WIC lifetime. */
export interface SummaryState {
	readonly entries: Map<Element, Summary>;
	readonly mirrorRoots: WeakSet<EventTarget>;
	readonly hiddenMirrorStyles: WeakMap<Element, string | null>;
	readonly excluded: WeakSet<Element>;
	readonly pending: Set<Summary>;
	observer?: MutationObserver;
	synchronizing?: boolean;
}

interface SummaryUpdate {
	readonly summary: Summary;
	readonly sources: readonly Element[];
	readonly replacements: Set<Element>;
	readonly hidden: Map<Element, boolean>;
}

/**
 * Checks whether a node belongs to a generated mirror, including a shadow tree under that mirror.
 * @param node The node to check, including the mirror root itself.
 * @param roots The generated roots tracked by identity.
 */
export function isInMirroredSubtree(node: Node, roots: WeakSet<EventTarget>): boolean {
	let current: Node | null = node;
	while (current) {
		if (roots.has(current)) return true;
		current = current.parentNode ?? (current.nodeType === 11 ? (current as ShadowRoot).host ?? null : null);
	}
	return false;
}

/**
 * Evaluates the saved selector and returns eligible matches before outermost filtering.
 * @param state Shared prepared elements and mirror roots.
 * @param configuration The summary and its saved selector.
 * @param newInstances When supplied, only these newly prepared instances can be admitted.
 */
export function resolveSummarySources(
	state: WicState, configuration: SummaryConfiguration, newInstances?: ReadonlySet<Element>,
): Element[] {
	const attribute = configuration.attributes.get('selector');
	if (!attribute || attribute.rejected) return [];
	const { element } = configuration;
	const matches = querySavedSelector(element, 'selector', attribute,
		selector => element.ownerDocument.querySelectorAll(selector));
	return Array.from(matches ?? []).filter(match => {
		if (newInstances && !newInstances.has(match)) return false;
		const prepared = state.preparedElements.get(match);
		return typeof prepared === 'object' && prepared.kind === 'instance' && isEligibleSource(state, match);
	});
}

function isEligibleSource(state: WicState, element: Element): boolean {
	if (isInMirroredSubtree(element, state.summaries.mirrorRoots)) return false;
	for (let parent = element.parentElement; parent; parent = parent.parentElement) {
		if (parent.namespaceURI === HTML_NAMESPACE_URI &&
			(parent.localName === 'template' || parent.localName === 'wic-summary')) return false;
	}
	return true;
}

/**
 * Registers each new summary or adds the source matches found by the current preparation batch.
 * @param state Shared WIC state that owns the summary records and document observer.
 * @param resolved Newly resolved summary references.
 */
export function registerSummaries(state: WicState, resolved: ReadonlyMap<SummaryConfiguration, Element[]>): void {
	const { entries, pending } = state.summaries;
	for (const [configuration, matches] of resolved) {
		const { element } = configuration;
		let summary = entries.get(element);
		if (!summary) {
			summary = { configuration, matches: new Set(), mirrors: new Map(), collisions: new Map() };
			entries.set(element, summary);
		}
		for (const match of matches) summary.matches.add(match);
		pending.add(summary);

		// Observe before settling so the first Solid flushes and later page changes follow the same update path.
		if (!state.summaries.observer) {
			const document = element.ownerDocument;
			const Observer = document.defaultView?.MutationObserver;
			if (!Observer) continue;
			const observer = new Observer(records => synchronizeSummaries(state, records));
			observer.observe(document, { subtree: true, attributes: true, childList: true, characterData: true });
			state.summaries.observer = observer;
		}
	}
}

/**
 * Releases summary records after WIC removes prepared elements and detaches their DOM.
 * @param state Shared summary records.
 * @param elements The complete set of elements removed by this operation.
 */
export function removeSummaryElements(state: WicState, elements: ReadonlySet<Element>): void {
	const { entries, pending } = state.summaries;
	for (const summary of entries.values()) {
		const { configuration, matches, mirrors, collisions } = summary;
		if (elements.has(configuration.element)) {
			entries.delete(configuration.element);
			pending.delete(summary);
			for (const root of mirrors.values()) root.remove();
			configuration.sources = [];
			mirrors.clear();
			matches.clear();
			collisions.clear();
			continue;
		}

		// A source can be removed elsewhere in the document while its mirror is inside another source's content.
		for (const element of elements) {
			if (!matches.delete(element)) continue;
			mirrors.get(element)?.remove();
			mirrors.delete(element);
			collisions.delete(element);
			pending.add(summary);
		}
	}
}

/**
 * Settles every affected mirror, including work waiting for mutation observer delivery.
 * @param state Shared WIC state.
 * @param delivered Records already delivered to the observer, if called by it.
 */
export function synchronizeSummaries(state: WicState, delivered: readonly MutationRecord[] = []): void {
	const summaries = state.summaries;
	if (!summaries.entries.size || summaries.synchronizing) return;
	summaries.synchronizing = true;
	try {
		let changes = [...delivered, ...(summaries.observer?.takeRecords() ?? [])];
		while (changes.length || summaries.pending.size) {
			const pending = new Set(summaries.pending);
			summaries.pending.clear();
			const visibilityStyles = applySummaryUpdates(state, planSummaryUpdates(state, changes, pending));

			// The dependency order already propagates these mirror writes. Process edits made by DOM callbacks.
			changes = (summaries.observer?.takeRecords() ?? [])
				.filter(record => isSourceMutation(record, summaries.mirrorRoots, visibilityStyles));
		}
	} finally {
		summaries.synchronizing = false;
	}
}

function isSourceMutation(
	record: MutationRecord, roots: WeakSet<EventTarget>, visibilityStyles: ReadonlyMap<Node, string | null>,
): boolean {
	if (record.type === 'childList') {
		const nodes = [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)];
		return nodes.some(node => !roots.has(node));
	}
	// WIC only changes visibility on a connected copy. Other edits can be content of an enclosing source.
	if (record.type !== 'attributes' || !roots.has(record.target)) return true;
	return record.attributeName !== 'hidden' && (record.attributeName !== 'style' ||
		(record.target as Element).getAttribute('style') !== visibilityStyles.get(record.target));
}

/** Finds the current outermost sources among the previously admitted instances. */
function currentSources(state: WicState, summary: Summary): Element[] {
	const { element } = summary.configuration;
	if (!element.isConnected || isInMirroredSubtree(element, state.summaries.mirrorRoots)) return [];
	const eligible = new Set(Array.from(summary.matches).filter(source =>
		source.isConnected && source.ownerDocument === element.ownerDocument && isEligibleSource(state, source)));
	const outermost: Element[] = [];
	for (const source of eligible) {
		let parent = source.parentElement;
		while (parent && !eligible.has(parent)) parent = parent.parentElement;
		if (!parent) outermost.push(source);
	}
	// DOCUMENT_POSITION_PRECEDING is set when the right-hand source occurs first.
	return outermost.sort((left, right) => left.compareDocumentPosition(right) & 2 ? 1 : -1);
}

/** Finds real nested summaries in each source, stopping at content omitted from its copy. */
function nestedSummaries(state: SummaryState, source: Element): Set<Summary> {
	const dependencies = new Set<Summary>();
	for (const element of Array.from(source.querySelectorAll('wic-summary'))) {
		const summary = state.entries.get(element);
		if (!summary || isInMirroredSubtree(element, state.mirrorRoots)) continue;
		let ancestor: Element | null = element;
		while (ancestor && ancestor !== source && !state.excluded.has(ancestor)) ancestor = ancestor.parentElement;
		if (ancestor === source) dependencies.add(summary);
	}
	return dependencies;
}

/** Visits the graph in dependency-first finishing order without recursive stack growth. */
function finishingOrder(graph: ReadonlyMap<Summary, ReadonlySet<Summary>>): Summary[] {
	const order: Summary[] = [];
	const visited = new Set<Summary>();
	for (const root of graph.keys()) {
		if (visited.has(root)) continue;
		visited.add(root);
		const stack = [{ summary: root, dependencies: graph.get(root)!.values() }];
		while (stack.length) {
			const { summary, dependencies } = stack.at(-1)!;
			const next = dependencies.next();
			if (next.done) {
				order.push(summary);
				stack.pop();
			} else if (!visited.has(next.value)) {
				visited.add(next.value);
				stack.push({ summary: next.value, dependencies: graph.get(next.value)!.values() });
			}
		}
	}
	return order;
}

/** Walks reversed dependencies to find every participant, including self-edges and overlapping cycles. */
function excludeCycles(
	state: SummaryState, graph: ReadonlyMap<Summary, ReadonlySet<Summary>>, order: readonly Summary[],
): Element[] {
	const incoming = new Map(order.map(summary => [summary, new Set<Summary>()]));
	for (const [summary, dependencies] of graph) {
		for (const dependency of dependencies) incoming.get(dependency)!.add(summary);
	}
	const visited = new Set<Summary>();
	const excluded: Element[] = [];
	for (const root of order.toReversed()) {
		if (visited.has(root)) continue;
		const component = new Set([root]);
		visited.add(root);
		for (const summary of component) {
			for (const previous of incoming.get(summary)!) {
				if (visited.has(previous)) continue;
				visited.add(previous);
				component.add(previous);
			}
		}
		if (component.size === 1 && !graph.get(root)!.has(root)) continue;
		const elements = Array.from(component, summary => summary.configuration.element);
		for (const element of elements) {
			state.excluded.add(element);
			excluded.push(element);
		}
		diagnostics.error({ source: root.configuration.element, reason: 'Summary cycle.', details: { summaries: elements } });
	}
	return excluded;
}

/** Plans replacements and visibility changes before exchanging any IDs in the document. */
function planSummaryUpdates(state: WicState, changes: readonly MutationRecord[], pending: ReadonlySet<Summary>) {
	const summaries = state.summaries;
	const sources = new Map<Summary, Element[]>();
	const nested = new Map<Element, Set<Summary>>();
	const graph = new Map<Summary, Set<Summary>>();

	// Determine which real summaries each admitted source would include before expanding any nested output.
	for (const summary of summaries.entries.values()) {
		const current = currentSources(state, summary);
		sources.set(summary, current);
		const dependencies = new Set<Summary>();
		graph.set(summary, dependencies);
		for (const source of current) {
			let included = nested.get(source);
			if (!included) nested.set(source, included = nestedSummaries(summaries, source));
			for (const dependency of included) dependencies.add(dependency);
		}
	}
	const order = finishingOrder(graph);
	const excluded = excludeCycles(summaries, graph, order);
	const changedSummaries = new Set(pending);
	const updates: SummaryUpdate[] = [];
	const retryCollisions = changes.some(record => record.type === 'childList' || record.attributeName === 'id');

	// Finishing order keeps dependencies before consumers after all edges into cycle participants are pruned.
	for (const summary of order) {
		const current = sources.get(summary)!;
		const previous = summary.configuration.sources;
		summary.configuration.sources = current;
		if (current.length !== previous.length || current.some((source, index) => source !== previous[index])) {
			changedSummaries.add(summary);
		}

		const replacements = new Set<Element>();
		const hidden = new Map<Element, boolean>();
		for (const source of current) {
			const mirror = summary.mirrors.get(source);
			const records = changes.filter(record => source.contains(record.target));
			const cycleChanged = excluded.some(element => source.contains(element));
			const dependencies = cycleChanged ? nestedSummaries(summaries, source) : nested.get(source)!;
			const nestedChanged = Array.from(dependencies).some(dependency => changedSummaries.has(dependency));
			const replace = mirror
				? cycleChanged || nestedChanged || records.some(record => changesCopiedContent(record, source, mirror))
				: !summary.collisions.has(source) || retryCollisions || cycleChanged || nestedChanged || records.length > 0;
			if (replace) replacements.add(source);
			// Visibility follows source DOM changes. A mutation elsewhere does not publish a source state change.
			if (!replace && !records.length && !changes.some(record => record.target === mirror)) continue;
			const prepared = state.preparedElements.get(source);
			const hide = typeof prepared !== 'object' || prepared.kind !== 'instance' || !prepared.state?.selected;
			if (replace || (mirror && mirror.hasAttribute('hidden') !== hide)) hidden.set(source, hide);
		}
		if (hidden.size) changedSummaries.add(summary);
		updates.push({ summary, sources: current, replacements, hidden });
	}
	return updates;
}

function changesCopiedContent(record: MutationRecord, source: Element, mirror: Element): boolean {
	if (record.type !== 'attributes' || record.target !== source) return true;
	if (record.attributeName === 'hidden') return false;
	return record.attributeName !== 'class' || (mirror.getAttribute('class') ?? '') !== (mirrorRootClass(source) ?? '');
}

/** Withdraws old IDs together, then mounts consistent copies in dependency order. */
function applySummaryUpdates(state: WicState, updates: readonly SummaryUpdate[]): Map<Node, string | null> {
	const { mirrorRoots, hiddenMirrorStyles, excluded } = state.summaries;
	for (const { summary, sources, replacements } of updates) {
		const current = new Set(sources);
		for (const [source, mirror] of summary.mirrors) {
			if (current.has(source) && !replacements.has(source)) continue;
			mirror.remove();
			summary.mirrors.delete(source);
		}
		for (const source of summary.collisions.keys()) {
			if (!current.has(source)) summary.collisions.delete(source);
		}
	}

	const visibilityStyles = new Map<Node, string | null>();
	for (const { summary, sources, replacements, hidden } of updates) {
		const { element, id } = summary.configuration;
		// Check live IDs as well as the IDs of the candidates staged for this summary.
		const stagedIds = new Set<string>();
		for (const source of sources) {
			if (!hidden.has(source)) continue;
			const hide = hidden.get(source)!;
			if (!replacements.has(source)) {
				setMirrorHidden(summary.mirrors.get(source)!, hide, hiddenMirrorStyles, visibilityStyles);
				continue;
			}
			const mirror = copyMirror(source, id!, excluded);
			const ids = new Set<string>();
			const duplicate = findDuplicateId(mirror, stagedIds, ids);
			if (duplicate !== undefined) {
				if (summary.collisions.get(source) !== duplicate) {
					diagnostics.error({
						source: element, reason: 'Duplicate mirror ID.', details: { id: duplicate, sourceInstance: source },
					});
				}
				summary.collisions.set(source, duplicate);
				continue;
			}
			summary.collisions.delete(source);
			for (const value of ids) stagedIds.add(value);
			setMirrorHidden(mirror, hide, hiddenMirrorStyles);
			mirrorRoots.add(mirror);
			summary.mirrors.set(source, mirror);
		}
		placeMirrors(summary, sources);
	}
	return visibilityStyles;
}

/** Keeps the mirror hidden even when authored CSS gives it a display value. */
function setMirrorHidden(
	mirror: Element, hide: boolean, hiddenStyles: WeakMap<Element, string | null>,
	visibilityStyles?: Map<Node, string | null>,
): void {
	if (hide) {
		if (!hiddenStyles.has(mirror)) hiddenStyles.set(mirror, mirror.getAttribute('style'));
		(mirror as HTMLElement).style.setProperty('display', 'none', 'important');
	} else {
		const style = hiddenStyles.get(mirror);
		if (style === null) mirror.removeAttribute('style');
		else if (style !== undefined) mirror.setAttribute('style', style);
		hiddenStyles.delete(mirror);
	}
	visibilityStyles?.set(mirror, mirror.getAttribute('style'));
	mirror.toggleAttribute('hidden', hide);
}

function findDuplicateId(root: Element, staged: ReadonlySet<string>, ids: Set<string>): string | undefined {
	for (const element of [root, ...Array.from(root.querySelectorAll('[id]'))]) {
		if (!element.hasAttribute('id')) continue;
		const { id } = element;
		if (staged.has(id) || ids.has(id) || root.ownerDocument.getElementById(id)) return id;
		ids.add(id);
	}
}

/** Leaves other direct children in place, moving only mirrors that are out of order. */
function placeMirrors(summary: Summary, sources: readonly Element[]): void {
	const { element } = summary.configuration;
	let next: Element | null = null;
	for (let index = sources.length - 1; index >= 0; index--) {
		const mirror = summary.mirrors.get(sources[index]!);
		if (!mirror) continue;
		if (mirror.parentNode !== element || mirror.nextSibling !== next) element.insertBefore(mirror, next);
		next = mirror;
	}
}
