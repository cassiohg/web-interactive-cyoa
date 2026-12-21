import { afterEach, beforeEach, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import { EMPTY_SCOPE } from '../src/configuration-scopes.ts';
import { recordRerollClick, recordRollClick, updateConsideredHistory } from '../src/roll-history.ts';
import type { RerollConfiguration, Roll, RollConfiguration } from '../src/rolls.ts';

let window: Window;
let document: Document;
let candidates: number[];
let randomValues: Mock<Window['crypto']['getRandomValues']>;

beforeEach(() => {
	window = new Window();
	document = window.document as unknown as Document;
	candidates = [0, 1, 2, 3, 4, 5, 0, 1, 2];
	randomValues = spyOn(window.crypto, 'getRandomValues').mockImplementation(words => {
		const candidate = candidates.shift();
		if (candidate === undefined) throw new Error('Unexpected random draw.');
		if (!(words instanceof Uint32Array) || words.length !== 2) throw new Error('Expected two unsigned 32-bit words.');
		words[0] = 0;
		words[1] = candidate;
		return words;
	});
});

afterEach(async () => {
	randomValues.mockRestore();
	await window.happyDOM.close();
});

/** Builds one history whose skips were recorded in the reverse of their generation order. */
function savedHistory() {
	const element = document.createElement('wic-roll');
	const configuration: RollConfiguration = {
		kind: 'roll', element, id: 'roll', attributes: new Map(), scope: EMPTY_SCOPE, receiver: true,
		settings: { counter: 'value', min: 1, max: 6, float: false, unique: false, different: false },
	};
	const reroll = (id: string): RerollConfiguration => ({
		kind: 'reroll', element: document.createElement('wic-reroll'), id, attributes: new Map(), scope: EMPTY_SCOPE,
		receiver: true, roll: element, lockedByExpression: false, resultError: false,
	});
	const a = reroll('a');
	const b = reroll('b');
	const roll: Roll = {
		configuration, results: [], skips: [], rerolls: new Map(), consideredResultPositions: [], consideredSkips: 0,
		resultContribution: { configuration, owner: element, attributeName: 'counter' }, tallies: [],
		rollClicks: 0, rerollClicks: 0, limit: null, rerollLimit: null, frozen: false, lockedByExpression: false,
	};
	roll.rerolls.set(a, { configuration: a, count: 0 });
	roll.rerolls.set(b, { configuration: b, count: 0 });

	for (let index = 0; index < 5; index++) recordRollClick(roll);
	// A skips 5, B skips 4, A skips 2, and B skips 1. Each has a replacement generated at the end.
	for (const [control, result] of [[a, 5], [b, 4], [a, 2], [b, 1]] as const) {
		control.result = result;
		expect(recordRerollClick(roll, control)).toBe(true);
		updateConsideredHistory(roll);
	}
	return { roll, a, b };
}

function considered(roll: Roll, a: RerollConfiguration, b: RerollConfiguration) {
	return {
		positions: [...roll.consideredResultPositions],
		counts: [roll.rerolls.get(a)!.count, roll.rerolls.get(b)!.count],
		skips: roll.consideredSkips,
	};
}

test('applies both limits in either order using recorded skips in generation order', () => {
	const { roll, a, b } = savedHistory();
	const results = [1, 2, 3, 4, 5, 6, 1, 2, 3];
	const skips = [b, a, undefined, b, a, undefined, undefined, undefined, undefined];
	const cases = [
		{ limit: null, rerollLimit: null, positions: [2, 5, 6, 7, 8], counts: [2, 2] },
		{ limit: 3, rerollLimit: 1, positions: [1, 2, 3], counts: [0, 1] },
		{ limit: 3, rerollLimit: 2, positions: [2, 3, 4], counts: [1, 1] },
		{ limit: 3, rerollLimit: 3, positions: [2, 4, 5], counts: [1, 2] },
		{ limit: 3, rerollLimit: null, positions: [2, 5, 6], counts: [2, 2] },
		{ limit: 1, rerollLimit: null, positions: [2], counts: [1, 1] },
		{ limit: 2, rerollLimit: null, positions: [2, 5], counts: [2, 2] },
		{ limit: 2, rerollLimit: 0, positions: [0, 1], counts: [0, 0] },
		{ limit: null, rerollLimit: 0, positions: [0, 1, 2, 3, 4, 5, 6, 7, 8], counts: [0, 0] },
		{ limit: null, rerollLimit: -2, positions: [0, 1, 2, 3, 4, 5, 6, 7, 8], counts: [0, 0] },
		{ limit: 0, rerollLimit: null, positions: [], counts: [0, 0] },
		{ limit: -3, rerollLimit: 2, positions: [], counts: [0, 0] },
		{ limit: 7, rerollLimit: 3, positions: [2, 4, 5, 6, 7, 8], counts: [1, 2] },
	];

	for (const { limit, rerollLimit, positions, counts } of cases) {
		const expected = { positions, counts, skips: counts[0]! + counts[1]! };
		// Nine results already satisfy all tested limits, so neither order needs to generate a number.
		for (const order of ['limit first', 'reroll-limit first']) {
			roll.limit = 2;
			roll.rerollLimit = 0;
			updateConsideredHistory(roll);
			if (order === 'limit first') roll.limit = limit;
			else roll.rerollLimit = rerollLimit;
			updateConsideredHistory(roll);
			if (order === 'limit first') roll.rerollLimit = rerollLimit;
			else roll.limit = limit;
			updateConsideredHistory(roll);
			expect(considered(roll, a, b)).toEqual(expected);
			expect(roll.results).toEqual(results);
			expect(roll.skips.map(skip => skip?.configuration)).toEqual(skips);
			expect([roll.rollClicks, roll.rerollClicks]).toEqual([5, 4]);
		}
	}
	expect(randomValues).toHaveBeenCalledTimes(9);
});

test('appends an ordinary result after the skip cap falls and after it rises', () => {
	const { roll, a, b } = savedHistory();
	candidates.push(3, 4);
	roll.limit = 12;
	roll.rerollLimit = 1;
	updateConsideredHistory(roll);
	expect(considered(roll, a, b)).toEqual({ positions: [1, 2, 3, 4, 5, 6, 7, 8], counts: [0, 1], skips: 1 });

	// Both clicks are accepted because the wic-roll has fewer considered results than its applied limit.
	recordRollClick(roll);
	expect(roll.results).toEqual([1, 2, 3, 4, 5, 6, 1, 2, 3, 4]);
	expect(considered(roll, a, b)).toEqual({ positions: [1, 2, 3, 4, 5, 6, 7, 8, 9], counts: [0, 1], skips: 1 });
	expect([roll.rollClicks, roll.rerollClicks]).toEqual([6, 4]);

	roll.rerollLimit = 2;
	updateConsideredHistory(roll);
	expect(considered(roll, a, b)).toEqual({ positions: [2, 3, 4, 5, 6, 7, 8, 9], counts: [1, 1], skips: 2 });
	recordRollClick(roll);
	expect(roll.results).toEqual([1, 2, 3, 4, 5, 6, 1, 2, 3, 4, 5]);
	expect(considered(roll, a, b)).toEqual({ positions: [2, 3, 4, 5, 6, 7, 8, 9, 10], counts: [1, 1], skips: 2 });
	expect([roll.rollClicks, roll.rerollClicks]).toEqual([7, 4]);
	expect(roll.skips.slice(9)).toEqual([undefined, undefined]);
	expect(randomValues).toHaveBeenCalledTimes(11);
});

for (const changedLimit of ['limit', 'reroll-limit'] as const) {
	test(`automatically fills the history when ${changedLimit} rises`, () => {
		const { roll, a, b } = savedHistory();
		candidates.push(3);
		roll.limit = 2;
		roll.rerollLimit = 5;
		updateConsideredHistory(roll);
		expect(considered(roll, a, b)).toEqual({ positions: [2, 5], counts: [2, 2], skips: 4 });

		// The replacement is already saved, so this re-roll increases the click total without generating a result.
		a.result = 6;
		expect(recordRerollClick(roll, a)).toBe(true);
		updateConsideredHistory(roll);
		expect(roll.results).toEqual([1, 2, 3, 4, 5, 6, 1, 2, 3]);
		expect(considered(roll, a, b)).toEqual({ positions: [2, 6], counts: [3, 2], skips: 5 });
		expect([roll.rollClicks, roll.rerollClicks]).toEqual([5, 5]);
		expect(randomValues).toHaveBeenCalledTimes(9);

		if (changedLimit === 'reroll-limit') {
			// Raising the result limit while the skip cap is lower keeps the saved history long enough.
			roll.rerollLimit = 4;
			updateConsideredHistory(roll);
			roll.limit = 5;
			updateConsideredHistory(roll);
			expect(considered(roll, a, b)).toEqual({ positions: [2, 5, 6, 7, 8], counts: [2, 2], skips: 4 });
			expect(randomValues).toHaveBeenCalledTimes(9);
			roll.rerollLimit = 5;
		} else roll.limit = 5;
		updateConsideredHistory(roll);
		expect(roll.results).toEqual([1, 2, 3, 4, 5, 6, 1, 2, 3, 4]);
		expect(roll.skips.map(skip => skip?.configuration)).toEqual([
			b, a, undefined, b, a, a, undefined, undefined, undefined, undefined,
		]);
		expect(considered(roll, a, b)).toEqual({ positions: [2, 6, 7, 8, 9], counts: [3, 2], skips: 5 });
		expect([roll.rollClicks, roll.rerollClicks]).toEqual([5, 5]);
		expect(randomValues).toHaveBeenCalledTimes(10);
	});
}
