import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { createEffect, createRoot, flush } from '@solidjs/signals';
import { Window } from 'happy-dom';
import { EMPTY_SCOPE } from '../src/configuration-scopes.ts';
import { evaluateExpression } from '../src/expression-evaluation.ts';
import { parseConfigurationExpression } from '../src/expression-parsing.ts';
import type { RollConfiguration } from '../src/rolls.ts';
import { clearTallyTotals, countTallyResults, createTallyStore, updateTallyContribution } from '../src/tallies.ts';
import { getWicState, initializeWicState, updateCounterContribution } from '../src/wic-state.ts';

describe('tally storage and contributions', () => {
	let window: Window;
	let document: Document;

	beforeEach(() => {
		window = new Window();
		document = window.document as unknown as Document;
		initializeWicState(new Map(), false);
	});

	afterEach(async () => {
		await window.happyDOM.close();
	});

	function configuration(): RollConfiguration {
		return {
			kind: 'roll', settings: null, element: document.createElement('wic-roll'), id: null, scope: EMPTY_SCOPE,
			attributes: new Map([['tallies', { kind: 'tallies', originalValue: 'hits', resolvedValue: 'hits' }]]),
			receiver: true,
		};
	}

	function tally(label: string) {
		return { label, size: null, counts: new Map<number, number>() };
	}

	test('starts a new store at zero for missing and prototype-name labels', () => {
		const { readTallyCount } = createTallyStore();
		for (const label of ['hits', '__proto__', 'constructor', 'toString']) {
			expect(readTallyCount(label, 1)).toBe(0);
			expect(readTallyCount(label, -1)).toBe(0);
		}
	});

	test('counts the last considered positions, including repeated numbers, for each size', () => {
		const results = [2, 2, 3, 4, 2];
		// Position 2 is saved but not considered; its value must never contribute.
		const positions = [0, 1, 3, 4];
		expect(countTallyResults(results, positions, null)).toEqual(new Map([[2, 3], [4, 1]]));
		expect(countTallyResults(results, positions, 3)).toEqual(new Map([[2, 2], [4, 1]]));
		expect(countTallyResults(results, positions, 2)).toEqual(new Map([[4, 1], [2, 1]]));
		expect(countTallyResults(results, positions, 1)).toEqual(new Map([[2, 1]]));
		expect(countTallyResults(results, positions, 0)).toEqual(new Map());
		expect(countTallyResults(results, [], null)).toEqual(new Map());
	});

	test('composes changes to shared labels before a flush and safely separates prototype names', () => {
		const state = getWicState();
		const first = configuration();
		const second = configuration();
		const hitsA = tally('hits');
		const hitsB = tally('hits');
		const proto = tally('__proto__');
		const constructor = tally('constructor');
		const prefix = tally('hit');
		const longer = tally('hit1');

		updateTallyContribution(state, first, hitsA, new Map([[1, 2], [2, 1]]));
		updateTallyContribution(state, second, hitsB, new Map([[1, 1]]));
		updateTallyContribution(state, first, hitsA, new Map([[1, 1], [3, 1]]));
		updateTallyContribution(state, first, proto, new Map([[1, 4]]));
		updateTallyContribution(state, second, constructor, new Map([[1, 5]]));
		updateTallyContribution(state, first, prefix, new Map([[12, 6]]));
		updateTallyContribution(state, second, longer, new Map([[2, 7]]));
		flush();

		expect(state.readTallyCount('hits', 1)).toBe(2);
		expect(state.readTallyCount('hits', 2)).toBe(0);
		expect(state.readTallyCount('hits', 3)).toBe(1);
		expect(state.readTallyCount('__proto__', 1)).toBe(4);
		expect(state.readTallyCount('constructor', 1)).toBe(5);
		expect(state.readTallyCount('hit', 12)).toBe(6);
		expect(state.readTallyCount('hit1', 2)).toBe(7);
		expect(state.readCounterTotal('hits')).toBe(0);

		updateTallyContribution(state, first, hitsA, new Map());
		updateTallyContribution(state, first, hitsA, new Map());
		flush();
		expect(state.readTallyCount('hits', 1)).toBe(1);
		expect(state.readTallyCount('hits', 3)).toBe(0);
		expect(state.readTallyCount('__proto__', 1)).toBe(4);
		clearTallyTotals(state);
		flush();
		for (const label of ['hits', '__proto__', 'constructor']) {
			expect(state.readTallyCount(label, 1)).toBe(0);
		}
	});

	test('starts a new WIC lifetime without the preceding lifetime\'s tally counts', () => {
		const first = getWicState();
		updateTallyContribution(first, configuration(), tally('hits'), new Map([[3, 2]]));
		flush();
		expect(first.readTallyCount('hits', 3)).toBe(2);

		initializeWicState(new Map(), false);
		const second = getWicState();
		expect(second.readTallyCount('hits', 3)).toBe(0);
		expect(first.readTallyCount('hits', 3)).toBe(2);
	});

	test('tracks each missing or present label and number independently', () => {
		const state = getWicState();
		const source = configuration();
		const hits = tally('hits');
		const other = tally('other');
		const observations: number[] = [];
		const dispose = createRoot(dispose => {
			createEffect(() => state.readTallyCount('hits', 3), value => { observations.push(value); });
			return dispose;
		});
		try {
			flush();
			updateTallyContribution(state, source, hits, new Map([[4, 1]]));
			updateTallyContribution(state, source, other, new Map([[3, 5]]));
			flush();
			expect(observations).toEqual([0]);

			updateTallyContribution(state, source, hits, new Map([[3, 1], [4, 1]]));
			flush();
			expect(observations).toEqual([0, 1]);

			updateTallyContribution(state, source, hits, new Map([[3, 1], [4, 2]]));
			flush();
			expect(observations).toEqual([0, 1]);

			updateTallyContribution(state, source, hits, new Map([[3, 2], [4, 2]]));
			flush();
			expect(observations).toEqual([0, 1, 2]);

			// Removing the final occurrence releases the key. A reader of that missing number must still react later.
			updateTallyContribution(state, source, hits);
			updateTallyContribution(state, source, other);
			flush();
			expect(observations).toEqual([0, 1, 2, 0]);
			state.setTallies(draft => { expect(Object.keys(draft)).toEqual([]); });
			updateTallyContribution(state, source, hits, new Map([[3, 1]]));
			flush();
			expect(observations).toEqual([0, 1, 2, 0, 1]);
		} finally {
			dispose();
		}
	});

	test('an expression tracks its current numeric key and stops tracking the previous key', () => {
		const state = getWicState();
		const source = configuration();
		const hits = tally('hits');
		const parsed = parseConfigurationExpression('hits[target]');
		if ('reason' in parsed) throw new Error(parsed.reason);
		const observations: (number | string | boolean | undefined)[] = [];
		const dispose = createRoot(dispose => {
			createEffect(() => evaluateExpression(parsed.expression, state.expressionContext, {
				source: source.element, attributeName: 'expression', attributeValue: 'hits[target]',
			}), value => { observations.push(value); });
			return dispose;
		});
		try {
			flush();
			updateTallyContribution(state, source, hits, new Map([[3, 2], [4, 1]]));
			flush();
			expect(observations).toEqual([0]);

			updateCounterContribution(state, source, 'target', 3);
			flush();
			expect(observations).toEqual([0, 2]);

			updateTallyContribution(state, source, hits, new Map([[3, 2], [4, 2]]));
			flush();
			expect(observations).toEqual([0, 2]);

			updateCounterContribution(state, source, 'target', 4);
			flush();
			expect(observations).toEqual([0, 2, 2]);

			updateTallyContribution(state, source, hits, new Map([[3, 3], [4, 2]]));
			flush();
			expect(observations).toEqual([0, 2, 2]);

			updateTallyContribution(state, source, hits, new Map([[3, 3], [4, 3]]));
			flush();
			expect(observations).toEqual([0, 2, 2, 3]);
		} finally {
			dispose();
		}
	});
});
