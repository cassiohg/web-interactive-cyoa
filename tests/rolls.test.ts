import { afterEach, beforeEach, expect, spyOn, test, type Mock } from 'bun:test';
import { flush } from '@solidjs/signals';
import { Window } from 'happy-dom';
import { initializeClicks } from '../src/clicks.ts';
import { diagnostics, setStateChangeLogging } from '../src/diagnostics.ts';
import { initializeElements } from '../src/elements-initialization.ts';
import type { Roll } from '../src/rolls.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import { getWicState, initializeWicState } from '../src/wic-state.ts';

const candidateCount = 2 ** 53;
const wordSize = 2 ** 32;
const largestContribution = Number.MAX_SAFE_INTEGER / 2;

let window: Window;
let document: Document;
let errors: Mock<typeof diagnostics.error>;
let randomValues: Mock<Window['crypto']['getRandomValues']>;
let candidates: number[];

beforeEach(() => {
	window = new Window();
	document = window.document as unknown as Document;
	errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	candidates = [];
	randomValues = spyOn(window.crypto, 'getRandomValues').mockImplementation(array => {
		const candidate = candidates.shift();
		if (candidate === undefined) throw new Error('Unexpected random draw.');
		if (!(array instanceof Uint32Array) || array.length !== 2) throw new Error('Expected two unsigned 32-bit words.');
		// Set the unused high bits so the sampler must mask them out.
		array[0] = 0xffe0_0000 + Math.floor(candidate / wordSize);
		array[1] = candidate % wordSize;
		return array;
	});
});

afterEach(async () => {
	setStateChangeLogging(false);
	const { preparedElements, sources } = getWicState();
	for (const element of document.querySelectorAll('*')) {
		const configuration = preparedElements.get(element);
		if (typeof configuration === 'object') configuration.disposeReactivity?.();
	}
	// The roll registry also includes controls in prepared picker sources outside the document.
	for (const source of sources.values()) {
		const configuration = preparedElements.get(source.element);
		if (typeof configuration === 'object') configuration.disposeReactivity?.();
	}
	flush();
	errors.mockRestore();
	randomValues.mockRestore();
	await window.happyDOM.close();
});

function start(markup: string): void {
	document.body.innerHTML = markup;
	initializeWicState(discoverTemplates(document, false), false);
	initializeElements(document);
	initializeClicks(document);
}

function element(id: string): HTMLElement {
	return document.getElementById(id)!;
}

function click(id: string): void {
	element(id).click();
	flush();
}

function history(roll: Roll) {
	return {
		limits: [roll.limit, roll.rerollLimit], clicks: [roll.rollClicks, roll.rerollClicks], results: [...roll.results],
		skips: roll.skips.map(reroll => reroll?.configuration.id ?? '-'),
		considered: roll.consideredResultPositions.map(position => roll.results[position]),
		counts: Object.fromEntries([...roll.rerolls.values()].map(reroll => [reroll.configuration.id!, reroll.count])),
	};
}

test('rejects both top candidates for a six-sided roll and includes both endpoints', () => {
	candidates.push(candidateCount - 1, candidateCount - 2, 0, 5);
	start(`
		<wic-roll id="roll" counter="gold" min="1" max="6"></wic-roll>
		<wic-show id="display" expression="gold"></wic-show>
	`);
	expect(element('display').textContent).toBe('0');
	expect(randomValues).not.toHaveBeenCalled();
	click('roll');
	expect(element('display').textContent).toBe('1');
	expect(randomValues).toHaveBeenCalledTimes(3);
	click('roll');
	expect(element('display').textContent).toBe('6');
	expect(randomValues).toHaveBeenCalledTimes(4);
	const roll = getWicState().rolls.get(element('roll'))!;
	expect(roll.results).toEqual([1, 6]);
	expect(roll.skips).toEqual([undefined, undefined]);
	expect(roll.rollClicks).toBe(2);
	expect(errors).not.toHaveBeenCalled();
});

test('rejects the top candidate and maps both endpoints of the widest allowed integer interval', () => {
	const bound = Math.floor(largestContribution);
	candidates.push(candidateCount - 1, 0, candidateCount - 2);
	start(`
		<wic-roll id="roll" counter="gold" min="-${bound}" max="${bound}"></wic-roll>
		<wic-show id="display" expression="gold"></wic-show>
	`);
	click('roll');
	expect(element('display').textContent).toBe(String(-bound));
	click('roll');
	expect(element('display').textContent).toBe(String(bound));
	expect(randomValues).toHaveBeenCalledTimes(3);
	expect(errors).not.toHaveBeenCalled();
});

test('scales floating-point draws with a fractional bound or a bare float attribute', () => {
	candidates.push(candidateCount / 4, candidateCount / 4);
	start(`
		<wic-roll id="fractional" counter="gold" min="-1.5" max="2"></wic-roll>
		<wic-roll id="override" counter="gold" min="1" max="4" float></wic-roll>
		<wic-show id="display" expression="gold"></wic-show>
	`);
	click('fractional');
	expect(element('display').textContent).toBe('-0.625');
	click('override');
	expect(element('display').textContent).toBe('1.125');
	expect(randomValues).toHaveBeenCalledTimes(2);
	expect(errors).not.toHaveBeenCalled();
});

test('converts a present blank numeric setting to zero and draws from the interval', () => {
	candidates.push(0);
	start(`
		<wic-roll id="zero" counter="gold" min=" " max="1" limit="1"></wic-roll>
		<wic-show id="display" expression="gold"></wic-show>
	`);
	click('zero');
	expect(element('display').textContent).toBe('0');
	expect(element('zero').matches('.locked:not(.error)')).toBe(true);
	expect(getWicState().rolls.get(element('zero'))?.results).toEqual([0]);
	expect(randomValues).toHaveBeenCalledTimes(1);
	expect(errors).not.toHaveBeenCalled();
});

test.each([
	['a missing counter', 'min="1" max="6"'],
	['a quoted counter', 'counter="\'gold\'" min="1" max="6"'],
	['multiple counter labels', 'counter="gold silver" min="1" max="6"'],
	['a missing bound', 'counter="gold" max="6"'],
	['a nonnumeric bound', 'counter="gold" min="1 + 1" max="6"'],
	['a nonfinite bound', 'counter="gold" min="1" max="Infinity"'],
	['an inverted interval', 'counter="gold" min="6" max="1"'],
	['equal integer bounds', 'counter="gold" min="3" max="3"'],
	['equal floating-point bounds', 'counter="gold" min="1.5" max="1.5" float'],
])('applies .error and ignores clicks for %s', (_description, settings) => {
	start(`
		<template id="my-choice" selectable><placeholder for="body"></placeholder></template>
		<my-choice id="parent">
			<replacement for="body"><wic-roll id="roll" ${settings}><span id="target">Roll</span></wic-roll></replacement>
		</my-choice>
		<wic-show id="display" expression="gold"></wic-show>
	`);
	expect(element('roll').classList.contains('error')).toBe(true);
	expect(errors).toHaveBeenCalledWith(expect.objectContaining({ source: element('roll') }));
	click('target');
	expect(element('parent').classList.contains('selected')).toBe(false);
	expect(element('display').textContent).toBe('0');
	expect(randomValues).not.toHaveBeenCalled();
});

test('reports the authored out-of-range value and allowed magnitude', () => {
	const authored = ' 4.503599627370496e15 ';
	start(`<wic-roll id="roll" counter="gold" min="1" max="${authored}"></wic-roll>`);
	expect(element('roll').classList.contains('error')).toBe(true);
	expect(errors).toHaveBeenCalledWith(expect.objectContaining({
		source: element('roll'), attributeName: 'max', attributeValue: authored,
		reason: expect.stringContaining(String(largestContribution)),
	}));
	click('roll');
	expect(randomValues).not.toHaveBeenCalled();
});

test('selects saved results as the cap changes and counts repeated results as separate clicks', () => {
	candidates.push(1, 4, 3, 3, 3);
	start(`
		<template id="my-choice"></template>
		<my-choice id="minus-one" selectable contributions="adjustment += -1"></my-choice>
		<my-choice id="minus-two" selectable contributions="adjustment += -2"></my-choice>
		<my-choice id="plus-five" selectable contributions="adjustment += 5"></my-choice>
		<wic-roll id="roll" counter="gold" min="1" max="6" limit="3 + adjustment"></wic-roll>
		<wic-show id="display" expression="gold + ':' + locked('roll')"></wic-show>
	`);
	const display = element('display');
	for (let index = 0; index < 3; index++) click('roll');
	expect(display.textContent).toBe('4:true');
	click('roll');
	click('minus-one');
	expect(display.textContent).toBe('5:true');
	click('minus-two');
	expect(display.textContent).toBe('0:true');
	click('roll');
	click('plus-five');
	expect(display.textContent).toBe('4:false');
	expect(randomValues).toHaveBeenCalledTimes(3);
	click('roll');
	expect(display.textContent).toBe('4:false');
	click('roll');
	expect(display.textContent).toBe('4:true');
	expect(element('roll').classList.contains('locked')).toBe(true);
	expect(randomValues).toHaveBeenCalledTimes(5);
	expect(errors).not.toHaveBeenCalled();
});

test('saves uncapped results before the first valid limit and retains the previous cap on invalid evaluations', () => {
	candidates.push(1, 4, 3);
	start(`
		<wic-increment id="advance" contributions="stage += 1"></wic-increment>
		<wic-roll id="roll" counter="gold" min="1" max="6"
			limit="stage == 0 ? '2' : stage == 1 ? 2 : stage == 2 ? 2.5 : 4"></wic-roll>
		<wic-show id="display" expression="gold + ':' + locked('roll')"></wic-show>
	`);
	const display = element('display');
	const limitDiagnostic = expect.objectContaining({ source: element('roll'), attributeName: 'limit' });
	expect(errors).toHaveBeenCalledWith(limitDiagnostic);
	for (let index = 0; index < 3; index++) click('roll');
	expect(display.textContent).toBe('4:false');
	click('advance');
	expect(display.textContent).toBe('5:true');
	errors.mockClear();
	click('advance');
	expect(display.textContent).toBe('5:true');
	expect(errors).toHaveBeenCalledWith(limitDiagnostic);
	click('roll');
	click('advance');
	expect(display.textContent).toBe('4:false');
	expect(element('roll').classList.contains('error')).toBe(false);
	expect(randomValues).toHaveBeenCalledTimes(3);
});

test('holds cap, contribution, and lock while frozen and applies the current limit before the next click', () => {
	using rounding = spyOn(Math, 'round');
	candidates.push(1, 4, 3);
	start(`
		<template id="my-choice" selectable></template>
		<my-choice id="hold"></my-choice>
		<my-choice id="lower"></my-choice>
		<wic-roll id="roll" counter="gold" min="1" max="6" freeze="selected('hold')"
			limit="round(selected('lower') ? 98.25 : 100.25) - 97"></wic-roll>
		<wic-show id="display" expression="gold + ':' + frozen('roll') + ':' + locked('roll')"></wic-show>
	`);
	const display = element('display');
	click('roll');
	click('roll');
	click('hold');
	click('lower');
	click('roll');
	expect(display.textContent).toBe('5:true:false');
	expect(element('roll').matches('.frozen:not(.locked)')).toBe(true);
	expect(rounding).not.toHaveBeenCalledWith(98.25);
	// Leave thawing pending for the roll's delegated click handler to settle.
	element('hold').click();
	click('roll');
	expect(display.textContent).toBe('2:false:true');
	expect(element('roll').matches('.locked:not(.frozen)')).toBe(true);
	expect(rounding).toHaveBeenCalledWith(98.25);
	expect(randomValues).toHaveBeenCalledTimes(2);
	click('lower');
	click('roll');
	expect(display.textContent).toBe('4:false:true');
	expect(errors).not.toHaveBeenCalled();
});

test('shares a state-dependent limit while frozen receivers keep and later update their own applied state', () => {
	using rounding = spyOn(Math, 'round');
	const limit = "round(selected('lower') ? 98.25 : 100.25) - 97";
	candidates.push(1, 4, 2, 3);
	start(`
		<template id="my-choice" selectable></template>
		<my-choice id="hold-roll"></my-choice>
		<my-choice id="hold-increment"></my-choice>
		<my-choice id="lower"></my-choice>
		<wic-roll id="roll" counter="gold" min="1" max="6" limit="${limit}" freeze="selected('hold-roll')"></wic-roll>
		<wic-roll id="live-roll" counter="silver" min="1" max="6" limit="${limit}"></wic-roll>
		<wic-clipboard id="rules" expression-limit="${limit}"></wic-clipboard>
		<wic-increment id="plus" contributions="items += 1" max="{rules:expression-limit}"
			freeze="selected('hold-increment')"></wic-increment>
		<wic-decrement id="minus" for="plus"></wic-decrement>
		<wic-show id="display" expression="gold + ':' + silver + ':' + items"></wic-show>
	`);
	const state = getWicState();
	const roll = state.rolls.get(element('roll'))!;
	const liveRoll = state.rolls.get(element('live-roll'))!;
	const display = element('display');
	expect(rounding.mock.calls.filter(([value]) => value === 100.25)).toHaveLength(1);
	for (const id of ['roll', 'live-roll', 'plus']) {
		click(id);
		click(id);
	}
	expect(display.textContent).toBe('5:4:2');
	click('hold-roll');
	click('hold-increment');
	click('lower');
	for (const id of ['roll', 'plus', 'minus']) {
		expect(element(id).matches('.frozen:not(.locked)')).toBe(true);
		click(id);
	}
	expect([roll.limit, liveRoll.limit]).toEqual([3, 1]);
	expect(element('live-roll').matches('.locked:not(.frozen)')).toBe(true);
	expect(display.textContent).toBe('5:3:2');
	expect(rounding.mock.calls.filter(([value]) => value === 98.25)).toHaveLength(1);

	// Keep each thaw pending so the next action must settle the shared cap before acting.
	element('hold-roll').click();
	click('roll');
	expect(roll.limit).toBe(1);
	expect(element('roll').matches('.locked:not(.frozen)')).toBe(true);
	expect(display.textContent).toBe('2:3:2');
	expect(element('plus').matches('.frozen:not(.locked)')).toBe(true);
	element('hold-increment').click();
	click('minus');
	expect(element('minus').matches('.locked:not(.frozen)')).toBe(true);
	expect(display.textContent).toBe('2:3:0');
	expect(rounding.mock.calls.filter(([value]) => value === 98.25)).toHaveLength(1);
	expect(randomValues).toHaveBeenCalledTimes(4);
	expect(errors).not.toHaveBeenCalled();
});

test('resets a frozen roll to its initial state and discards the results behind its cap', () => {
	candidates.push(1, 4, 3);
	start(`
		<template id="my-choice" selectable></template>
		<my-choice id="hold"></my-choice>
		<wic-roll id="roll" counter="gold" min="1" max="6" limit="2" freeze="selected('hold')"></wic-roll>
		<wic-show id="display" expression="gold + ':' + locked('roll')"></wic-show>
		<wic-reset id="reset"></wic-reset>
	`);
	const display = element('display');
	click('roll');
	click('roll');
	click('hold');
	expect(display.textContent).toBe('5:true');
	expect(element('roll').matches('.frozen.locked')).toBe(true);
	click('reset');
	expect(display.textContent).toBe('0:false');
	expect(element('roll').matches('.frozen, .locked')).toBe(false);
	click('roll');
	expect(display.textContent).toBe('4:false');
	expect(randomValues).toHaveBeenCalledTimes(3);
	expect(errors).not.toHaveBeenCalled();
});

test.each(['connected', 'detached'])('withdraws the roll contribution when WIC removes a %s clone', attachment => {
	candidates.push(1, 4, 3);
	start(`
		<template id="roll-card">
			<wic-roll id="roll" counter="gold" min="1" max="6" limit="2"></wic-roll>
		</template>
		<div id="slot"></div>
		<wic-cloner id="create" template="roll-card" location="#slot"></wic-cloner>
		<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
		<wic-show id="display" expression="gold"></wic-show>
	`);
	click('create');
	click('roll');
	click('roll');
	const oldRoll = element('roll');
	if (attachment === 'detached') element('slot').firstElementChild!.remove();
	expect(element('display').textContent).toBe('5');
	click('remove');
	expect(element('display').textContent).toBe('0');
	const state = getWicState();
	expect(state.preparedElements.has(oldRoll)).toBe(false);
	expect(state.rolls.has(oldRoll)).toBe(false);
	click('create');
	click('roll');
	expect(element('display').textContent).toBe('4');
	expect(element('roll').classList.contains('locked')).toBe(false);
	expect(randomValues).toHaveBeenCalledTimes(3);
	expect(errors).not.toHaveBeenCalled();
});

test('cleans up a roll owned by a removed independent picker', () => {
	candidates.push(0);
	start(`
		<template id="menu-source">
			<wic-roll id="roll" counter="gold" min="2" max="3" limit="1"></wic-roll>
		</template>
		<template id="picker-card">
			<wic-picker id="picker" template="menu-source" independent></wic-picker>
		</template>
		<div id="slot"></div>
		<wic-cloner id="create" template="picker-card" location="#slot"></wic-cloner>
		<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
		<wic-show id="display" expression="gold"></wic-show>
	`);
	click('create');
	const state = getWicState();
	const expansion = state.pickers.entries.get(element('picker'))!.configuration.expansion!;
	const roll = expansion.fragment.querySelector('#roll')!;
	// Mount the prepared original so the document can receive its click.
	document.body.append(roll);
	click('roll');
	expect(element('display').textContent).toBe('2');
	click('remove');
	expect(element('display').textContent).toBe('0');
	expect(roll.isConnected).toBe(false);
	expect(state.rolls.has(roll)).toBe(false);
	expect(errors).not.toHaveBeenCalled();
});

test('copies limit and freeze expressions through a roll to a preceding receiver', () => {
	candidates.push(0);
	start(`
		<template id="my-choice" selectable></template>
		<my-choice id="hold"></my-choice>
		<wic-show id="display" expression="{roll:limit} + ':' + {roll:freeze}"></wic-show>
		<wic-roll id="roll" counter="gold" min="1" max="2"
			limit="{rules:expression-limit}" freeze="{rules:expression-freeze}"></wic-roll>
		<wic-clipboard id="rules" expression-limit="1" expression-freeze="selected('hold')"></wic-clipboard>
	`);
	expect(element('display').textContent).toBe('1:false');
	click('roll');
	expect(element('roll').classList.contains('locked')).toBe(true);
	click('hold');
	expect(element('display').textContent).toBe('1:true');
	expect(element('roll').classList.contains('frozen')).toBe(true);
	expect(errors).not.toHaveBeenCalled();
});

test('logs applied limit and contribution changes and every generation with the roll source', () => {
	using logs = spyOn(console, 'log').mockImplementation(() => {});
	setStateChangeLogging(true);
	candidates.push(0, 0);
	start(`
		<template id="my-choice" selectable></template>
		<my-choice id="block"></my-choice>
		<wic-roll id="roll" counter="gold" min="2" max="3" limit="selected('block') ? 0 : 3"
			reroll-limit="selected('block') ? 0 : 1"></wic-roll>
	`);
	const roll = element('roll');
	roll.id = 'edited';
	roll.click();
	roll.click();
	click('block');
	click('block');
	const messages = logs.mock.calls
		.filter(([message, change]) => message === '[WIC] State change:' && change.source === roll)
		.map(([, change]) => change);
	expect(messages.filter(change => change.state === 'limit')).toEqual([
		{ source: roll, state: 'limit', value: 3 },
		{ source: roll, state: 'limit', value: 0 },
		{ source: roll, state: 'limit', value: 3 },
	]);
	expect(messages.filter(change => change.state === 'reroll-limit')).toEqual([
		{ source: roll, state: 'reroll-limit', value: 1 },
		{ source: roll, state: 'reroll-limit', value: 0 },
		{ source: roll, state: 'reroll-limit', value: 1 },
	]);
	expect(messages.filter(change => change.state === 'generation')).toEqual([
		{ source: roll, state: 'generation', value: 2 },
		{ source: roll, state: 'generation', value: 2 },
	]);
	expect(messages.filter(change => change.state === 'contribution')).toEqual([
		{ source: roll, state: 'contribution', value: 2, label: 'gold' },
		{ source: roll, state: 'contribution', value: undefined, label: 'gold' },
		{ source: roll, state: 'contribution', value: 2, label: 'gold' },
	]);
	expect(errors).not.toHaveBeenCalled();
});

test('preserves the saved results and skips while both limits change and fills the cumulative click shortfall', () => {
	using logs = spyOn(console, 'log').mockImplementation(() => {});
	setStateChangeLogging(true);
	candidates.push(1, 3, 2, 0, 5);
	start(`
		<template id="my-choice" selectable></template>
		<my-choice id="lower-limit" contributions="rollAdjustment += -1"></my-choice>
		<my-choice id="lower-reroll-limit" contributions="rerollAdjustment += -1"></my-choice>
		<my-choice id="shift-limits" contributions="rollAdjustment += 1; rerollAdjustment += -1"></my-choice>
		<my-choice id="hold"></my-choice>
		<wic-reroll id="a" for="roll"></wic-reroll>
		<wic-roll id="roll" counter="gold" min="1" max="6" limit="3 + rollAdjustment"
			reroll-limit="2 + rerollAdjustment" freeze="selected('hold')"></wic-roll>
		<wic-reroll id="b" for="roll"></wic-reroll>
		<wic-show id="display" expression="gold"></wic-show>
	`);
	const roll = getWicState().rolls.get(element('roll'))!;
	const rows = [
		{ actions: ['roll', 'roll', 'roll'], limits: [3, 2], clicks: [3, 0], results: [2, 4, 3],
			skips: ['-', '-', '-'], considered: [2, 4, 3], counts: { a: 0, b: 0 } },
		{ actions: ['a'], limits: [3, 2], clicks: [3, 1], results: [2, 4, 3, 1],
			skips: ['-', '-', 'a', '-'], considered: [2, 4, 1], counts: { a: 1, b: 0 } },
		{ actions: ['lower-limit'], limits: [2, 2], clicks: [3, 1], results: [2, 4, 3, 1],
			skips: ['-', '-', 'a', '-'], considered: [2, 4], counts: { a: 0, b: 0 } },
		{ actions: ['b'], limits: [2, 2], clicks: [3, 2], results: [2, 4, 3, 1],
			skips: ['-', 'b', 'a', '-'], considered: [2, 1], counts: { a: 1, b: 1 } },
		// Applying either of these pairs one limit at a time could incorrectly require a fifth generation.
		{ actions: ['shift-limits'], limits: [3, 1], clicks: [3, 2], results: [2, 4, 3, 1],
			skips: ['-', 'b', 'a', '-'], considered: [2, 3, 1], counts: { a: 0, b: 1 } },
		{ actions: ['shift-limits'], limits: [2, 2], clicks: [3, 2], results: [2, 4, 3, 1],
			skips: ['-', 'b', 'a', '-'], considered: [2, 1], counts: { a: 1, b: 1 } },
		{ actions: ['lower-reroll-limit'], limits: [2, 1], clicks: [3, 2], results: [2, 4, 3, 1],
			skips: ['-', 'b', 'a', '-'], considered: [2, 3], counts: { a: 0, b: 1 } },
		{ actions: ['lower-limit'], limits: [3, 1], clicks: [3, 2], results: [2, 4, 3, 1],
			skips: ['-', 'b', 'a', '-'], considered: [2, 3, 1], counts: { a: 0, b: 1 } },
	];
	for (const { actions, ...expected } of rows) {
		for (const id of actions) click(id);
		expect(history(roll)).toEqual(expected);
		expect(roll.consideredSkips).toBe(expected.counts.a + expected.counts.b);
		expect(element('display').textContent).toBe(String(expected.considered.at(-1)));
		expect(randomValues).toHaveBeenCalledTimes(expected.results.length);
	}

	// Freeze holds the last pair. Restoring the second limit must generate the fifth number on thaw without a click.
	click('hold');
	click('lower-reroll-limit');
	for (const id of ['roll', 'a', 'b']) {
		expect(element(id).matches('.frozen.locked')).toBe(true);
		click(id);
	}
	expect([roll.limit, roll.rerollLimit]).toEqual([3, 1]);
	expect(randomValues).toHaveBeenCalledTimes(4);

	element('hold').click();
	click('roll');
	expect(history(roll)).toEqual({
		limits: [3, 2], clicks: [3, 2], results: [2, 4, 3, 1, 6], skips: ['-', 'b', 'a', '-', '-'],
		considered: [2, 1, 6], counts: { a: 1, b: 1 },
	});
	expect(element('display').textContent).toBe('6');
	for (const id of ['roll', 'a', 'b']) expect(element(id).matches('.locked:not(.frozen)')).toBe(true);
	expect(randomValues).toHaveBeenCalledTimes(5);
	expect(logs.mock.calls.map(([, change]) => change).filter(change => change?.state === 'generation')).toEqual(
		[2, 4, 3, 1, 6].map(value => ({ source: element('roll'), state: 'generation', value })),
	);
	expect(errors).not.toHaveBeenCalled();
});

test('ordinary rolls generate even when previously saved results already exceed the required length', () => {
	candidates.push(1, 3, 2, 5);
	start(`
		<template id="my-choice" selectable></template>
		<my-choice id="disable"></my-choice>
		<wic-roll id="roll" counter="gold" min="1" max="6" reroll-limit="selected('disable') ? 0 : 1"></wic-roll>
		<wic-reroll id="reroll" for="roll"></wic-reroll>
		<wic-show id="display" expression="gold"></wic-show>
	`);
	for (const id of ['roll', 'roll', 'reroll', 'disable', 'roll']) click(id);
	const roll = getWicState().rolls.get(element('roll'))!;
	expect(history(roll)).toEqual({
		limits: [null, 0], clicks: [3, 1], results: [2, 4, 3, 6], skips: ['-', 'reroll', '-', '-'],
		considered: [2, 4, 3, 6], counts: { reroll: 0 },
	});
	expect(element('display').textContent).toBe('6');
	expect(randomValues).toHaveBeenCalledTimes(4);
	expect(errors).not.toHaveBeenCalled();
});

test('retains each invalid applied limit independently and treats nonpositive caps as zero', () => {
	candidates.push(1, 3, 2);
	start(`
		<wic-increment id="advance" contributions="stage += 1"></wic-increment>
		<wic-roll id="roll" counter="gold" min="1" max="6"
			limit="stage == 1 ? '2' : stage == 2 ? -1 : 2"
			reroll-limit="stage == 0 ? '1' : stage == 1 ? 0 : stage == 2 ? 1.5 : 1"></wic-roll>
		<wic-reroll id="reroll" for="roll"></wic-reroll>
		<wic-show id="display" expression="gold"></wic-show>
	`);
	const roll = getWicState().rolls.get(element('roll'))!;
	const diagnostic = (attributeName: string) => expect.objectContaining({ source: element('roll'), attributeName });
	expect([roll.limit, roll.rerollLimit]).toEqual([2, null]);
	expect(errors).toHaveBeenCalledWith(diagnostic('reroll-limit'));
	for (const id of ['roll', 'roll', 'reroll']) click(id);
	expect(element('display').textContent).toBe('3');
	click('advance');
	expect([roll.limit, roll.rerollLimit]).toEqual([2, 0]);
	expect(element('display').textContent).toBe('4');
	expect(errors).toHaveBeenCalledWith(diagnostic('limit'));

	errors.mockClear();
	click('advance');
	expect([roll.limit, roll.rerollLimit]).toEqual([-1, 0]);
	expect(roll.consideredResultPositions).toEqual([]);
	expect(roll.consideredSkips).toBe(0);
	expect(element('display').textContent).toBe('0');
	for (const id of ['roll', 'reroll']) {
		expect(element(id).matches('.locked:not(.error)')).toBe(true);
		click(id);
	}
	expect(errors).toHaveBeenCalledWith(diagnostic('reroll-limit'));
	click('advance');
	expect(element('display').textContent).toBe('3');
	expect(roll.results).toEqual([2, 4, 3]);
	expect([roll.rollClicks, roll.rerollClicks]).toEqual([2, 1]);
	expect(randomValues).toHaveBeenCalledTimes(3);
});

test('validates reroll results reactively and targets the first occurrence only on an accepted click', () => {
	candidates.push(1, 4, 1, 5, 0);
	start(`
		<template id="my-choice" selectable></template>
		<my-choice id="string"></my-choice>
		<my-choice id="fraction"></my-choice>
		<my-choice id="failed"></my-choice>
		<my-choice id="unmatched"></my-choice>
		<wic-roll id="roll" counter="gold" min="1" max="6" limit="3" reroll-limit="2"></wic-roll>
		<wic-reroll id="first" for="roll" result="selected('string') ? '2' : selected('fraction') ? 1.5 :
			selected('failed') ? selected('missing') : selected('unmatched') ? 9 : 2"></wic-reroll>
		<wic-reroll id="last" for="roll" result=" "></wic-reroll>
		<wic-show id="display" expression="gold"></wic-show>
	`);
	const roll = getWicState().rolls.get(element('roll'))!;
	for (const id of ['first', 'last']) expect(element(id).classList.contains('locked')).toBe(true);
	for (let index = 0; index < 3; index++) click('roll');
	for (const id of ['string', 'fraction', 'failed']) {
		click(id);
		expect(element('first').matches('.error:not(.locked)')).toBe(true);
		expect(errors).toHaveBeenCalledWith(expect.objectContaining({ source: element('first'), attributeName: 'result' }));
		click('first');
		click(id);
		expect(element('first').matches('.error, .locked')).toBe(false);
	}
	click('unmatched');
	click('first');
	expect(element('first').matches('.error, .locked')).toBe(false);
	click('unmatched');
	expect(roll.skips).toEqual([undefined, undefined, undefined]);
	expect(randomValues).toHaveBeenCalledTimes(3);
	click('first');
	expect(history(roll).considered).toEqual([5, 2, 6]);
	expect(history(roll).skips).toEqual(['first', '-', '-', '-']);
	click('last');
	expect(history(roll).considered).toEqual([5, 2, 1]);
	expect(history(roll).skips).toEqual(['first', '-', '-', 'last', '-']);
	expect(element('display').textContent).toBe('1');
	for (const id of ['first', 'last']) {
		expect(element(id).matches('.locked:not(.error)')).toBe(true);
		click(id);
	}
	expect(randomValues).toHaveBeenCalledTimes(5);
});

test('holds each lock while frozen but validates the reroll result and settles new locks before a thawed click', () => {
	candidates.push(1, 3, 2);
	start(`
		<template id="my-choice" selectable></template>
		<my-choice id="hold"></my-choice>
		<my-choice id="roll-lock"></my-choice>
		<my-choice id="reroll-lock"></my-choice>
		<my-choice id="bad-result"></my-choice>
		<wic-roll id="roll" counter="gold" min="1" max="6" freeze="selected('hold')"
			lock="selected('roll-lock')"></wic-roll>
		<wic-reroll id="reroll" for="roll" lock="selected('reroll-lock')"
			result="selected('bad-result') ? '2' : 2"></wic-reroll>
		<wic-show id="display" expression="gold + ':' + locked('roll') + ':' + locked('reroll')"></wic-show>
	`);
	click('roll');
	click('hold');
	for (const id of ['roll-lock', 'reroll-lock', 'bad-result']) click(id);
	expect(element('display').textContent).toBe('2:false:false');
	expect(element('roll').matches('.frozen:not(.locked)')).toBe(true);
	expect(element('reroll').matches('.frozen.error:not(.locked)')).toBe(true);
	click('bad-result');
	expect(element('reroll').matches('.frozen:not(.error):not(.locked)')).toBe(true);

	element('hold').click();
	click('reroll');
	click('roll');
	expect(element('display').textContent).toBe('2:true:true');
	expect(randomValues).toHaveBeenCalledTimes(1);
	click('reroll-lock');
	click('reroll');
	expect(element('display').textContent).toBe('4:true:false');
	click('roll-lock');
	click('roll');
	expect(element('display').textContent).toBe('3:false:false');
	expect(randomValues).toHaveBeenCalledTimes(3);
});

test('allows a reroll without a result expression to skip a fractional result', () => {
	candidates.push(candidateCount / 4, candidateCount * 3 / 4);
	start(`
		<wic-roll id="roll" counter="gold" min="0.5" max="1.5" limit="1"></wic-roll>
		<wic-reroll id="reroll" for="roll"></wic-reroll>
		<wic-show id="display" expression="gold"></wic-show>
	`);
	click('roll');
	expect(element('display').textContent).toBe('0.75');
	click('reroll');
	expect(element('display').textContent).toBe('1.25');
	expect(getWicState().rolls.get(element('roll'))?.results).toEqual([0.75, 1.25]);
	expect(errors).not.toHaveBeenCalled();
});

test('keeps the skips and counts of a removed reroll until the roll resets', () => {
	candidates.push(1, 3, 2, 5);
	start(`
		<template id="my-choice" selectable></template>
		<template id="reroll-card"><wic-reroll id="reroll" for="roll"></wic-reroll></template>
		<my-choice id="disable"></my-choice>
		<wic-roll id="roll" counter="gold" min="1" max="6" limit="2"
			reroll-limit="selected('disable') ? 0 : 1"></wic-roll>
		<wic-cloner id="create" template="reroll-card" location="#slot"></wic-cloner>
		<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
		<div id="slot"></div>
		<wic-reset id="reset-reroll" selector="#reroll"></wic-reset>
		<wic-reset id="reset-roll" selector="#roll"></wic-reset>
		<wic-show id="display" expression="gold"></wic-show>
	`);
	for (const id of ['roll', 'roll', 'create', 'reroll']) click(id);
	const state = getWicState();
	const roll = state.rolls.get(element('roll'))!;
	const original = element('reroll');
	const beforeReset = history(roll);
	click('reset-reroll');
	expect(history(roll)).toEqual(beforeReset);
	expect(element('display').textContent).toBe('3');
	click('remove');
	expect(history(roll)).toEqual(beforeReset);
	expect(state.preparedElements.has(original)).toBe(false);
	expect(state.sources.has('reroll')).toBe(false);
	const removed = roll.skips[1]!;
	expect(removed.configuration.element).toBe(original);

	click('disable');
	expect(removed.count).toBe(0);
	expect(element('display').textContent).toBe('4');
	click('disable');
	expect(removed.count).toBe(1);
	expect(element('display').textContent).toBe('3');
	expect(randomValues).toHaveBeenCalledTimes(3);

	click('create');
	const replacement = element('reroll');
	expect(replacement).not.toBe(original);
	expect(replacement.matches('.locked:not(.error)')).toBe(true);
	click('reset-roll');
	expect(roll.rerolls.size).toBe(1);
	expect(history(roll)).toEqual({
		limits: [2, 1], clicks: [0, 0], results: [], skips: [], considered: [], counts: { reroll: 0 },
	});
	expect(element('display').textContent).toBe('0');
	click('roll');
	expect(replacement.matches('.error, .locked')).toBe(false);
	expect(element('display').textContent).toBe('6');
	expect(randomValues).toHaveBeenCalledTimes(4);
	expect(errors).not.toHaveBeenCalled();
});

test('unpairs surviving rerolls when WIC removes their roll and keeps the pairing error on later result evaluations', () => {
	candidates.push(1);
	start(`
		<template id="my-choice" selectable></template>
		<my-choice id="hold"></my-choice>
		<my-choice id="invalid"></my-choice>
		<template id="roll-card">
			<wic-roll id="roll" counter="gold" min="1" max="6" freeze="selected('hold')" limit="1"></wic-roll>
		</template>
		<template id="reroll-card">
			<wic-reroll id="reroll" for="roll" result="selected('invalid') ? '2' : 2" lock="true"></wic-reroll>
		</template>
		<div id="slot"></div>
		<wic-cloner id="create-roll" template="roll-card" location="#slot"></wic-cloner>
		<wic-cloner id="create-reroll" template="reroll-card" location="#slot"></wic-cloner>
		<wic-cloner-remover id="remove-roll" for="create-roll"></wic-cloner-remover>
		<wic-show id="display" expression="gold"></wic-show>
	`);
	for (const id of ['create-roll', 'create-reroll', 'roll', 'hold']) click(id);
	const roll = getWicState().rolls.get(element('roll'))!;
	const reroll = element('reroll');
	expect(reroll.matches('.frozen.locked:not(.error)')).toBe(true);
	click('remove-roll');
	expect(element('display').textContent).toBe('0');
	expect(roll.results).toEqual([]);
	expect(roll.rerolls.size).toBe(0);
	expect(reroll.matches('.error:not(.locked):not(.frozen)')).toBe(true);
	expect(errors).toHaveBeenCalledWith(expect.objectContaining({
		source: reroll, attributeName: 'for', reason: 'The paired wic-roll was removed.',
	}));
	click('create-roll');
	click('hold');
	click('invalid');
	click('invalid');
	expect(reroll.matches('.error:not(.locked):not(.frozen)')).toBe(true);
	click('reroll');
	expect(randomValues).toHaveBeenCalledTimes(1);
	expect(getWicState().rolls.get(element('roll'))?.rerolls.size).toBe(0);
});

test('pairs a reroll by saved ID with a prepared roll in a detached picker expansion', () => {
	candidates.push(1, 3);
	start(`
		<template id="source"><wic-roll id="roll" counter="gold" min="1" max="6"></wic-roll></template>
		<wic-reroll id="reroll" for="roll"></wic-reroll>
		<wic-picker id="picker" template="source"></wic-picker>
		<wic-show id="display" expression="gold"></wic-show>
	`);
	const state = getWicState();
	const original = state.sources.get('roll')!.element as HTMLElement;
	const roll = state.rolls.get(original)!;
	expect(original.isConnected).toBe(false);
	expect(element('reroll').matches('.locked:not(.error)')).toBe(true);
	expect(roll.rerolls.size).toBe(1);
	// A document click can reach the original roll after page code mounts the prepared element.
	document.body.append(original);
	click('roll');
	click('reroll');
	expect(history(roll).considered).toEqual([4]);
	expect(element('display').textContent).toBe('4');
	expect(errors).not.toHaveBeenCalled();
});
