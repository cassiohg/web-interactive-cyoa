import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { flush } from '@solidjs/signals';
import { Window } from 'happy-dom';
import { diagnostics, setStateChangeLogging } from '../src/diagnostics.ts';
import { initializeClicks } from '../src/clicks.ts';
import { removeElements } from '../src/cloning.ts';
import { initializeElements } from '../src/elements-initialization.ts';
import { reset } from '../src/reset.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import type { PreparationBatch } from '../src/template-expansion.ts';
import { getWicState, initializeWicState, updateCounterContribution } from '../src/wic-state.ts';
import { nextIdNumber } from './fixtures/id-sequence.ts';

let window: Window;
let document: Document;
let batches: PreparationBatch[];

beforeEach(() => {
	window = new Window();
	document = window.document as unknown as Document;
	batches = [];
});

afterEach(async () => {
	setStateChangeLogging(false);
	const state = getWicState();
	removeElements(state, [...state.rolls.values()].flatMap(roll => [
		roll.configuration.element, ...[...roll.rerolls.keys()].map(reroll => reroll.element),
	]));
	for (const batch of batches) {
		for (const configuration of batch.wicElementsConfigurations.values()) configuration.disposeReactivity?.();
	}
	flush();
	await window.happyDOM.close();
});

function start(markup: string, keepConfigurations = false): void {
	document.body.innerHTML = markup;
	initializeWicState(discoverTemplates(document, keepConfigurations), keepConfigurations);
	batches.push(initializeElements(document));
	initializeClicks(document);
}

function element(id: string): HTMLElement {
	return document.getElementById(id)!;
}

function click(id: string): void {
	element(id).click();
	flush();
}

function add(markup: string): void {
	const section = document.createElement('section');
	section.innerHTML = markup;
	document.body.append(section);
	batches.push(initializeElements(section));
}

test.each([false, true])('uses the saved selector against current matches (retention: %j)', keep => {
	using errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	start(`
		<template id="my-choice" selectable></template>
		<section id="kit" scope>
			<my-choice id="first" class="_kit_item" contributions="gold += 3"></my-choice>
			<my-choice id="second" contributions="gold += 5"></my-choice>
			<wic-reset id="clear" selector=".@item.selected"><span id="target">Clear</span></wic-reset>
			<wic-reset id="invalid" selector="#@item["></wic-reset>
		</section>
		<wic-reset id="bare" selector></wic-reset>
		<wic-reset id="blank" selector="  "></wic-reset>
		<wic-show id="total" expression="gold"></wic-show>
	`, keep);
	expect(element('clear').getAttribute('selector')).toBe(keep ? '._kit_item.selected' : null);
	expect(element('invalid').hasAttribute('selector')).toBe(false);
	expect(errors.mock.calls).toEqual([[expect.objectContaining({
		source: element('invalid'), attributeName: 'selector', attributeValue: '#@item[',
		details: { resolvedValue: '#_kit_item[' },
	})]]);
	element('clear').setAttribute('selector', 'body');
	element('invalid').removeAttribute('selector');
	using evaluation = spyOn(getWicState().reactivity!, 'enableEvaluation');
	click('second');
	click('invalid');
	click('target');
	expect(evaluation).not.toHaveBeenCalled();
	expect(element('total').textContent).toBe('5');
	click('first');
	click('target');
	expect(element('total').textContent).toBe('5');
	element('second').classList.add('_kit_item');
	click('clear');
	expect(element('total').textContent).toBe('0');
	expect(errors).toHaveBeenCalledTimes(1);

	for (const id of ['bare', 'blank']) {
		click('first');
		click('second');
		click(id);
		expect(element('total').textContent).toBe('0');
	}
});

test('settles overlapping and disjoint reset matches together before applying outside locks', () => {
	start(`
		<template id="my-choice" selectable></template>
		<section class="area"><my-choice id="a" contributions="balance += 1; gold += 3"></my-choice></section>
		<my-choice id="b" class="area" contributions="balance += -1; gold += 2"></my-choice>
		<my-choice id="keep" contributions="gold += 5" lock="balance != 0"></my-choice>
		<my-choice id="lose" selectable lock="gold < 6"></my-choice>
		<wic-reset id="reset" selector=".area, #a"></wic-reset>
		<wic-show id="total" expression="gold"></wic-show>
	`);
	for (const id of ['a', 'b', 'keep', 'lose']) click(id);
	expect(element('total').textContent).toBe('10');
	expect(element('lose').matches('.selected')).toBe(true);

	using evaluation = spyOn(getWicState().reactivity!, 'enableEvaluation');
	click('reset');
	expect(evaluation.mock.calls).toEqual([[false], [true]]);
	expect(Array.from(document.querySelectorAll('.selected'), choice => choice.id)).toEqual(['keep']);
	expect(element('lose').matches('.locked')).toBe(true);
	expect(element('total').textContent).toBe('5');
	click('reset');
	expect(element('total').textContent).toBe('5');
	click('keep');
	expect(element('total').textContent).toBe('0');
});

test('discards only matched selections saved by force-selection and respects outside frozen state', () => {
	start(`
		<template id="my-choice" selectable contributions="gold += 1"></template>
		<my-choice id="hold"></my-choice>
		<my-choice id="inside" class="area" force-select="selected('hold')"></my-choice>
		<my-choice id="outside" force-select="selected('hold')"></my-choice>
		<my-choice id="frozen" freeze="selected('hold')"></my-choice>
		<my-choice id="clear" class="area" freeze="selected('hold')"></my-choice>
		<wic-reset id="reset" selector=".area"></wic-reset>
		<wic-show id="total" expression="gold"></wic-show>
	`);
	for (const id of ['inside', 'outside', 'frozen', 'clear', 'hold']) click(id);
	click('reset');
	expect(element('inside').matches('.selected.forceSelected')).toBe(true);
	expect(element('clear').matches('.frozen:not(.selected)')).toBe(true);
	expect(element('frozen').matches('.frozen.selected')).toBe(true);
	expect(element('total').textContent).toBe('4');
	click('hold');
	expect(element('inside').matches('.selected')).toBe(false);
	expect(element('outside').matches('.selected')).toBe(true);
	expect(element('total').textContent).toBe('2');
});

test('resets included counts and wic-roll history while preserving outside controls on the same counter', () => {
	using random = spyOn(window.crypto, 'getRandomValues').mockImplementation(words => {
		(words as Uint32Array).fill(0);
		return words;
	});
	start(`
		<section id="area">
			<wic-increment id="inside" min="1" contributions="gold += 2"></wic-increment>
			<wic-roll counter="gold" min="3" max="4" limit="1"></wic-roll>
			<wic-decrement id="minus" for="outside"></wic-decrement>
		</section>
		<wic-decrement id="other-minus" for="inside"></wic-decrement>
		<wic-increment id="outside" contributions="gold += 5"></wic-increment>
		<wic-roll id="other-roll" counter="gold" min="7" max="8" limit="1"></wic-roll>
		<wic-reset id="reset" selector="#area"></wic-reset>
		<wic-show id="total" expression="gold"></wic-show>
	`);
	const roll = document.querySelector<HTMLElement>('#area wic-roll')!;
	for (const id of ['inside', 'outside', 'other-roll']) click(id);
	roll.click();
	flush();
	expect(element('total').textContent).toBe('19');
	expect(roll.matches('.locked')).toBe(true);
	click('reset');
	expect(element('total').textContent).toBe('14');
	expect(roll.matches('.locked')).toBe(false);
	expect(element('other-roll').matches('.locked')).toBe(true);
	expect(element('minus').matches('.locked')).toBe(false);
	expect(element('other-minus').matches('.locked')).toBe(true);
	roll.click();
	click('minus');
	expect(element('total').textContent).toBe('12');
	expect(random).toHaveBeenCalledTimes(3);
});

test.each(['roll reset', 'roll removal', 'global reset'] as const)(
	'%s withdraws the wic-roll and both retained and surviving wic-reroll lists', action => {
		using errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
		using logs = spyOn(console, 'log').mockImplementation(() => {});
		using random = spyOn(window.crypto, 'getRandomValues').mockImplementation(words => {
			(words as Uint32Array).fill(0);
			return words;
		});
		setStateChangeLogging(true);
		start(`
			<template id="my-choice" selectable></template>
			<template id="gone-card"><wic-reroll id="gone" for="roll" contributions="gold += 5 + bonus"></wic-reroll></template>
			<my-choice id="outside" force-select="true" contributions="gold += 11"></my-choice>
			<my-choice id="bonus" contributions="bonus += 1"></my-choice>
			<wic-roll id="roll" counter="gold" min="1" max="2" limit="2" contributions="gold += 2"></wic-roll>
			<wic-reroll id="alive" for="roll" contributions="gold += 3 + bonus"></wic-reroll>
			<wic-cloner id="create" template="gone-card" location="#slot"></wic-cloner>
			<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
			<div id="slot"></div>
			<wic-reset id="reset-reroll" selector="#alive"></wic-reset>
			<wic-reset id="reset-roll" selector="#roll"></wic-reset>
			<wic-show id="total" expression="gold"></wic-show>
		`);
		for (const id of ['roll', 'roll', 'create', 'gone', 'alive']) click(id);
		const state = getWicState();
		const rollElement = element('roll');
		const alive = element('alive');
		const gone = element('gone');
		const roll = state.rolls.get(rollElement)!;
		expect(element('total').textContent).toBe('24');
		click('reset-reroll');
		expect(element('total').textContent).toBe('24');
		expect([roll.consideredResultPositions.length, roll.consideredSkips]).toEqual([2, 2]);
		click('remove');
		click('bonus');
		expect(element('total').textContent).toBe('26');
		const readers = () => state.expressionReaders.readers.get(state.expressionContext);
		expect(readers()?.has('5 + bonus')).toBe(true);
		expect(readers()?.has('3 + bonus')).toBe(true);
		expect(errors).not.toHaveBeenCalled();

		logs.mockClear();
		if (action === 'roll reset') click('reset-roll');
		else if (action === 'global reset') {
			reset();
			flush();
		} else {
			removeElements(state, [rollElement]);
			flush();
		}
		expect(element('total').textContent).toBe('11');
		expect(readers()?.has('5 + bonus') ?? false).toBe(false);
		expect(readers()?.has('3 + bonus') ?? false).toBe(action !== 'roll removal');
		const withdrawals = logs.mock.calls.map(([, change]) => change).filter(change =>
			change?.state === 'contribution' && change.label === 'gold' && change.value === undefined,
		);
		for (const source of [rollElement, gone, alive]) {
			expect(withdrawals).toContainEqual({ source, state: 'contribution', label: 'gold', value: undefined });
		}
		expect(withdrawals.filter(change => change.source === rollElement)).toHaveLength(2);
		click('bonus');
		expect(element('total').textContent).toBe('11');
		expect(readers()?.has('5 + bonus') ?? false).toBe(false);
		if (action === 'roll removal') {
			expect(state.rolls.has(rollElement)).toBe(false);
			expect(alive.matches('.error')).toBe(true);
		} else {
			expect(roll.rerolls.size).toBe(1);
			for (const id of ['roll', 'roll', 'alive']) click(id);
			expect(state.readCounterTotal('gold')).toBe(19 + state.readCounterTotal('bonus'));
			expect(readers()?.has('5 + bonus') ?? false).toBe(false);
		}
		expect(random).toHaveBeenCalledTimes(action === 'roll removal' ? 4 : 7);
	},
);

test('settles only the targeted wic-reroll lock when its wic-roll remains frozen', () => {
	using errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	using random = spyOn(window.crypto, 'getRandomValues').mockImplementation(words => {
		(words as Uint32Array).fill(0);
		return words;
	});
	start(`
		<template id="my-choice" selectable></template>
		<my-choice id="hold"></my-choice>
		<my-choice id="block"></my-choice>
		<wic-roll id="die" min="1" max="2" counter="gold" tallies="hits" different
			freeze="selected('hold')" limit="1" reroll-limit="2"></wic-roll>
		<wic-reroll id="retry" for="die" lock="selected('block')" contributions="gold += 10"></wic-reroll>
		<wic-reroll id="other" for="die" lock="selected('block')"></wic-reroll>
		<wic-reset id="reset-retry" selector="#retry"></wic-reset>
		<wic-show id="locks" expression="locked('retry') + ':' + locked('other')"></wic-show>
		<wic-show id="total" expression="gold + ':' + hits[1] + ':' + hits[2]"></wic-show>
	`);
	for (const id of ['die', 'retry', 'hold', 'block']) click(id);
	expect(element('locks').textContent).toBe('false:false');
	expect(element('total').textContent).toBe('12:0:1');

	// Both wic-reroll elements read the same expression, but only the one inside the reset can apply its current value.
	click('reset-retry');
	expect(element('locks').textContent).toBe('true:false');
	expect(element('retry').matches('.frozen.locked')).toBe(true);
	expect(element('other').matches('.frozen:not(.locked)')).toBe(true);
	click('block');
	expect(element('locks').textContent).toBe('true:false');
	click('reset-retry');
	expect(element('locks').textContent).toBe('false:false');
	expect(element('retry').matches('.frozen:not(.locked)')).toBe(true);
	click('retry');

	// The paired wic-roll still owns the skip and the amount contributed by the reset control.
	const roll = getWicState().rolls.get(element('die'))!;
	expect(roll.frozen).toBe(true);
	expect(roll.results).toEqual([1, 2]);
	expect(roll.skips.map(skip => skip?.configuration.id)).toEqual(['retry', undefined]);
	expect(roll.consideredResultPositions).toEqual([1]);
	expect([roll.rollClicks, roll.rerollClicks, roll.consideredSkips]).toEqual([1, 1, 1]);
	expect(element('total').textContent).toBe('12:0:1');
	expect(random).toHaveBeenCalledTimes(2);
	expect(errors).not.toHaveBeenCalled();
});

test('preserves other wic-roll elements in a bounded tally reset and clears all tallies on global reset', () => {
	using errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	using logs = spyOn(console, 'log').mockImplementation(() => {});
	using random = spyOn(window.crypto, 'getRandomValues').mockImplementation(words => {
		(words as Uint32Array).fill(0);
		return words;
	});
	setStateChangeLogging(true);
	start(`
		<template id="reroll-card"><wic-reroll id="reroll" for="a"></wic-reroll></template>
		<wic-roll id="a" min="1" max="2" limit="2" tallies="hits; recent: 2"></wic-roll>
		<wic-roll id="b" min="1" max="2" limit="1" tallies="hits; recent: 1"></wic-roll>
		<wic-cloner id="create" template="reroll-card" location="#slot"></wic-cloner>
		<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
		<div id="slot"></div>
		<wic-reset id="reset-reroll" selector="#reroll"></wic-reset>
		<wic-reset id="reset-a" selector="#a"></wic-reset>
		<wic-reset id="reset-all"></wic-reset>
		<wic-show id="display" expression="hits[1] + ':' + recent[1]"></wic-show>
	`);
	for (const id of ['a', 'a', 'b', 'create', 'reroll']) click(id);
	const state = getWicState();
	const a = element('a');
	const b = element('b');
	expect(element('display').textContent).toBe('3:3');
	click('reset-reroll');
	expect(element('display').textContent).toBe('3:3');
	click('remove');
	expect(element('display').textContent).toBe('3:3');
	logs.mockClear();
	click('reset-a');
	expect(element('display').textContent).toBe('1:1');
	expect(logs.mock.calls.map(([, change]) => change)).toEqual(expect.arrayContaining([
		{ source: a, state: 'tally', label: 'hits', number: 1, value: 0 },
		{ source: a, state: 'tally', label: 'recent', number: 1, value: 0 },
	]));
	expect(state.rolls.get(element('a'))!.rerolls.size).toBe(0);
	click('a');
	expect(element('display').textContent).toBe('2:2');
	logs.mockClear();
	click('reset-all');
	expect(element('display').textContent).toBe('0:0');
	for (const source of [a, b]) {
		expect(logs.mock.calls.map(([, change]) => change)).toContainEqual({
			source, state: 'tally', label: 'hits', number: 1, value: 0,
		});
	}
	expect(state.readTallyCount('hits', 1)).toBe(0);
	for (const id of ['b', 'a']) click(id);
	expect(element('display').textContent).toBe('2:2');
	expect(random).toHaveBeenCalledTimes(7);
	expect(errors).not.toHaveBeenCalled();
});

test('resets the applied tally size to uncapped before reevaluating an invalid size', () => {
	using errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	const candidates = [1, 0, 1, 0, 1, 0];
	using random = spyOn(window.crypto, 'getRandomValues').mockImplementation(words => {
		(words as Uint32Array)[0] = 0;
		(words as Uint32Array)[1] = candidates.shift()!;
		return words;
	});
	start(`
		<wic-increment id="invalidate" contributions="stage += 1"></wic-increment>
		<wic-roll id="roll" min="1" max="2" limit="2" tallies="recent: stage == 0 ? 1 : -1"></wic-roll>
		<wic-reset id="reset-roll" selector="#roll"></wic-reset>
		<wic-reset id="reset-all"></wic-reset>
	`);
	const state = getWicState();
	const tally = state.rolls.get(element('roll'))!.tallies.find(entry => entry.label === 'recent')!;
	const counts = () => [state.readTallyCount('recent', 1), state.readTallyCount('recent', 2)];
	for (const id of ['roll', 'roll', 'invalidate']) click(id);
	expect(tally.size).toBe(1);
	expect(counts()).toEqual([1, 0]);
	click('reset-roll');
	expect(tally.size).toBeNull();
	expect(counts()).toEqual([0, 0]);
	for (const id of ['roll', 'roll']) click(id);
	expect(counts()).toEqual([1, 1]);
	click('reset-all');
	expect(counts()).toEqual([0, 0]);
	expect(tally.size).toBe(1);
	for (const id of ['roll', 'roll']) click(id);
	expect(counts()).toEqual([1, 0]);
	expect(errors).toHaveBeenCalledWith(expect.objectContaining({
		source: element('roll'), attributeName: 'tallies', attributeValue: 'recent: stage == 0 ? 1 : -1',
	}));
	expect(random).toHaveBeenCalledTimes(6);
});

test('repeated resets clear player selections and reapply unchanged forced contributions once', () => {
	start(`
		<template id="my-choice"></template>
		<my-choice id="fixed" force-select="true" contributions="gold += 5"></my-choice>
		<my-choice id="player" selectable contributions="gold += 3"></my-choice>
		<wic-show id="total" expression="gold" colors="rich: gold > 5"></wic-show>
	`);

	for (let attempt = 0; attempt < 3; attempt += 1) {
		click('player');
		expect(element('total').textContent).toBe('8');
		expect(element('total').classList.contains('rich')).toBe(true);
		reset();
		expect(element('player').classList.contains('selected')).toBe(false);
		expect(element('fixed').classList.contains('selected')).toBe(true);
		expect(element('total').textContent).toBe('5');
		expect(element('total').classList.contains('rich')).toBe(false);
		reset();
		expect(element('total').textContent).toBe('5');
	}
});

test('reset discards the selection saved at the start of force-selection', () => {
	start(`
		<template id="my-choice"></template>
		<my-choice id="force" selectable></my-choice>
		<my-choice id="choice" selectable force-select="selected('force')" contributions="gold += 3"></my-choice>
		<wic-show id="total" expression="gold"></wic-show>
	`);

	click('choice');
	expect(element('choice').classList.contains('selected')).toBe(true);
	click('force');
	expect(element('choice').matches('.selected.forceSelected')).toBe(true);

	reset();
	expect(getWicState().lookupStates('choice')).toMatchObject({ selected: false, forceSelected: false });
	expect(element('total').textContent).toBe('0');
});

test('recalculates frozen states and colors using sources introduced by later initialization', () => {
	start(`
		<template id="my-choice"></template>
		<my-choice id="held" force-select="bonus == 0" lock="bonus > 0" freeze="true"
			hide="bonus > 0" contributions="gold += bonus + 1" colors="warm: bonus == 0"></my-choice>
		<wic-show id="total" expression="gold"></wic-show>
	`);
	add('<my-choice id="later" force-select="true" contributions="bonus += 1" freeze="true"></my-choice>');

	expect(element('held').classList.contains('selected')).toBe(true);
	expect(element('held').classList.contains('warm')).toBe(true);
	expect(element('held').classList.contains('locked')).toBe(false);
	expect(element('total').textContent).toBe('2');
	const heldState = getWicState().lookupStates('held');

	reset();

	expect(getWicState().lookupStates('held')).toBe(heldState);
	expect(getWicState().lookupStates('held')).toMatchObject({
		selected: false, selectable: false, locked: true, forceSelected: false, frozen: true, hidden: true,
	});
	expect(element('held').classList.contains('selected')).toBe(false);
	expect(element('held').classList.contains('forceSelected')).toBe(false);
	expect(element('held').classList.contains('locked')).toBe(true);
	expect(element('held').classList.contains('frozen')).toBe(true);
	expect(element('held').classList.contains('warm')).toBe(false);
	expect(element('held').hidden).toBe(true);
	expect(element('total').textContent).toBe('0');
	expect(element('later').classList.contains('selected')).toBe(true);
});

test.each([false, true])('uses saved configuration despite edited attributes (retention: %j)', keepConfigurations => {
	start(`
		<template id="my-choice"></template>
		<my-choice id="present" selectable></my-choice>
		<my-choice id="contributing" selectable contributions="gold += 2"></my-choice>
		<my-choice id="passive" contributions="gold += 20"></my-choice>
		<my-choice id="absent"></my-choice>
		<my-choice id="saved" force-select="true" contributions="gold += 5" freeze="true"
			hide="true" colors="warm: true"></my-choice>
		<wic-show id="total" expression="gold"></wic-show>
	`, keepConfigurations);
	click('present');
	click('contributing');
	element('present').removeAttribute('selectable');
	element('contributing').removeAttribute('contributions');
	element('passive').setAttribute('selectable', 'true');
	element('absent').setAttribute('selectable', 'true');
	element('saved').setAttribute('force-select', 'false');
	element('saved').setAttribute('contributions', 'gold += 100');
	element('saved').setAttribute('freeze', 'false');
	element('saved').setAttribute('hide', 'false');
	element('saved').setAttribute('colors', 'cold: true');
	element('total').setAttribute('expression', '100');

	reset();

	expect(getWicState().lookupStates('present')).toMatchObject({ selectable: true, selected: false });
	expect(getWicState().lookupStates('contributing')).toMatchObject({ selectable: true, selected: false });
	expect(getWicState().lookupStates('passive')).toMatchObject({ selectable: false, selected: false });
	expect(getWicState().lookupStates('absent')).toMatchObject({
		selectable: false, selected: false, locked: false, forceSelected: false, frozen: false, hidden: false,
	});
	expect(getWicState().lookupStates('saved')).toMatchObject({
		selected: true, forceSelected: true, frozen: true, hidden: true,
	});
	expect(element('saved').classList.contains('warm')).toBe(true);
	expect(element('saved').classList.contains('cold')).toBe(false);
	expect(element('total').textContent).toBe('5');
	click('present');
	click('contributing');
	click('passive');
	click('absent');
	expect(element('present').classList.contains('selected')).toBe(true);
	expect(element('contributing').classList.contains('selected')).toBe(true);
	expect(element('passive').matches('.selected, .unselectable')).toBe(false);
	expect(element('absent').classList.contains('selected')).toBe(false);
	expect(element('total').textContent).toBe('7');
});

test('zeros overflowed totals after all previous contributions have been withdrawn', () => {
	const errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	try {
		start(`
			<template id="my-choice" selectable></template>
			<my-choice id="first" contributions="gold += 1e308; __proto__ += -1e308"></my-choice>
			<my-choice id="second" contributions="gold += 1e308; __proto__ += -1e308"></my-choice>
			<wic-show id="total" expression="gold + ':' + __proto__"></wic-show>
		`);
		click('first');
		click('second');
		expect(element('first').classList.contains('selected')).toBe(true);
		expect(element('second').classList.contains('selected')).toBe(true);
		expect(element('total').textContent).toBe('0:0');
		// Seed the aggregate overflow through the counter writer without relying on authored contributions.
		const state = getWicState();
		for (const id of ['first', 'second']) {
			const source = state.sources.get(id)!;
			updateCounterContribution(state, source, 'gold', 1e308);
			updateCounterContribution(state, source, '__proto__', -1e308);
		}
		flush();
		expect(element('total').textContent).toBe('Infinity:-Infinity');
		click('first');
		click('second');
		expect(element('total').textContent).toBe('Infinity:-Infinity');

		reset();

		expect(element('total').textContent).toBe('0:0');
		click('first');
		expect(element('total').textContent).toBe('0:0');
	} finally {
		errors.mockRestore();
	}
});

test('restores defaults for instances prepared in later batches', () => {
	start(`
		<template id="my-choice"></template>
		<my-choice id="initial" selectable contributions="gold += 2"></my-choice>
		<wic-show id="total" expression="gold"></wic-show>
	`);
	add(`
		<my-choice id="later-player" selectable contributions="gold += 3"></my-choice>
		<my-choice id="later-fixed" force-select="true" contributions="gold += 7"></my-choice>
	`);
	click('initial');
	click('later-player');
	expect(element('total').textContent).toBe('12');

	reset();

	expect(element('initial').classList.contains('selected')).toBe(false);
	expect(element('later-player').classList.contains('selected')).toBe(false);
	expect(element('later-fixed').classList.contains('selected')).toBe(true);
	expect(element('total').textContent).toBe('7');
	click('later-player');
	expect(element('total').textContent).toBe('10');
});

test('continues the automatic ID sequence across resets', () => {
	const next = nextIdNumber(document);
	start(`
		<template id="my-choice"><span>Expanded</span></template>
		<my-choice data-static></my-choice>
		<my-choice selectable></my-choice>
	`);
	const staticChoice = document.querySelector('my-choice[data-static]')!;
	const staticContent = staticChoice.firstElementChild;
	expect(staticContent?.textContent).toBe('Expanded');
	expect(document.querySelector('my-choice:not([data-static])')?.id).toBe(`my-choice_${next}`);

	reset();

	expect(document.querySelector('my-choice[data-static]')).toBe(staticChoice);
	expect(staticChoice.hasAttribute('id')).toBe(false);
	expect(staticChoice.firstElementChild).toBe(staticContent);
	add('<my-choice scope></my-choice>');
	expect(document.querySelector('section > my-choice')?.id).toBe(`my-choice_${next + 1}`);
});

test('preserves runtime DOM edits and existing content without expanding templates again', () => {
	start(`
		<template id="my-choice"><span class="authored">Original</span></template>
		<my-choice id="choice" selectable></my-choice>
	`, true);
	const choice = element('choice');
	const content = choice.querySelector('.authored')!;
	content.textContent = 'Edited at runtime';
	choice.setAttribute('data-runtime', 'kept');
	const addition = document.createElement('strong');
	addition.textContent = 'Added at runtime';
	choice.append(addition);
	(element('my-choice') as HTMLTemplateElement).innerHTML = '<em>Changed template</em>';
	click('choice');

	reset();

	expect(element('choice')).toBe(choice);
	expect(choice.querySelector('.authored')).toBe(content);
	expect(content.textContent).toBe('Edited at runtime');
	expect(choice.querySelector('strong')).toBe(addition);
	expect(choice.getAttribute('data-runtime')).toBe('kept');
	expect(choice.querySelector('em')).toBeNull();
	expect(choice.classList.contains('selected')).toBe(false);
});
