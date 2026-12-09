import { createInstanceDefaultState } from './reactivity-instance';
import { diagnostics } from './diagnostics';
import { activateReactivity, pauseReactivity } from './reactivity';
import { getWicState } from './wic-state';
import { removeElements, resetCloners } from './cloning';
import { resetIncrements } from './increments';
import { resetPickers } from './picker';
import { resetRolls } from './rolls';

/** Restores the remaining instances to defaults and settles their saved configurations before accepting clicks. */
export function reset(): void {
	const wic = getWicState();
	pauseReactivity();
	removeElements(wic, wic.clones.keys());
	resetPickers(wic);
	wic.pendingLimitChecks.clear();
	resetCloners(wic);
	resetIncrements(wic);
	resetRolls(wic);

	// Reset every stored total, including totals left after all contributions were withdrawn, before rebuilding amounts.
	for (const [label, entries] of wic.contributions) {
		for (const element of entries.keys()) {
			const configuration = wic.preparedElements.get(element);
			if (configuration && configuration !== 'other' && (configuration.kind === 'increment' || configuration.kind === 'roll')) {
				diagnostics.providedStateChange(configuration, 'contribution', undefined, label);
			}
		}
	}
	wic.setCounters(draft => {
		for (const key of Object.keys(draft)) draft[key] = 0;
	});
	wic.contributions.clear();

	// Discard saved selections from force-selection as each instance returns to its defaults.
	for (const source of wic.sources.values()) {
		const configuration = wic.preparedElements.get(source.element);
		if (configuration !== source || configuration?.kind !== 'instance' || !configuration.setState) continue;
		configuration.selectedBeforeForce = undefined;
		configuration.setState(createInstanceDefaultState(configuration));
	}

	// Expressions rebuild contributions and DOM values before freeze evaluation and WIC clicks resume.
	activateReactivity();
}
