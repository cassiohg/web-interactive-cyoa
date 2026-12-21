import { createStore } from '@solidjs/signals';
import type { WicElementConfiguration } from './configuration-data';
import { diagnostics } from './diagnostics';
import type { Roll } from './rolls';
import type { WicState } from './wic-state';

type TallyTotals = Partial<Record<string, number>>;

/** Each wic-roll owns the applied size and its previous occurrence counts for an accepted tally label. */
export interface RollTally {
	readonly label: string;
	size: number | null;
	readonly counts: Map<number, number>;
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
 * Counts occurrences in the specified suffix of a wic-roll's considered results.
 * @param results The wic-roll's saved results in generation order.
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

/** The setter draft includes the other wic-roll elements' pending writes to the same number in this update. */
function applyTallyCount(
	draft: TallyTotals, configuration: WicElementConfiguration, tally: RollTally, value: number, count: number,
): void {
	const { label, counts } = tally;
	const previous = counts.get(value) ?? 0;
	if (previous === count) return;
	if (count) counts.set(value, count);
	else counts.delete(value);

	// An absent number reads as zero. Drop its key when the last contributing wic-roll withdraws it.
	const key = tallyKey(label, value);
	const total = (draft[key] ?? 0) + (count - previous);
	if (total) draft[key] = total;
	else delete draft[key];
	diagnostics.providedStateChange(configuration, 'tally', count, label, value);
}

/**
 * Updates just the numbers entering and leaving each tally on an ordinary click.
 * @param state The shared tally totals.
 * @param roll The participating wic-roll with one new considered result at the end of its history.
 */
export function appendRollTallies(state: WicState, roll: Roll): void {
	const { configuration, results, consideredResultPositions: positions } = roll;
	const result = results[results.length - 1]!;
	for (const tally of roll.tallies) {
		const { size, counts } = tally;
		if (size === 0) continue;

		// Only a full, limited tally loses an occurrence. Skipped positions never occupy a place in its suffix.
		const leavingPosition = size === null ? undefined : positions.at(-size - 1);
		const leaving = leavingPosition === undefined ? undefined : results[leavingPosition];
		if (leaving === result) continue;
		state.setTallies(draft => {
			if (leaving !== undefined) applyTallyCount(draft, configuration, tally, leaving, counts.get(leaving)! - 1);
			applyTallyCount(draft, configuration, tally, result, (counts.get(result) ?? 0) + 1);
		});
	}
}

/**
 * Replaces one wic-roll's occurrences for a tally and stages the corresponding changes in the shared totals.
 * @param state The shared tally store.
 * @param configuration The wic-roll contributing to the tally, for diagnostics.
 * @param tally The wic-roll's tally record retaining its previous occurrence counts.
 * @param counts The replacement counts. Omit to withdraw the tally contribution.
 */
export function updateTallyContribution(
	state: WicState, configuration: WicElementConfiguration, tally: RollTally, counts?: ReadonlyMap<number, number>,
): void {
	if (!tally.counts.size && !counts?.size) return;
	state.setTallies(draft => {
		for (const value of tally.counts.keys()) {
			if (!counts?.has(value)) applyTallyCount(draft, configuration, tally, value, 0);
		}
		if (counts) {
			for (const [value, count] of counts) applyTallyCount(draft, configuration, tally, value, count);
		}
	});
}

/**
 * Recounts each tally when skips, limits or tally sizes can change earlier considered positions.
 * @param state The shared tally totals.
 * @param roll The wic-roll with its current considered positions and applied sizes.
 */
export function applyRollTallies(state: WicState, roll: Roll): void {
	for (const tally of roll.tallies) {
		const counts = countTallyResults(roll.results, roll.consideredResultPositions, tally.size);
		updateTallyContribution(state, roll.configuration, tally, counts);
	}
}

/**
 * Withdraws just the occurrences owned by a wic-roll.
 * @param state The shared tally totals.
 * @param roll The wic-roll being reset or removed.
 */
export function withdrawRollTallies(state: WicState, roll: Roll): void {
	for (const tally of roll.tallies) updateTallyContribution(state, roll.configuration, tally);
}

/**
 * Clears shared tally counts after withdrawing each wic-roll's occurrences during a global reset.
 * @param state The shared tally totals.
 */
export function clearTallyTotals(state: WicState): void {
	state.setTallies(draft => {
		for (const key of Object.keys(draft)) delete draft[key];
	});
}
