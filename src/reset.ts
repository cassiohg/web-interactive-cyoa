import { removeElements, resetCloners } from './cloning';
import type { WicElementConfiguration } from './configuration-data';
import { isInDisplayCopy } from './display-copies';
import { resetIncrements } from './increments';
import { resetPickers } from './picker';
import { activateReactivity, pauseReactivity } from './reactivity';
import { createInstanceDefaultState } from './reactivity-instance';
import { resetRolls, resetRollTallyContributions } from './rolls';
import { getOptionalAttribute } from './wic-elements-with-targets';
import { getWicState, logCounterContributionChange, updateCounterContribution, type WicState } from './wic-state';

export type ResetConfiguration = WicElementConfiguration & { readonly kind: 'reset' };

/** Snapshots the matched subtrees before cleanup or state changes can alter the selector's matches. */
function collectResetElements(wic: WicState, document: Document, selector: string): Set<Element> {
	const elements = new Set<Element>();
	const { roots } = wic.displayCopies;
	for (const match of document.querySelectorAll(selector)) {
		if (!isInDisplayCopy(match, roots)) elements.add(match);
	}

	// Set iteration visits each new descendant once, even when both parent and child matched.
	for (const element of elements) {
		for (const child of element.children) {
			if (!roots.has(child)) elements.add(child);
		}
	}
	return elements;
}

/** Only a cloner included in the reset supplies roots for removal, wherever it placed them. */
function* clonesToRemove(wic: WicState, elements: ReadonlySet<Element>): Iterable<Element> {
	for (const element of elements) {
		const cloner = wic.cloners.get(element);
		if (cloner) yield* cloner.roots;
	}
}

/** Withdraws individual contributions for a bounded reset or reports withdrawals before a global clear. */
function resetCounters(wic: WicState, elements?: ReadonlySet<Element>): void {
	for (const [label, entries] of wic.contributions) {
		for (const contribution of entries.keys()) {
			const owner = 'nodeType' in contribution ? contribution : contribution.owner;
			if (elements && !elements.has(owner)) continue;
			const source = 'nodeType' in contribution ? wic.preparedElements.get(contribution) : contribution;
			if (typeof source !== 'object') continue;
			if (elements) {
				updateCounterContribution(wic, source, label);
			} else {
				logCounterContributionChange('configuration' in source ? source.configuration : source, label);
			}
		}
	}
	if (elements) return;

	// A global reset also clears overflowed totals left after all contributions were withdrawn.
	wic.setCounters(draft => {
		for (const key of Object.keys(draft)) draft[key] = 0;
	});
	wic.contributions.clear();
}

/** Restores a surviving instance and discards the selection saved by force-selection. */
function resetInstance(wic: WicState, element: Element): void {
	const configuration = wic.preparedElements.get(element);
	if (typeof configuration !== 'object' || configuration.kind !== 'instance' || !configuration.setState) return;
	configuration.selectedBeforeForce = undefined;
	configuration.setState(createInstanceDefaultState(configuration));
}

/**
 * Restores defaults and settles saved configurations once for the whole reset.
 * @param configuration The clicked reset's saved configuration. Omitting it requests a global reset.
 */
export function reset(configuration?: ResetConfiguration): void {
	const wic = getWicState();
	const selector = configuration && getOptionalAttribute(configuration.attributes, 'selector');
	if (selector?.rejected) return;
	const elements = configuration && selector
		? collectResetElements(wic, configuration.element.ownerDocument, selector.resolvedValue) : undefined;
	if (elements?.size === 0) return;

	// WIC removes owned clones first so their contributions and records are gone before it resets survivors.
	pauseReactivity();
	try {
		removeElements(wic, elements ? clonesToRemove(wic, elements) : wic.clones.keys());
		resetCounters(wic, elements);
		resetRollTallyContributions(wic, elements);
		resetPickers(wic, elements);

		// Only a global reset starts every cloner and increment over. Other pending checks still need to settle.
		if (!elements) wic.pendingLimitChecks.clear();
		resetCloners(wic, elements);
		resetIncrements(wic, elements);
		resetRolls(wic, elements);

		// A global reset also visits retained picker sources outside the document.
		if (elements) {
			for (const element of elements) resetInstance(wic, element);
		} else {
			for (const source of wic.sources.values()) resetInstance(wic, source.element);
		}
	} finally {
		activateReactivity();
	}
}
