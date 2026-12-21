import { diagnostics } from './diagnostics';
import { clearUniqueRollPool, drawRollResult } from './roll-generation';
import type { RerollConfiguration, Roll } from './rolls';

/** Only wic-roll elements with valid settings can accept clicks or need additional results. */
function generateResult(roll: Roll): void {
	const { configuration, results, skips, pool } = roll;
	const crypto = configuration.element.ownerDocument.defaultView!.crypto;
	const result = drawRollResult(crypto, configuration.settings!, results.at(-1), pool);
	results.push(result);
	skips.push(undefined);
	diagnostics.providedStateChange(configuration, 'generation', result);
}

/**
 * Records an accepted ordinary click, including participation by a linked wic-roll.
 * @param roll The eligible wic-roll whose limits and considered positions have settled.
 */
export function recordRollClick(roll: Roll): void {
	// One new result covers the maximum increase of one in the required history length.
	generateResult(roll);
	roll.rollClicks++;

	// An unlocked wic-roll has room for another result, so the previous scan reached the end of its history.
	// Appending an unskipped result keeps every earlier considered position and skip count unchanged.
	roll.consideredResultPositions.push(roll.results.length - 1);
}

/**
 * Records a skip at the first matching considered result, or the last considered result for an empty target.
 * @param roll The wic-roll paired with the eligible wic-reroll.
 * @param configuration The wic-reroll with its current validated result, if any.
 * @returns Whether the click found a target and changed the history.
 */
export function recordRerollClick(roll: Roll, configuration: RerollConfiguration): boolean {
	const { consideredResultPositions, results } = roll;
	const position = configuration.result === undefined ? consideredResultPositions.at(-1) :
		consideredResultPositions.find(position => results[position] === configuration.result);
	if (position === undefined) return false;

	// An unlocked wic-reroll has considered fewer skips than its cap, so the target has no recorded skip to overwrite.
	roll.skips[position] = roll.rerolls.get(configuration)!;
	roll.rerollClicks++;
	return true;
}

/**
 * Fills the required history and determines the considered results and skips after a skip or a limit change.
 * @param roll The wic-roll with both applied limits and cumulative click totals up to date.
 */
export function updateConsideredHistory(roll: Roll): void {
	const { results, skips, consideredResultPositions, rerolls } = roll;
	const limit = Math.max(0, roll.limit ?? Infinity);
	const rerollLimit = Math.max(0, roll.rerollLimit ?? Infinity);

	// Both capped click totals determine the minimum length independently of which skips the scan will reach.
	const requiredResults = Math.min(limit, roll.rollClicks) + Math.min(rerollLimit, roll.rerollClicks);
	while (results.length < requiredResults) generateResult(roll);

	// Scan in generation order because an earlier skip can take precedence over a later one as the limits change.
	consideredResultPositions.length = 0;
	roll.consideredSkips = 0;
	for (const reroll of rerolls.values()) reroll.count = 0;
	for (let position = 0; position < results.length && consideredResultPositions.length < limit; position++) {
		const reroll = skips[position];
		if (reroll && roll.consideredSkips < rerollLimit) {
			roll.consideredSkips++;
			reroll.count++;
		} else {
			consideredResultPositions.push(position);
		}
	}
}

/**
 * Clears the saved numbers, skips, counts and generation pool together.
 * @param roll The wic-roll being reset or removed.
 */
export function clearRollHistory(roll: Roll): void {
	roll.results.length = 0;
	roll.skips.length = 0;
	roll.consideredResultPositions.length = 0;
	roll.consideredSkips = 0;
	roll.rollClicks = 0;
	roll.rerollClicks = 0;
	if (roll.pool) clearUniqueRollPool(roll.pool);
	for (const reroll of roll.rerolls.values()) reroll.count = 0;
}
