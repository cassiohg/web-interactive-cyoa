import { afterEach, beforeEach, expect, spyOn, test, type Mock } from 'bun:test';
import { flush } from '@solidjs/signals';
import { Window } from 'happy-dom';
import { initializeClicks } from '../src/clicks.ts';
import { diagnostics, setStateChangeLogging } from '../src/diagnostics.ts';
import { initializeElements } from '../src/elements-initialization.ts';
import { settleReactivity } from '../src/reactivity.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import { getWicState, initializeWicState } from '../src/wic-state.ts';

let window: Window;
let document: Document;
let errors: Mock<typeof diagnostics.error>;

beforeEach(() => {
	window = new Window();
	document = window.document as unknown as Document;
	errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
});

afterEach(async () => {
	const { preparedElements } = getWicState();
	for (const element of document.querySelectorAll('*')) {
		const configuration = preparedElements.get(element);
		if (typeof configuration === 'object') configuration.disposeReactivity?.();
	}
	flush();
	errors.mockRestore();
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
	settleReactivity(getWicState());
}

function prepare(markup: string): void {
	const section = document.createElement('section');
	section.innerHTML = markup;
	document.body.append(section);
	initializeElements(section);
}

test('applies and recovers each increment contribution independently at the product bound', () => {
	start(`
		<wic-increment id="plus" contributions="gold += 3e15; items += 1"></wic-increment>
		<wic-decrement id="minus" for="plus"></wic-decrement>
		<wic-show id="display" expression="gold + ':' + items"></wic-show>
	`);
	click('plus');
	expect(element('display').textContent).toBe('3000000000000000:1');
	click('plus');
	expect(element('display').textContent).toBe('0:2');
	expect(errors).toHaveBeenCalledTimes(1);
	expect(errors).toHaveBeenCalledWith(expect.objectContaining({
		source: element('plus'), attributeName: 'contributions', attributeValue: 'gold += 3e15; items += 1',
		details: { label: 'gold', count: 2, value: 6e15 },
	}));
	click('minus');
	expect(element('display').textContent).toBe('3000000000000000:1');
});

test('reports a scaled overflow with the count and actual product', () => {
	start('<wic-increment id="plus" contributions="gold += -1e308"></wic-increment>');
	click('plus');
	click('plus');
	expect(errors.mock.calls.map(([error]) => error.details)).toEqual([
		{ label: 'gold', count: 1, value: -1e308 },
		{ label: 'gold', count: 2, value: -Infinity },
	]);
	expect(getWicState().readCounterTotal('gold')).toBe(0);
});

test('recovers a signed product on a live amount change while the increment remains frozen', () => {
	start(`
		<template id="my-choice" selectable></template>
		<my-choice id="price"></my-choice>
		<my-choice id="hold"></my-choice>
		<wic-increment id="plus" min="-2" freeze="selected('hold')"
			contributions="gold += selected('price') ? 3e15 : 2; items += 1"></wic-increment>
		<wic-decrement id="minus" for="plus"></wic-decrement>
	`);
	const state = getWicState();
	click('minus');
	click('minus');
	click('hold');
	expect(state.readCounterTotal('gold')).toBe(-4);
	click('price');
	expect(state.readCounterTotal('gold')).toBe(0);
	expect(state.readCounterTotal('items')).toBe(-2);
	expect(errors).toHaveBeenCalledWith(expect.objectContaining({
		source: element('plus'), attributeName: 'contributions', details: { label: 'gold', count: -2, value: -6e15 },
	}));
	click('price');
	expect(state.readCounterTotal('gold')).toBe(-4);
	expect(element('plus').classList.contains('frozen')).toBe(true);
});

test('logs applied increment bounds and state changes through reset', () => {
	using logs = spyOn(console, 'log').mockImplementation(() => {});
	setStateChangeLogging(true);
	try {
		start(`
			<template id="my-choice"></template>
			<my-choice id="hold" selectable></my-choice>
			<wic-increment id="plus" min="-1" max="1" freeze="selected('hold')" contributions="gold += 2"></wic-increment>
			<wic-reset id="reset"></wic-reset>
		`);
		const source = element('plus');
		const changes = () => logs.mock.calls.map(([, payload]) => payload).filter(payload => payload.source === source);
		const change = (state: string, value: unknown) => ({ source, state, value });
		click('plus');
		click('plus');
		click('hold');
		expect(changes()).toEqual(expect.arrayContaining([
			change('min', -1), change('max', 1), change('count', 1), change('locked', true), change('frozen', true),
			{ source, state: 'contribution', label: 'gold', value: 2 },
		]));
		expect(changes().filter(({ state }) => state === 'count')).toHaveLength(1);
		logs.mockClear();
		click('reset');
		expect(changes()).toEqual(expect.arrayContaining([
			change('min', 0), change('max', 4503599627370495), change('count', 0),
			change('locked', false), change('frozen', false),
		]));
		expect(changes().filter(({ state }) => state === 'contribution')).toEqual([
			{ source, state: 'contribution', label: 'gold', value: undefined },
		]);
	} finally {
		setStateChangeLogging(false);
	}
});

test('pairs a preceding decrement and gives each control its own lock', () => {
	start(`
		<template id="my-choice"></template>
		<my-choice id="hold" selectable></my-choice>
		<my-choice id="fault" selectable></my-choice>
		<wic-decrement id="minus" for="plus"></wic-decrement>
		<wic-decrement id="other-minus" for="plus"
			lock="selected('fault') ? selected('missing') : true"></wic-decrement>
		<wic-increment id="plus" max="2" lock="selected('hold')" contributions="items += 1"></wic-increment>
		<wic-show id="display" expression="items + ':' + locked('plus') + ':' + locked('minus')"></wic-show>
	`);
	const display = element('display');
	expect(display.textContent).toBe('0:false:true');
	expect(element('minus').classList.contains('locked')).toBe(true);
	click('minus');
	click('plus');
	click('plus');
	click('plus');
	expect(display.textContent).toBe('2:true:false');
	expect(element('other-minus').classList.contains('locked')).toBe(true);
	click('other-minus');
	expect(display.textContent).toBe('2:true:false');
	click('minus');
	expect(display.textContent).toBe('1:false:false');
	click('hold');
	click('plus');
	expect(display.textContent).toBe('1:true:false');
	element('fault').click();
	click('other-minus');
	expect(display.textContent).toBe('0:true:true');
	expect(element('other-minus').classList.contains('locked')).toBe(true);
	click('minus');
	expect(display.textContent).toBe('0:true:true');
	expect(errors.mock.calls).toEqual([[expect.objectContaining({
		source: element('other-minus'), attributeName: 'lock',
	})]]);
});

test('scales all remaining contributions with a live expression shared by a counter display', () => {
	using rounding = spyOn(Math, 'round');
	const price = 'round(bonus + 42.25)';
	start(`
		<template id="my-choice"></template>
		<my-choice id="bonus" selectable contributions="bonus += 2"></my-choice>
		<wic-increment id="plus" contributions="items += 1; gold += -3; cost += ${price}"></wic-increment>
		<wic-decrement id="minus" for="plus"></wic-decrement>
		<wic-show id="price" expression="${price}"></wic-show>
		<wic-show id="display" expression="items + ':' + gold + ':' + cost"></wic-show>
	`);
	const display = element('display');
	click('plus');
	click('plus');
	click('plus');
	click('minus');
	expect(display.textContent).toBe('2:-6:84');
	rounding.mockClear();
	click('bonus');
	expect(element('price').textContent).toBe('44');
	expect(display.textContent).toBe('2:-6:88');
	expect(rounding.mock.calls.filter(([value]) => value === 44.25)).toHaveLength(1);
	click('minus');
	expect(display.textContent).toBe('1:-3:44');
	click('minus');
	expect(display.textContent).toBe('0:0:0');
	expect(errors).not.toHaveBeenCalled();
});

test('allows a negative count, clamps to a negative maximum, and pins at zero', () => {
	start(`
		<template id="my-choice" selectable></template>
		<my-choice id="negative"></my-choice>
		<my-choice id="pin"></my-choice>
		<wic-increment id="plus" contributions="items += 1; gold += -3"
			min="selected('pin') ? 0 : selected('negative') ? -4 : -2"
			max="selected('pin') ? 0 : selected('negative') ? -3 : 2"></wic-increment>
		<wic-decrement id="minus" for="plus"></wic-decrement>
		<wic-show id="display"
			expression="items + ':' + gold + ':' + locked('plus') + ':' + locked('minus')"></wic-show>
	`);
	const display = element('display');
	expect(display.textContent).toBe('0:0:false:false');
	click('minus');
	expect(display.textContent).toBe('-1:3:false:false');
	click('minus');
	click('minus');
	expect(display.textContent).toBe('-2:6:false:true');

	click('negative');
	expect(display.textContent).toBe('-3:9:true:false');
	click('plus');
	expect(display.textContent).toBe('-3:9:true:false');
	click('minus');
	expect(display.textContent).toBe('-4:12:false:true');

	click('pin');
	click('plus');
	click('minus');
	expect(display.textContent).toBe('0:0:true:true');
	expect(element('plus').classList.contains('locked')).toBe(true);
	expect(element('minus').classList.contains('locked')).toBe(true);
	expect(errors).not.toHaveBeenCalled();
});

test('applies bounds together and recovers from invalid results using the last applied values', () => {
	start(`
		<wic-increment id="advance" contributions="stage += 1"></wic-increment>
		<wic-increment id="plus" contributions="items += 1"
			min="stage == 0 ? 6 : stage == 1 ? 1 : stage == 2 ? 4 : stage == 3 ? 7 : stage == 4 ? '4' : 5"
			max="stage == 0 ? 2 : stage == 1 ? 3 : stage == 2 ? 6 : stage == 5 ? 4503599627370496 : 5"></wic-increment>
		<wic-decrement id="minus" for="plus"></wic-decrement>
		<wic-show id="display" expression="items + ':' + locked('plus') + ':' + locked('minus')"></wic-show>
		<wic-reset id="reset"></wic-reset>
	`);
	const display = element('display');
	const plus = element('plus');
	expect(display.textContent).toBe('0:false:true');
	expect(errors).toHaveBeenCalledWith(expect.objectContaining({ source: plus }));
	errors.mockClear();

	click('advance');
	expect(display.textContent).toBe('1:false:true');
	click('advance');
	expect(display.textContent).toBe('4:false:true');
	expect(errors).not.toHaveBeenCalled();

	click('advance');
	expect(display.textContent).toBe('4:false:true');
	expect(errors).toHaveBeenCalledWith(expect.objectContaining({ source: plus }));
	click('minus');
	click('plus');
	click('plus');
	click('plus');
	expect(display.textContent).toBe('6:true:false');
	errors.mockClear();

	click('advance');
	expect(display.textContent).toBe('5:true:false');
	expect(errors).toHaveBeenCalledWith(expect.objectContaining({ source: plus, attributeName: 'min' }));
	click('minus');
	click('minus');
	expect(display.textContent).toBe('4:false:true');
	errors.mockClear();

	click('advance');
	click('plus');
	click('minus');
	expect(display.textContent).toBe('5:true:true');
	expect(errors).toHaveBeenCalledWith(expect.objectContaining({ source: plus, attributeName: 'max' }));
	errors.mockClear();

	click('reset');
	expect(display.textContent).toBe('0:false:true');
	expect(errors).toHaveBeenCalledWith(expect.objectContaining({ source: plus }));
	click('plus');
	expect(display.textContent).toBe('1:false:false');
});

test('holds bounds, locks and colors through freeze while contribution amounts stay live', () => {
	start(`
		<template id="my-choice"></template>
		<my-choice id="budget" selectable contributions="budget += 2"></my-choice>
		<my-choice id="hold" selectable></my-choice>
		<wic-increment id="plus" max="2 + budget" freeze="selected('hold')"
			colors="ample: budget > 0; scarce: budget == 0" contributions="items += 1; gold += 1 + budget"></wic-increment>
		<wic-decrement id="minus" for="plus" lock="selected('hold') || budget == 0"></wic-decrement>
		<wic-decrement id="other-minus" for="plus"></wic-decrement>
		<wic-show id="display" expression="items + ':' + gold"></wic-show>
	`);
	const display = element('display');
	click('budget');
	for (let count = 0; count < 4; count++) click('plus');
	expect(display.textContent).toBe('4:12');
	click('hold');
	click('budget');
	for (const id of ['plus', 'minus', 'other-minus']) {
		expect(element(id).matches('.frozen.ample:not(.scarce)')).toBe(true);
		click(id);
	}
	expect(element('plus').classList.contains('locked')).toBe(true);
	expect(element('minus').classList.contains('locked')).toBe(false);
	expect(display.textContent).toBe('4:4');

	element('hold').click();
	click('minus');
	expect(display.textContent).toBe('2:2');
	expect(element('minus').matches('.scarce.locked:not(.frozen, .ample)')).toBe(true);
	click('other-minus');
	expect(display.textContent).toBe('1:1');
	for (const id of ['plus', 'other-minus']) {
		expect(element(id).matches('.scarce:not(.frozen, .ample, .locked)')).toBe(true);
	}
	expect(errors).not.toHaveBeenCalled();
});

test('settles pending cap reductions together before a decrement click acts', () => {
	start(`
		<template id="my-choice"></template>
		<my-choice id="cut" selectable></my-choice>
		<wic-increment id="plus" contributions="items += 1"
			max="selected('cut') ? (items >= 5 ? 3 : items == 4 ? 4 : 1) : 5"></wic-increment>
		<wic-decrement id="minus" for="plus"></wic-decrement>
		<wic-show id="display" expression="items"></wic-show>
	`);
	for (let count = 0; count < 5; count++) click('plus');
	expect(element('display').textContent).toBe('5');
	// Keep the cap change pending until the decrement's delegated click handler runs.
	element('cut').click();
	click('minus');
	expect(element('display').textContent).toBe('0');
	expect(element('minus').classList.contains('locked')).toBe(true);
	expect(errors).not.toHaveBeenCalled();
});

test('settles increment and clone caps that change each other before acting on a click', () => {
	start(`
		<template id="my-choice"></template>
		<template id="capacity-token" force-select="true" contributions="capacity += 1"></template>
		<my-choice id="cut" selectable></my-choice>
		<wic-increment id="space" contributions="space += 1" max="selected('cut') ? 1 : 2"></wic-increment>
		<div id="slot"></div>
		<wic-cloner id="create" template="capacity-token" location="#slot" limit="space"></wic-cloner>
		<wic-increment id="plus" contributions="items += 1" max="capacity"></wic-increment>
		<wic-decrement id="minus" for="plus"></wic-decrement>
		<wic-show id="display" expression="space + ':' + capacity + ':' + items"></wic-show>
	`);
	for (let count = 0; count < 2; count++) {
		click('space');
		click('create');
		click('plus');
	}
	expect(element('display').textContent).toBe('2:2:2');

	// The first reduction removes a clone, whose contribution lowers the next increment's cap.
	element('cut').click();
	click('minus');
	expect(element('display').textContent).toBe('1:1:0');
	expect(element('slot').children.length).toBe(1);
	expect(element('minus').classList.contains('locked')).toBe(true);
	expect(errors).not.toHaveBeenCalled();
});

test('keeps an unresolved decrement unlocked and inert when its target appears later', () => {
	start(`
		<wic-decrement id="minus" for="plus"></wic-decrement>
		<wic-decrement id="blank" for=" "></wic-decrement>
		<wic-show id="display" expression="items"></wic-show>
	`);
	expect(errors).toHaveBeenCalledTimes(1);
	expect(errors).toHaveBeenCalledWith(expect.objectContaining({ source: element('minus'), attributeName: 'for' }));
	expect(element('minus').classList.contains('locked')).toBe(false);
	expect(element('blank').classList.contains('locked')).toBe(false);
	prepare('<wic-increment id="plus" contributions="items += 1" colors="borrowed: true"></wic-increment>');
	click('plus');
	click('minus');
	click('blank');
	expect(element('display').textContent).toBe('1');
	expect(element('minus').matches('.locked, .borrowed')).toBe(false);
	expect(errors).toHaveBeenCalledTimes(1);
});

test.each([0, 1])('cleans up an increment and its pairing when WIC removes it at count %i', count => {
	start(`
		<template id="my-choice"></template>
		<template id="my-clone">
			<wic-increment id="plus" contributions="items += 1" colors="borrowed: true"
				freeze="selected('hold')"></wic-increment>
		</template>
		<my-choice id="hold" selectable></my-choice>
		<div id="slot"></div>
		<wic-cloner id="create" template="my-clone" location="#slot"></wic-cloner>
		<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
		<wic-show id="display" expression="items"></wic-show>
	`);
	click('create');
	prepare('<wic-decrement id="minus" for="plus" class="authored"></wic-decrement>');
	const minus = element('minus');
	expect(minus.matches('.authored.borrowed.locked')).toBe(true);
	if (count) click('plus');
	click('hold');
	expect(element('display').textContent).toBe(String(count));
	expect(minus.matches('.authored.borrowed.frozen')).toBe(true);
	expect(minus.classList.contains('locked')).toBe(count === 0);
	click('remove');
	expect(document.getElementById('plus')).toBeNull();
	click('minus');
	expect(element('display').textContent).toBe('0');
	expect(minus.className).toBe('authored');

	click('hold');
	click('create');
	click('plus');
	click('minus');
	expect(element('display').textContent).toBe('1');
	expect(minus.className).toBe('authored');
	expect(errors).not.toHaveBeenCalled();
});

test('resets earned count and frozen states, then accepts new increments', () => {
	start(`
		<template id="my-choice"></template>
		<my-choice id="base" force-select="true" contributions="gold += 10"></my-choice>
		<my-choice id="hold" selectable></my-choice>
		<wic-increment id="plus" max="2" freeze="selected('hold')" colors="earned: gold > 10"
			contributions="gold += 3"></wic-increment>
		<wic-decrement id="minus" for="plus"></wic-decrement>
		<wic-show id="display" expression="gold"></wic-show>
		<wic-reset id="reset"></wic-reset>
	`);
	click('plus');
	click('plus');
	click('hold');
	expect(element('display').textContent).toBe('16');
	expect(element('plus').matches('.earned.frozen.locked')).toBe(true);
	expect(element('minus').matches('.earned.frozen')).toBe(true);
	click('reset');
	expect(element('display').textContent).toBe('10');
	expect(element('plus').matches('.earned, .frozen, .locked')).toBe(false);
	expect(element('minus').matches('.locked:not(.earned, .frozen)')).toBe(true);
	click('minus');
	click('plus');
	expect(element('display').textContent).toBe('13');
	click('minus');
	expect(element('display').textContent).toBe('10');
	expect(errors).not.toHaveBeenCalled();
});

test('copies a later increment definition through its clipboard contribution list', () => {
	start(`
		<template id="my-choice"></template>
		<my-choice id="choice" selectable contributions="{plus:contributions}"></my-choice>
		<wic-show id="bounds" expression="{plus:min} + ':' + {plus:max}"></wic-show>
		<wic-increment id="plus" min="-1" max="3" contributions="gold += {prices:cost}"></wic-increment>
		<wic-clipboard id="prices" cost="-2; items += 1"></wic-clipboard>
		<wic-show id="display" expression="gold + ':' + items"></wic-show>
	`);
	expect(element('bounds').textContent).toBe('-1:3');
	click('choice');
	expect(element('display').textContent).toBe('-2:1');
	click('plus');
	expect(element('display').textContent).toBe('-4:2');
	click('choice');
	expect(element('display').textContent).toBe('-2:1');
	expect(errors).not.toHaveBeenCalled();
});
