import { afterEach, beforeEach, expect, spyOn, test, type Mock } from 'bun:test';
import { flush } from '@solidjs/signals';
import { Window } from 'happy-dom';
import { initializeClicks } from '../src/clicks.ts';
import { diagnostics, setStateChangeLogging } from '../src/diagnostics.ts';
import { initializeElements } from '../src/elements-initialization.ts';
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
	const { preparedElements } = getWicState();
	for (const element of document.querySelectorAll('*')) {
		const configuration = preparedElements.get(element);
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

test('rejects both top candidates for a six-sided roll and includes both endpoints', () => {
	candidates.push(candidateCount - 1, candidateCount - 2, 0, 5);
	start(`
		<wic-roll id="roll" counter="gold" min="1" max="6"></wic-roll>
		<wic-counter id="display" expression="gold"></wic-counter>
	`);
	expect(element('display').textContent).toBe('0');
	expect(randomValues).not.toHaveBeenCalled();
	click('roll');
	expect(element('display').textContent).toBe('1');
	expect(randomValues).toHaveBeenCalledTimes(3);
	click('roll');
	expect(element('display').textContent).toBe('6');
	expect(randomValues).toHaveBeenCalledTimes(4);
	expect(getWicState().rolls.get(element('roll'))?.results).toBeUndefined();
	expect(errors).not.toHaveBeenCalled();
});

test('rejects the top candidate and maps both endpoints of the widest allowed integer interval', () => {
	const bound = Math.floor(largestContribution);
	candidates.push(candidateCount - 1, 0, candidateCount - 2);
	start(`
		<wic-roll id="roll" counter="gold" min="-${bound}" max="${bound}"></wic-roll>
		<wic-counter id="display" expression="gold"></wic-counter>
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
		<wic-counter id="display" expression="gold"></wic-counter>
	`);
	click('fractional');
	expect(element('display').textContent).toBe('-0.625');
	click('override');
	expect(element('display').textContent).toBe('1.125');
	expect(randomValues).toHaveBeenCalledTimes(2);
	expect(errors).not.toHaveBeenCalled();
});

test('accepts equal bounds and a present blank numeric setting without drawing entropy', () => {
	start(`
		<wic-roll id="constant" counter="gold" min="${largestContribution}" max="${largestContribution}" float></wic-roll>
		<wic-roll id="zero" counter="gold" min=" " max="0" limit="1"></wic-roll>
		<wic-counter id="display" expression="gold"></wic-counter>
	`);
	click('constant');
	click('zero');
	expect(element('display').textContent).toBe(String(largestContribution));
	expect(element('zero').matches('.locked:not(.error)')).toBe(true);
	expect(randomValues).not.toHaveBeenCalled();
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
])('applies .error and ignores clicks for %s', (_description, settings) => {
	start(`
		<template id="my-choice" selectable><placeholder for="body"></placeholder></template>
		<my-choice id="parent">
			<replacement for="body"><wic-roll id="roll" ${settings}><span id="target">Roll</span></wic-roll></replacement>
		</my-choice>
		<wic-counter id="display" expression="gold"></wic-counter>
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
		<my-choice id="minus-one" contributions="adjustment += -1"></my-choice>
		<my-choice id="minus-two" contributions="adjustment += -2"></my-choice>
		<my-choice id="plus-five" contributions="adjustment += 5"></my-choice>
		<wic-roll id="roll" counter="gold" min="1" max="6" limit="3 + adjustment"></wic-roll>
		<wic-counter id="display" expression="gold + ':' + locked('roll')"></wic-counter>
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
		<wic-counter id="display" expression="gold + ':' + locked('roll')"></wic-counter>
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
		<wic-counter id="display" expression="gold + ':' + frozen('roll') + ':' + locked('roll')"></wic-counter>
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
		<wic-roll id="roll" counter="gold" min="1" max="6" limit="(${limit})" freeze="selected('hold-roll')"></wic-roll>
		<wic-roll id="live-roll" counter="silver" min="1" max="6" limit="(${limit})"></wic-roll>
		<wic-clipboard id="rules" expression-limit="${limit}"></wic-clipboard>
		<wic-increment id="plus" contributions="items += 1" limit="copy('rules', 'expression-limit')"
			freeze="selected('hold-increment')"></wic-increment>
		<wic-decrement id="minus" for="plus"></wic-decrement>
		<wic-counter id="display" expression="gold + ':' + silver + ':' + items"></wic-counter>
	`);
	const state = getWicState();
	const roll = state.rolls.get(element('roll'))!;
	const liveRoll = state.rolls.get(element('live-roll'))!;
	const increment = state.increments.get(element('plus'))!;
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
	expect([roll.limit, liveRoll.limit, increment.configuration.limit]).toEqual([3, 1, 3]);
	expect(element('live-roll').matches('.locked:not(.frozen)')).toBe(true);
	expect(display.textContent).toBe('5:3:2');
	expect(rounding.mock.calls.filter(([value]) => value === 98.25)).toHaveLength(1);

	// Keep each thaw pending so the next action must settle the shared cap before acting.
	element('hold-roll').click();
	click('roll');
	expect(roll.limit).toBe(1);
	expect(element('roll').matches('.locked:not(.frozen)')).toBe(true);
	expect(display.textContent).toBe('2:3:2');
	expect(increment.configuration.limit).toBe(3);
	element('hold-increment').click();
	click('minus');
	expect(increment.configuration.limit).toBe(1);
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
		<wic-counter id="display" expression="gold + ':' + locked('roll')"></wic-counter>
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
		<wic-counter id="display" expression="gold"></wic-counter>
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
	start(`
		<template id="menu-source">
			<wic-roll id="roll" counter="gold" min="2" max="2" limit="1"></wic-roll>
		</template>
		<template id="picker-card">
			<wic-picker id="picker" template="menu-source" independent></wic-picker>
		</template>
		<div id="slot"></div>
		<wic-cloner id="create" template="picker-card" location="#slot"></wic-cloner>
		<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
		<wic-counter id="display" expression="gold"></wic-counter>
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
	start(`
		<template id="my-choice" selectable></template>
		<my-choice id="hold"></my-choice>
		<wic-counter id="display" expression="copy('roll', 'limit') + ':' + copy('roll', 'freeze')"></wic-counter>
		<wic-roll id="roll" counter="gold" min="1" max="1"
			limit="copy('rules', 'expression-limit')" freeze="copy('rules', 'expression-freeze')"></wic-roll>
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

test('logs applied limit and contribution changes with the roll source and saved ID', () => {
	using logs = spyOn(console, 'log').mockImplementation(() => {});
	setStateChangeLogging(true);
	start(`
		<template id="my-choice" selectable></template>
		<my-choice id="block"></my-choice>
		<wic-roll id="roll" counter="gold" min="2" max="2" limit="selected('block') ? 0 : 3"></wic-roll>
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
		{ source: roll, id: 'roll', state: 'limit', value: 3 },
		{ source: roll, id: 'roll', state: 'limit', value: 0 },
		{ source: roll, id: 'roll', state: 'limit', value: 3 },
	]);
	expect(messages.filter(change => change.state === 'contribution')).toEqual([
		{ source: roll, id: 'roll', state: 'contribution', value: 2, label: 'gold' },
		{ source: roll, id: 'roll', state: 'contribution', value: undefined, label: 'gold' },
		{ source: roll, id: 'roll', state: 'contribution', value: 2, label: 'gold' },
	]);
	expect(errors).not.toHaveBeenCalled();
});
