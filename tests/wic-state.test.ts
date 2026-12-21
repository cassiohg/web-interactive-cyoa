import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { flush } from '@solidjs/signals';
import { Window } from 'happy-dom';
import type { WicElementConfiguration } from '../src/configuration-data.ts';
import { EMPTY_SCOPE } from '../src/configuration-scopes.ts';
import { diagnostics } from '../src/diagnostics.ts';
import type { RerollConfiguration, RollConfiguration } from '../src/rolls.ts';
import type { SavedTemplate } from '../src/template-discovery.ts';
import { TEMPLATE_NESTING_LIMIT } from '../src/template-nesting.ts';
import {
	getWicState, initializeWicState, updateCountedCounterContribution, updateCounterContribution, type RollCounterContribution,
} from '../src/wic-state.ts';

describe('WIC state', () => {
	let window: Window;
	let document: Document;
	let errorSpy: Mock<typeof diagnostics.error>;

	beforeEach(() => {
		window = new Window();
		document = window.document as unknown as Document;
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(() => {});
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		await window.happyDOM.close();
	});

	function configuration(contributions = 'gold += 1'): WicElementConfiguration {
		return {
			element: document.createElement('my-choice'), id: null, scope: EMPTY_SCOPE,
			attributes: new Map([['contributions', {
				kind: 'contributions', originalValue: contributions, resolvedValue: contributions,
			}]]),
			receiver: true,
		};
	}

	test('composes contribution changes before one flush without counting identical updates twice', () => {
		initializeWicState(new Map(), false);
		const state = getWicState();
		const first = configuration();
		const second = configuration();

		updateCounterContribution(state, first, 'gold', 2);
		updateCounterContribution(state, second, 'gold', 5);
		updateCounterContribution(state, first, 'gold', 4);
		updateCounterContribution(state, second, 'gold', 5);
		flush();

		expect(state.readCounterTotal('gold')).toBe(9);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('withdraws contributions and starts a new counter label at zero', () => {
		initializeWicState(new Map(), false);
		const state = getWicState();
		const first = configuration();
		const second = configuration();
		updateCounterContribution(state, first, 'gold', 3);
		updateCounterContribution(state, second, 'gold', 7);
		flush();

		updateCounterContribution(state, first, 'gold');
		updateCounterContribution(state, first, 'silver', -2);
		updateCounterContribution(state, second, 'silver', 6);
		flush();

		expect(state.readCounterTotal('gold')).toBe(7);
		expect(state.readCounterTotal('silver')).toBe(4);
		expect(state.readCounterTotal('missing')).toBe(0);

		updateCounterContribution(state, second, 'gold');
		updateCounterContribution(state, second, 'gold');
		flush();

		expect(state.readCounterTotal('gold')).toBe(0);
		expect(state.contributions.has('gold')).toBe(false);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('tracks the result, wic-roll list and retained wic-reroll list as independent amounts for the same counter', () => {
		initializeWicState(new Map(), false);
		const state = getWicState();
		const roll: RollConfiguration = {
			...configuration(), element: document.createElement('wic-roll'), kind: 'roll', settings: null,
		};
		const reroll: RerollConfiguration = {
			...configuration(), element: document.createElement('wic-reroll'), kind: 'reroll',
			roll: null, lockedByExpression: false, resultError: false,
		};
		const result: RollCounterContribution = { configuration: roll, owner: roll.element, attributeName: 'counter' };
		const list: RollCounterContribution = { configuration: roll, owner: roll.element, attributeName: 'contributions' };
		const skips: RollCounterContribution = { configuration: reroll, owner: roll.element, attributeName: 'contributions' };

		updateCounterContribution(state, result, 'gold', 3);
		updateCountedCounterContribution(state, list, 'gold', 2, 4);
		updateCountedCounterContribution(state, skips, 'gold', 1, -2);
		flush();
		expect(state.readCounterTotal('gold')).toBe(9);
		expect(state.contributions.get('gold')).toEqual(new Map([[result, 3], [list, 8], [skips, -2]]));

		updateCountedCounterContribution(state, skips, 'gold', 0, 0);
		updateCounterContribution(state, result, 'gold', 5);
		flush();
		expect(state.readCounterTotal('gold')).toBe(13);
		expect(state.contributions.get('gold')).toEqual(new Map([[result, 5], [list, 8]]));
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('recovers fractional contributions when larger amounts change or leave a shared counter', () => {
		initializeWicState(new Map(), false);
		const state = getWicState();
		const first = configuration();
		const second = configuration();
		const third = configuration();
		updateCounterContribution(state, first, 'gold', 4e15);
		updateCounterContribution(state, second, 'gold', 0.1);
		updateCounterContribution(state, third, 'gold', 1);
		flush();
		expect(state.readCounterTotal('gold')).toBe(4e15 + 1);

		// The rounded total alone cannot recover the contribution of 0.1.
		updateCounterContribution(state, first, 'gold', 2);
		flush();
		expect(state.readCounterTotal('gold')).toBe(3.1);
		updateCounterContribution(state, third, 'gold');
		updateCounterContribution(state, first, 'gold');
		flush();
		expect(state.readCounterTotal('gold')).toBe(0.1);
		updateCounterContribution(state, second, 'gold');
		flush();
		expect(state.readCounterTotal('gold')).toBe(0);
	});

	test('names the counter attribute when a result contribution overflows a total', () => {
		initializeWicState(new Map(), false);
		const state = getWicState();
		const roll: RollConfiguration = {
			...configuration(), element: document.createElement('wic-roll'), kind: 'roll', settings: null,
		};
		roll.attributes.set('counter', { kind: undefined, originalValue: 'gold', resolvedValue: 'gold' });
		const result: RollCounterContribution = { configuration: roll, owner: roll.element, attributeName: 'counter' };
		// Exercise aggregate overflow directly, as the individual authored contributions are validated before writing.
		updateCounterContribution(state, configuration(), 'gold', 1e308);
		updateCounterContribution(state, result, 'gold', 1e308);
		flush();
		expect(state.readCounterTotal('gold')).toBe(Infinity);
		expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
			source: roll.element, attributeName: 'counter', attributeValue: 'gold', details: { label: 'gold', total: Infinity },
		}));
	});

	test.each([1, -1])('keeps an overflowed counter after withdrawing a finite contribution (sign: %j)', sign => {
		initializeWicState(new Map(), false);
		const state = getWicState();
		const amount = sign * 1e308;
		const first = configuration(`gold += ${amount}`);
		const second = configuration(`gold += ${amount}`);
		updateCounterContribution(state, first, 'gold', amount);
		updateCounterContribution(state, second, 'gold', amount);
		flush();

		expect(state.readCounterTotal('gold')).toBe(sign * Infinity);
		expect(errorSpy).toHaveBeenCalledTimes(1);
		expect(errorSpy.mock.calls[0]?.[0]).toMatchObject({
			source: second.element, attributeName: 'contributions', attributeValue: `gold += ${amount}`,
			details: { label: 'gold', total: sign * Infinity },
		});

		updateCounterContribution(state, second, 'gold', amount);
		flush();
		expect(state.readCounterTotal('gold')).toBe(sign * Infinity);
		expect(errorSpy).toHaveBeenCalledTimes(1);

		updateCounterContribution(state, second, 'gold');
		flush();

		expect(state.readCounterTotal('gold')).toBe(sign * Infinity);
		expect(errorSpy).toHaveBeenCalledTimes(1);

		updateCounterContribution(state, first, 'gold');
		flush();

		expect(state.readCounterTotal('gold')).toBe(sign * Infinity);
		expect(state.contributions.has('gold')).toBe(false);
		expect(errorSpy).toHaveBeenCalledTimes(1);
	});

	test.each([false, true])('registers template sources with keepConfigurations=%j', keepConfigurations => {
		const declaration = document.createElement('template');
		declaration.id = 'My-Choice';
		document.body.append(declaration);
		const template: SavedTemplate = {
			id: declaration.id,
			element: declaration,
			attributes: new Map(),
			configurations: new Map([['hide', {
				kind: 'expression', originalValue: 'true', resolvedValue: 'true',
			}]]),
			cloneContent: () => declaration.content.cloneNode(true) as DocumentFragment,
		};
		const templates = new Map([['my-choice', template]]);

		initializeWicState(templates, keepConfigurations);

		const state = getWicState();
		expect(getWicState()).toBe(state);
		expect(state.templates).toBe(templates);
		expect(state.keepConfigurations).toBe(keepConfigurations);
		expect(state.templateNestingLimit).toBe(TEMPLATE_NESTING_LIMIT);
		expect([...state.sources.keys()]).toEqual(['My-Choice']);
		const source = state.sources.get('My-Choice')!;
		expect(source).toMatchObject({ id: 'My-Choice', receiver: false });
		expect(source.element).toBe(declaration);
		expect(source.attributes).toBe(template.configurations);
		expect(source.scope).toBe(EMPTY_SCOPE);
		expect(declaration.isConnected).toBe(keepConfigurations);
	});

	test('starts a new lifetime with an empty source registry and traversal bookkeeping', () => {
		initializeWicState(new Map(), false);
		const first = getWicState();
		const element = document.createElement('my-choice');
		first.sources.set('choice', {
			element, id: 'choice', attributes: new Map(), scope: EMPTY_SCOPE, receiver: true,
		});
		first.preparedElements.set(element, 'other');
		first.preparedScopeIds.set(element, 'choice');

		initializeWicState(new Map(), true, 3);

		const second = getWicState();
		expect(second).not.toBe(first);
		expect(second.templateNestingLimit).toBe(3);
		expect(second.sources.size).toBe(0);
		expect(second.preparedElements.has(element)).toBe(false);
		expect(second.preparedScopeIds.has(element)).toBe(false);
		expect(second.cloners).not.toBe(first.cloners);
		expect(second.clones).not.toBe(first.clones);
		expect(first.sources.get('choice')?.element).toBe(element);
	});
});
