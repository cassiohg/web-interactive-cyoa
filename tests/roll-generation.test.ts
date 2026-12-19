import { describe, expect, test } from 'bun:test';
import {
	clearUniqueRollPool, createUniqueRollPool, drawRollResult, type RollGenerationSettings,
} from '../src/roll-generation.ts';

const CANDIDATE_COUNT = 2 ** 53;
const WORD_RANGE = 2 ** 32;

/** Supplies exact 53-bit candidates while setting the unused high bits of the first word. */
function candidates(values: readonly number[]) {
	let reads = 0;
	const crypto = {
		getRandomValues(words: Uint32Array) {
			const value = values[reads++];
			if (value === undefined) throw new Error('The test ran out of random candidates.');
			if (!(words instanceof Uint32Array) || words.length !== 2) throw new Error('Expected two random words.');
			words[0] = 0xffe00000 + Math.floor(value / WORD_RANGE);
			words[1] = value % WORD_RANGE;
			return words;
		},
	} as unknown as Crypto;
	return { crypto, get reads() { return reads; } };
}

function settings(overrides: Partial<RollGenerationSettings> = {}): RollGenerationSettings {
	return { min: 1, max: 6, float: false, different: false, ...overrides };
}

describe('roll result generation', () => {
	test('rejects candidates at and above the cutoff and selects both integer endpoints', () => {
		const random = candidates([CANDIDATE_COUNT - 2, CANDIDATE_COUNT - 1, 0, 5]);
		const range = settings({ min: -2, max: 3 });
		expect(drawRollResult(random.crypto, range)).toBe(-2);
		expect(drawRollResult(random.crypto, range)).toBe(3);
		expect(random.reads).toBe(4);
	});

	test('handles the maximum permitted integer interval and its rejection cutoff', () => {
		const bound = Math.floor(Number.MAX_SAFE_INTEGER / 2);
		const random = candidates([Number.MAX_SAFE_INTEGER, 0, Number.MAX_SAFE_INTEGER - 1]);
		const range = settings({ min: -bound, max: bound });
		expect(drawRollResult(random.crypto, range)).toBe(-bound);
		expect(drawRollResult(random.crypto, range)).toBe(bound);
		expect(random.reads).toBe(3);
	});

	test('maps each eligible rank around a previous integer and uses the eligible count for rejection', () => {
		const random = candidates([0, 1, 2, 3, CANDIDATE_COUNT - 2, CANDIDATE_COUNT - 1, 2]);
		const range = settings({ min: 10, max: 14, different: true });
		expect(Array.from({ length: 4 }, () => drawRollResult(random.crypto, range, 12))).toEqual([10, 11, 13, 14]);
		const smallerRange = settings({ min: 1, max: 4, different: true });
		expect(drawRollResult(random.crypto, smallerRange, 2)).toBe(4);
		expect(random.reads).toBe(7);
	});

	test('alternates a two-value interval with different, drawing even when one choice is eligible', () => {
		const random = candidates([0, 0, 0, 0, 0, 0]);
		const range = settings({ min: 3, max: 4, different: true });
		let previous: number | undefined;
		const results = Array.from({ length: 6 }, () => previous = drawRollResult(random.crypto, range, previous));
		expect(results).toEqual([3, 4, 3, 4, 3, 4]);
		expect(random.reads).toBe(6);
	});

	test('draws each unique value once per pool and rejects using the remaining choice count', () => {
		const random = candidates([0, CANDIDATE_COUNT - 2, CANDIDATE_COUNT - 1, 2, 5, 0, 0]);
		const pool = createUniqueRollPool();
		const range = settings({ min: 0, max: 3 });
		const firstPool = Array.from({ length: 4 }, () => drawRollResult(random.crypto, range, undefined, pool));
		expect(firstPool).toEqual([0, 2, 1, 3]);
		expect(new Set(firstPool)).toEqual(new Set([0, 1, 2, 3]));
		expect(pool.remaining).toBe(0);
		expect(drawRollResult(random.crypto, range, undefined, pool)).toBe(0);
		expect(pool.remaining).toBe(3);
		expect(random.reads).toBe(7);
	});

	test('excludes the previous number at replenishment without removing it from the fresh pool', () => {
		const random = candidates([CANDIDATE_COUNT - 2, CANDIDATE_COUNT - 1, 2, 0, 0, 0]);
		const pool = createUniqueRollPool();
		const range = settings({ min: 1, max: 4, different: true });
		const results: number[] = [];
		let previous: number | undefined = 2;
		for (let index = 0; index < 4; index++) {
			previous = drawRollResult(random.crypto, range, previous, pool);
			results.push(previous);
		}
		expect(results[0]).not.toBe(2);
		expect(results).toContain(2);
		expect(new Set(results)).toEqual(new Set([1, 2, 3, 4]));
		expect(pool.remaining).toBe(0);
		expect(random.reads).toBe(6);
	});

	test('combines unique and different across multiple two-value pools', () => {
		const random = candidates([0, 0, 0, 0, 0, 0]);
		const pool = createUniqueRollPool();
		const range = settings({ min: 1, max: 2, different: true });
		let previous: number | undefined;
		const results = Array.from({ length: 6 }, () => previous = drawRollResult(random.crypto, range, previous, pool));
		expect(results).toEqual([1, 2, 1, 2, 1, 2]);
		expect(pool.remaining).toBe(0);
		expect(random.reads).toBe(6);
	});

	test('keeps pools independent and clearing a partial pool starts it fresh', () => {
		const random = candidates([0, 0, 0, 0, 0]);
		const first = createUniqueRollPool();
		const second = createUniqueRollPool();
		const range = settings({ min: 1, max: 3 });
		const firstDraw = drawRollResult(random.crypto, range, undefined, first);
		const secondDraw = drawRollResult(random.crypto, range, undefined, first);
		expect(drawRollResult(random.crypto, range, undefined, second)).toBe(firstDraw);
		clearUniqueRollPool(first);
		expect(first.remaining).toBe(0);
		expect(first.positions.size).toBe(0);
		expect(drawRollResult(random.crypto, range, undefined, first)).toBe(firstDraw);
		expect(drawRollResult(random.crypto, range, undefined, second)).toBe(secondDraw);
		expect(first.remaining).toBe(2);
		expect(second.remaining).toBe(1);
		expect(random.reads).toBe(5);
	});

	test('samples a maximum-width unique pool without allocating the interval', () => {
		const bound = Math.floor(Number.MAX_SAFE_INTEGER / 2);
		const random = candidates([Number.MAX_SAFE_INTEGER - 1, 0, 1]);
		const pool = createUniqueRollPool();
		const range = settings({ min: -bound, max: bound });
		expect(drawRollResult(random.crypto, range, undefined, pool)).toBe(bound);
		expect(drawRollResult(random.crypto, range, undefined, pool)).toBe(-bound);
		expect(drawRollResult(random.crypto, range, undefined, pool)).toBe(-bound + 1);
		expect(pool.remaining).toBe(Number.MAX_SAFE_INTEGER - 3);
		expect(pool.positions.size).toBeLessThanOrEqual(3);
		expect(random.reads).toBe(3);
	});

	test('scales floating-point candidates and ignores a supplied unique pool', () => {
		const random = candidates([0, 0, 2 ** 52]);
		const pool = createUniqueRollPool();
		const range = settings({ min: -1, max: 1, float: true });
		expect(drawRollResult(random.crypto, range, undefined, pool)).toBe(-1);
		expect(drawRollResult(random.crypto, range, -1, pool)).toBe(-1);
		expect(drawRollResult(random.crypto, range, -1, pool)).toBe(0);
		expect(pool.remaining).toBe(0);
		expect(pool.positions.size).toBe(0);
		expect(random.reads).toBe(3);
	});

	test('rejects repeated floating-point results, including equality caused by rounding', () => {
		const random = candidates([0, 2 ** 50, 2 ** 52, Number.MAX_SAFE_INTEGER]);
		const range = settings({ min: 1, max: 1 + Number.EPSILON, float: true, different: true });
		expect(drawRollResult(random.crypto, range, 1)).toBe(1 + Number.EPSILON);
		expect(random.reads).toBe(4);
	});
});
