import type { WicElementConfiguration } from './configuration-data';
import { HTML_NAMESPACE_URI } from './constants';
import { diagnostics } from './diagnostics';
import { isInDisplayCopy, isInDisplayTree, registerDisplayCopy, withdrawDisplayCopy } from './display-copies';
import { authoredInlineStyle, setHidden, type HiddenStyles } from './hidden';
import { copyMirror, findDuplicateId, mirrorRootClass } from './mirror-copying';
import { querySavedSelector } from './wic-elements-with-targets';
import type { WicState } from './wic-state';

/** A prepared summary and its current outermost source instances in document order. */
export type SummaryConfiguration = WicElementConfiguration & {
	readonly kind: 'summary';
	sources: readonly Element[];
};

interface Mirror {
	readonly root: Element;
	readonly sourceStyle: string | null;
}

interface Summary {
	readonly configuration: SummaryConfiguration;
	readonly matches: Set<Element>;
	readonly mirrors: Map<Element, Mirror>;
	readonly collisions: Map<Element, string>;
}

/** Records shared by preparation, DOM observation and cleanup for one WIC lifetime. */
export interface SummaryState {
	readonly entries: Map<Element, Summary>;
	readonly mirrorRoots: WeakSet<EventTarget>;
	readonly excluded: WeakSet<Element>;
	readonly pending: Set<Summary>;
}

export interface SummaryUpdate {
	readonly changed: boolean;
	readonly summary: Summary;
	readonly sources: readonly Element[];
	readonly replacements: Set<Element>;
	readonly hidden: Map<Element, boolean>;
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
		return typeof prepared === 'object' && prepared.kind === 'instance' &&
			!match.contains(element) && isEligibleSource(state, match);
	});
}

function isEligibleSource(state: WicState, element: Element): boolean {
	if (isInDisplayCopy(element, state.displayCopies.roots)) return false;
	for (let parent = element.parentElement; parent; parent = parent.parentElement) {
		if (parent.namespaceURI === HTML_NAMESPACE_URI &&
			(parent.localName === 'template' || parent.localName === 'wic-summary')) return false;
	}
	return true;
}

/**
 * Registers each new summary or adds the source matches found by the current preparation batch.
 * @param state Shared WIC state that owns the summary records.
 * @param resolved Newly resolved summary references.
 */
export function registerSummaries(state: WicState, resolved: ReadonlyMap<SummaryConfiguration, Element[]>): void {
	const { entries, pending } = state.summaries;
	for (const [configuration, matches] of resolved) {
		const { element } = configuration;
		let summary = entries.get(element);
		if (!summary) {
			const selector = configuration.attributes.get('selector');
			element.classList.toggle('error', !selector || !!selector.rejected);
			summary = { configuration, matches: new Set(), mirrors: new Map(), collisions: new Map() };
			entries.set(element, summary);
		}
		for (const match of matches) summary.matches.add(match);
		pending.add(summary);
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
			for (const [source, { root }] of mirrors) {
				withdrawDisplayCopy(state, configuration.element, source, false);
				root.remove();
			}
			configuration.sources = [];
			mirrors.clear();
			matches.clear();
			collisions.clear();
			continue;
		}

		// A source can be removed elsewhere in the document while its mirror is inside another source's content.
		for (const element of elements) {
			if (!matches.delete(element)) continue;
			withdrawDisplayCopy(state, configuration.element, element, false);
			mirrors.get(element)?.root.remove();
			mirrors.delete(element);
			collisions.delete(element);
			pending.add(summary);
		}
	}
}

/** Finds the current outermost sources among the previously admitted instances. */
function currentSources(state: WicState, summary: Summary): Element[] {
	const { element } = summary.configuration;
	if (!isInDisplayTree(state, element)) return [];
	const eligible = new Set(Array.from(summary.matches).filter(source =>
		source.isConnected && source.ownerDocument === element.ownerDocument && !source.contains(element) &&
		isEligibleSource(state, source)));
	const outermost: Element[] = [];
	for (const source of eligible) {
		let parent = source.parentElement;
		while (parent && !eligible.has(parent)) parent = parent.parentElement;
		if (!parent) outermost.push(source);
	}
	// DOCUMENT_POSITION_PRECEDING is set when the right-hand source occurs first.
	return outermost.sort((left, right) => left.compareDocumentPosition(right) & 2 ? 1 : -1);
}

/** Collects the outermost eligible sources of every prepared summary before applying display updates. */
export function planSummaryCopies(state: WicState): Map<Element, Element[]> {
	const plans = new Map<Element, Element[]>();
	for (const [element, summary] of state.summaries.entries) plans.set(element, currentSources(state, summary));
	return plans;
}

/** Plans mirror replacements and visibility for one receiver in dependency order. */
export function planSummaryUpdate(
	state: WicState, element: Element, sources: readonly Element[], changes: readonly MutationRecord[],
	excluded: readonly Element[], nestedChanged: (source: Element) => boolean,
	dirtyShows: readonly Element[],
): SummaryUpdate {
	const summary = state.summaries.entries.get(element)!;
	const previous = summary.configuration.sources;
	let changed = state.summaries.pending.delete(summary) ||
		sources.length !== previous.length || sources.some((source, index) => source !== previous[index]);
	const retryCollisions = changes.some(record => record.type === 'childList' || record.attributeName === 'id');
	const replacements = new Set<Element>();
	const hidden = new Map<Element, boolean>();

	for (const source of sources) {
		const mirror = summary.mirrors.get(source);
		const records = changes.filter(record => source.contains(record.target));
		const dependencyChanged = excluded.some(element => source.contains(element)) || nestedChanged(source) ||
			dirtyShows.some(show => source.contains(show));
		const replace = mirror
			? dependencyChanged || records.some(record => changesCopiedContent(record, source, mirror, state.hiddenStyles))
			: !summary.collisions.has(source) || retryCollisions || dependencyChanged || records.length > 0;
		if (replace) replacements.add(source);
		if (!replace && !records.length && !changes.some(record => record.target === mirror?.root)) continue;
		const prepared = state.preparedElements.get(source);
		const hide = typeof prepared !== 'object' || prepared.kind !== 'instance' || !prepared.state?.selected;
		if (replace || (mirror && mirror.root.hasAttribute('hidden') !== hide)) hidden.set(source, hide);
	}
	if (hidden.size) changed = true;
	return { summary, sources, replacements, hidden, changed };
}

function changesCopiedContent(
	record: MutationRecord, source: Element, mirror: Mirror, hiddenStyles: HiddenStyles,
): boolean {
	if (record.type !== 'attributes' || record.target !== source) return true;
	if (record.attributeName === 'hidden') return false;
	if (record.attributeName === 'style') return mirror.sourceStyle !== authoredInlineStyle(source, hiddenStyles);
	return record.attributeName !== 'class' || (mirror.root.getAttribute('class') ?? '') !== (mirrorRootClass(source) ?? '');
}

/** Withdraws stale summary mirrors and their IDs before any replacement is mounted. */
export function withdrawSummaryCopies(state: WicState, { summary, sources, replacements }: SummaryUpdate): void {
	const current = new Set(sources);
	for (const [source, mirror] of summary.mirrors) {
		if (current.has(source) && !replacements.has(source)) continue;
		withdrawDisplayCopy(state, summary.configuration.element, source, current.has(source));
		mirror.root.remove();
		summary.mirrors.delete(source);
	}
	for (const source of summary.collisions.keys()) {
		if (!current.has(source)) summary.collisions.delete(source);
	}
}

/** Publishes admitted summary mirrors in source order, preserving roots for visibility-only changes. */
export function applySummaryUpdate(
	state: WicState, update: SummaryUpdate, visibilityStyles: Map<Node, string | null>,
): void {
	const { hiddenStyles } = state;
	const { mirrorRoots, excluded } = state.summaries;
	const { summary, sources, replacements, hidden } = update;
	const { element, id } = summary.configuration;
	const stagedIds = new Set<string>();
	for (const source of sources) {
		if (!hidden.has(source)) continue;
		const hide = hidden.get(source)!;
		if (!replacements.has(source)) {
			const { root } = summary.mirrors.get(source)!;
			setHidden(root, hide, hiddenStyles, state.showAnimations);
			visibilityStyles.set(root, root.getAttribute('style'));
			continue;
		}
		const sourceStyle = authoredInlineStyle(source, hiddenStyles);
		const pairs: [Element, Element][] = [];
		const mirror = copyMirror(source, id!, excluded, sourceStyle, 'summary', pairs);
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
		setHidden(mirror, hide, hiddenStyles, state.showAnimations);
		mirrorRoots.add(mirror);
		state.displayCopies.roots.add(mirror);
		registerDisplayCopy(state, element, source, pairs);
		summary.mirrors.set(source, { root: mirror, sourceStyle });
	}
	summary.configuration.sources = sources;
	placeMirrors(summary, sources);
}

/** Leaves other direct children in place, moving only mirrors that are out of order. */
function placeMirrors(summary: Summary, sources: readonly Element[]): void {
	const { element } = summary.configuration;
	let next: Element | null = null;
	for (let index = sources.length - 1; index >= 0; index--) {
		const mirror = summary.mirrors.get(sources[index]!)?.root;
		if (!mirror) continue;
		if (mirror.parentNode !== element || mirror.nextSibling !== next) element.insertBefore(mirror, next);
		next = mirror;
	}
}
