import { activateReactivity, createInstanceDefaultState, pauseReactivity } from './reactivity';
import { getWicState } from './wic-state';
import { removeElements } from './cloning';

/** Restores the remaining instances to defaults and settles their saved configurations before accepting clicks. */
export function reset(): void {
	const wic = getWicState();
	pauseReactivity();
	removeElements(wic, wic.clones.keys());

	// Reset every stored total, including totals left after all contributions were withdrawn, before rebuilding amounts.
	wic.setCounters(draft => {
		for (const key of Object.keys(draft)) draft[key] = 0;
	});
	wic.contributions.clear();

	// Each instance has a saved ID. The element index supplies its full record and existing store setter.
	for (const source of wic.sources.values()) {
		const configuration = wic.preparedElements.get(source.element);
		if (configuration !== source || configuration?.kind !== 'instance') continue;
		configuration.setState!(draft => { Object.assign(draft, createInstanceDefaultState(configuration)); });
	}

	// Expressions rebuild contributions and DOM values before freeze evaluation and WIC clicks resume.
	activateReactivity();
}
