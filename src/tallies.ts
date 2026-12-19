import { createStore } from '@solidjs/signals';
import type { WicElementConfiguration } from './configuration-data';
import { diagnostics } from './diagnostics';
import type { WicState } from './wic-state';

type TallyTotals = Partial<Record<string, number>>;

/** Each roll owns the applied size and its previous occurrence counts for an accepted tally label. */
export interface RollTally {
	readonly label: string;
	size: number | null;
	counts: Map<number, number>;
}

/** WIC identifiers cannot contain a colon. The prefix also protects special store property names. */
function tallyKey(label: string, value: number): string {
	return `:${label}:${value}`;
}

/**
 * Creates the shared tally store for one WIC lifetime.
 * @returns The setter and a tracked reader for a tally label and number, including numbers with no occurrences yet.
 */
export function createTallyStore() {
	const [tallies, setTallies] = createStore<TallyTotals>({}, { name: 'tallies' });
	return { setTallies, readTallyCount: (label: string, value: number) => tallies[tallyKey(label, value)] ?? 0 };
}

/**
 * Counts occurrences in the specified suffix of a roll's considered results.
 * @param results The roll's saved results in generation order.
 * @param positions The positions of its considered results.
 * @param size The applied tally size, or null for all considered results.
 * @returns The number of occurrences for each result in that suffix.
 */
export function countTallyResults(
	results: readonly number[], positions: readonly number[], size: number | null,
): Map<number, number> {
	const counts = new Map<number, number>();
	const start = size === null ? 0 : Math.max(0, positions.length - size);
	for (let index = start; index < positions.length; index++) {
		const result = results[positions[index]!]!;
		counts.set(result, (counts.get(result) ?? 0) + 1);
	}
	return counts;
}

/**
 * Replaces one roll's occurrences for a tally and stages the corresponding changes in the shared totals.
 * @param state The shared tally store.
 * @param configuration The roll contributing to the tally, for diagnostics.
 * @param tally The roll's tally record retaining its previous occurrence counts.
 * @param counts The replacement counts; an empty map withdraws the tally contribution.
 */
export function updateTallyContribution(
	state: WicState, configuration: WicElementConfiguration, tally: RollTally, counts: Map<number, number>,
): void {
	const { label, counts: previous } = tally;
	if (!previous.size && !counts.size) return;

	// Apply differences using the setter draft so the total includes other rolls' pending writes in this update.
	state.setTallies(draft => {
		for (const [value, count] of counts) {
			const difference = count - (previous.get(value) ?? 0);
			if (!difference) continue;
			const key = tallyKey(label, value);
			draft[key] = (draft[key] ?? 0) + difference;
			diagnostics.providedStateChange(configuration, 'tally', count, label, value);
		}
		for (const [value, count] of previous) {
			if (counts.has(value)) continue;
			const key = tallyKey(label, value);
			draft[key] = (draft[key] ?? 0) - count;
			diagnostics.providedStateChange(configuration, 'tally', 0, label, value);
		}
	});
	tally.counts = counts;
}

/** Zeroes all shared tally counts during a global reset after withdrawing each roll's occurrences. */
export function clearTallyTotals(state: WicState): void {
	state.setTallies(draft => {
		for (const key of Object.keys(draft)) draft[key] = 0;
	});
}
