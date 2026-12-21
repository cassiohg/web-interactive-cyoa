/** Fixed settings that determine the interval and the eligibility of consecutive generated numbers. */
export interface RollGenerationSettings {
	readonly min: number;
	readonly max: number;
	readonly float: boolean;
	readonly different: boolean;
}

/** A virtual array of the still-eligible integer offsets, storing only positions moved by previous draws. */
export interface UniqueRollPool {
	remaining: number;
	readonly positions: Map<number, number>;
}

const CANDIDATE_COUNT = 2 ** 53;

/** Creates a pool that will contain the full integer range implicitly when the next generation starts. */
export function createUniqueRollPool(): UniqueRollPool {
	return { remaining: 0, positions: new Map() };
}

/** Clears the pool at wic-roll reset or removal, starting the next generation from a fresh pool. */
export function clearUniqueRollPool(pool: UniqueRollPool): void {
	pool.remaining = 0;
	pool.positions.clear();
}

/** Combines 21 high bits and 32 low bits without coercing the result to a 32-bit integer. */
function readCandidate(crypto: Crypto, words: Uint32Array<ArrayBuffer>): number {
	crypto.getRandomValues(words);
	return (words[0]! & 0x1fffff) * 2 ** 32 + words[1]!;
}

/** Samples an integer position uniformly, discarding the incomplete group of outcomes at the top. */
function drawRank(crypto: Crypto, words: Uint32Array<ArrayBuffer>, choices: number): number {
	const cutoff = CANDIDATE_COUNT - CANDIDATE_COUNT % choices;
	let candidate: number;
	do {
		candidate = readCandidate(crypto, words);
	} while (candidate >= cutoff);
	return candidate % choices;
}

/** Removes the selected position by moving the last eligible offset into it and reducing the virtual array's length. */
function takePoolPosition(pool: UniqueRollPool, position: number): number {
	const { positions, remaining } = pool;
	const result = positions.get(position) ?? position;
	const last = remaining - 1;
	if (position !== last) {
		const replacement = positions.get(last) ?? last;
		if (replacement === position) positions.delete(position);
		else positions.set(position, replacement);
	}
	positions.delete(last);
	pool.remaining = last;
	return result;
}

/**
 * Generates one eligible random number and consumes it from the integer wic-roll's pool when present.
 * @param crypto The wic-roll's document crypto used to draw 53-bit candidates.
 * @param settings The validated generation bounds, effective mode and consecutive generation restriction.
 * @param previous The immediately preceding generated number, or undefined before the first generation.
 * @param pool The integer wic-roll's own pool when unique is active.
 * @returns A generated number within the bounds.
 */
export function drawRollResult(
	crypto: Crypto, { min, max, float, different }: RollGenerationSettings, previous?: number, pool?: UniqueRollPool,
): number {
	const words = new Uint32Array(2);
	const span = max - min;
	if (float) {
		// Floating-point scaling can round distinct candidates to the same number. Reject that number when required.
		let result: number;
		do {
			result = min + (readCandidate(crypto, words) / CANDIDATE_COUNT) * span;
		} while (different && result === previous);
		return result;
	}

	let available = span + 1;
	let excluded = different && previous !== undefined ? previous - min : undefined;
	if (pool) {
		// Replenish only on an actual generation. In an unfinished pool the preceding number was already consumed.
		if (pool.remaining === 0) {
			pool.remaining = available;
			pool.positions.clear();
		} else {
			excluded = undefined;
		}
		available = pool.remaining;
	}

	// Select among the eligible positions. Bypassing the excluded position in a fresh pool leaves its number available later.
	const choices = excluded === undefined ? available : available - 1;
	const rank = drawRank(crypto, words, choices);
	const position = excluded !== undefined && rank >= excluded ? rank + 1 : rank;
	return min + (pool ? takePoolPosition(pool, position) : position);
}
