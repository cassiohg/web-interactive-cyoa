import type { WicElementConfiguration } from './configuration-data';
import { HTML_NAMESPACE_URI } from './constants';
import { querySavedSelector } from './wic-elements-with-targets';
import type { WicState } from './wic-state';

/** A prepared summary and its eligible source instances in document order. */
export type SummaryConfiguration = WicElementConfiguration & {
	readonly kind: 'summary';
	sources: readonly Element[];
};

/**
 * Resolves the summary's saved selector in the document and stores its eligible sources.
 * @param configuration The summary and its saved selector.
 * @param preparedElements The index used to recognize prepared instances from any batch.
 */
export function resolveSummarySources(
	configuration: SummaryConfiguration, preparedElements: WicState['preparedElements'],
): void {
	const attribute = configuration.attributes.get('selector');
	if (!attribute) return;
	const { element } = configuration;
	const matches = querySavedSelector(element, 'selector', attribute,
		selector => element.ownerDocument.querySelectorAll(selector));
	if (matches) configuration.sources = collectSummarySources(matches, preparedElements);
}

/** Selects outermost eligible instances in query order, including instances from earlier batches. */
function collectSummarySources(matches: NodeListOf<Element>, preparedElements: WicState['preparedElements']): Element[] {
	const sources = new Set<Element>();
	matches.forEach(match => {
		const configuration = preparedElements.get(match);
		if (typeof configuration !== 'object' || configuration.kind !== 'instance') return;

		// The document query returns ancestors first. An included ancestor already covers this match.
		for (let ancestor = match.parentElement; ancestor; ancestor = ancestor.parentElement) {
			if (sources.has(ancestor)) return;
			if (ancestor.namespaceURI === HTML_NAMESPACE_URI &&
				(ancestor.localName === 'template' || ancestor.localName === 'wic-summary')) return;
		}
		sources.add(match);
	});
	return Array.from(sources);
}

/**
 * Checks whether an insertion would enter the shadow tree that contains a summary's mirrors.
 * @param parent The actual insertion parent, which can be an element or a shadow root.
 * @param preparedElements The index used to recognize prepared summaries.
 * @returns Whether the insertion parent is inside a summary's mirror tree.
 */
export function isInSummaryShadowTree(parent: Node, preparedElements: WicState['preparedElements']): boolean {
	// Follow shadow hosts outward to check nested shadow trees against any enclosing summary.
	for (let root = parent.getRootNode(); 'host' in root;) {
		const { host } = root as ShadowRoot;
		const summary = host.parentElement ? preparedElements.get(host.parentElement) : undefined;
		// Summary mirror hosts are appended after traversal and therefore have no prepared record.
		if (typeof summary === 'object' && summary.kind === 'summary' && !preparedElements.has(host)) return true;
		root = host.getRootNode();
	}
	return false;
}
