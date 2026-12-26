import { setTemplateMarkup } from './fixtures/template-markup.ts';
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { createEffect, createRoot, flush } from '@solidjs/signals';
import { Window } from 'happy-dom';
import { diagnostics, setStateChangeLogging } from '../src/diagnostics.ts';
import { initializeClicks } from '../src/clicks.ts';
import { removeElements } from '../src/cloning.ts';
import { initializeElements } from '../src/elements-initialization.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import type { PreparationBatch } from '../src/template-expansion.ts';
import { activateReactivity, pauseReactivity } from '../src/reactivity.ts';
import { getWicState, initializeWicState, updateCounterContribution } from '../src/wic-state.ts';

let window: Window;
let document: Document;
let batches: PreparationBatch[];

beforeEach(() => {
	window = new Window();
	document = window.document as unknown as Document;
	batches = [];
});

afterEach(async () => {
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

function start(markup: string): void {
	setTemplateMarkup(document.body, markup);
	initializeWicState(discoverTemplates(document, false), false);
	const batch = initializeElements(document);
	batches.push(batch);
	initializeClicks(document);
}

function element(id: string): HTMLElement {
	return document.getElementById(id)!;
}

function click(id: string): void {
	element(id).click();
	flush();
}

test('settles forward instance references and contributions before enabling freeze', () => {
	start(`
		<template id="my-choice"></template>
		<my-choice id="observer" hide="selected('source')" selectable="!frozen('source')"></my-choice>
		<my-choice id="source" force-select="true" contributions="gold += 5" freeze="gold == 5"
			colors="warm: gold == 5"></my-choice>
		<wic-show id="total" expression="gold" colors="warm: gold == 5"></wic-show>
	`);

	expect(element('observer').hidden).toBe(true);
	expect(element('observer').classList.contains('unselectable')).toBe(true);
	expect(element('source').classList.contains('selected')).toBe(true);
	expect(element('source').classList.contains('frozen')).toBe(true);
	expect(element('source').classList.contains('warm')).toBe(true);
	expect(element('total').textContent).toBe('5');
	expect(element('total').classList.contains('warm')).toBe(true);
});

test('reuses constant expression values across pause, activation and reset', () => {
	const rounding = spyOn(Math, 'round');
	try {
		start(`
			<template id="my-choice"></template>
			<my-choice id="held" force-select="round(40.25)" freeze="round(40.25)"
				contributions="gold += round(40.25)" colors="warm: round(40.25)"></my-choice>
			<my-choice id="first" selectable="round(40.25)" exclusive="hand: round(40.25)"></my-choice>
			<my-choice id="second" selectable exclusive="hand"></my-choice>
			<wic-picker id="picker" selector="#first" freeze="round(40.25)"></wic-picker>
			<section id="trip" scope>
				<wic-clipboard id="@rules" value="round("></wic-clipboard>
				<wic-show id="display" expression="{@rules:value}40.25)"
					colors="warm: round(40.25)"></wic-show>
			</section>
			<wic-show id="total" expression="gold"></wic-show>
			<wic-reset id="reset"></wic-reset>
		`);

		const expectAppliedValues = () => {
			expect(element('held').matches('.selected.frozen.warm')).toBe(true);
			expect(element('picker').classList.contains('frozen')).toBe(true);
			expect(element('display').textContent).toBe('40');
			expect(element('display').classList.contains('warm')).toBe(true);
			expect(element('total').textContent).toBe('40');
		};
		expectAppliedValues();
		click('first');
		expect(element('first').classList.contains('selected')).toBe(true);
		click('second');
		expect(element('first').classList.contains('selected')).toBe(false);
		expect(element('second').classList.contains('selected')).toBe(true);
		pauseReactivity();
		activateReactivity();
		click('reset');
		expectAppliedValues();
		expect(element('second').classList.contains('selected')).toBe(false);
		expect(rounding.mock.calls.filter(([value]) => value === 40.25)).toHaveLength(9);
	} finally {
		rounding.mockRestore();
	}
});

test('reports a cached invalid contribution when selection reads it', () => {
	const errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	try {
		const contribution = "gold += round(31.25) + 'gold'";
		start(`
			<template id="my-choice"></template>
			<my-choice id="choice" selectable contributions="${contribution}"></my-choice>
			<wic-show id="total" expression="gold"></wic-show>
			<wic-reset id="reset"></wic-reset>
		`);
		expect(errors).not.toHaveBeenCalled();
		click('choice');
		expect(errors).toHaveBeenCalledWith(expect.objectContaining({
			source: element('choice'), attributeName: 'contributions', attributeValue: contribution,
			reason: 'Expected a finite counter contribution.', details: { label: 'gold', value: '31gold' },
		}));
		expect(element('total').textContent).toBe('0');
		errors.mockClear();
		click('reset');
		expect(errors).not.toHaveBeenCalled();
		click('choice');
		expect(errors).toHaveBeenCalled();
	} finally {
		errors.mockRestore();
	}
});

test('uses prospective contributions for selectable and keeps exact-budget selections stable', () => {
	start(`
		<template id="my-choice"></template>
		<my-choice id="source" selectable contributions="gold += 5; __proto__ += 4"></my-choice>
		<my-choice id="spend" selectable="gold >= 0" contributions="gold += -5"></my-choice>
		<wic-show id="total" expression="gold + ':' + __proto__"></wic-show>
	`);

	expect(element('total').textContent).toBe('0:0');
	expect(element('spend').classList.contains('unselectable')).toBe(true);
	click('source');
	expect(element('total').textContent).toBe('5:4');
	expect(element('spend').classList.contains('unselectable')).toBe(false);
	click('spend');
	expect(element('total').textContent).toBe('0:4');
	expect(element('spend').classList.contains('selected')).toBe(true);
	click('source');
	expect(element('spend').classList.contains('selected')).toBe(false);
	expect(element('total').textContent).toBe('0:0');
});

test('accepts both contribution bounds and allows totals to exceed the individual limit', () => {
	using errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	const limit = Number.MAX_SAFE_INTEGER / 2;
	const contributions = `gold += ${limit}; debt += ${-limit}`;
	start(`
		<template id="my-choice"></template>
		<my-choice id="first" selectable contributions="${contributions}"></my-choice>
		<my-choice id="second" contributions="${contributions}" selectable="gold >= ${limit} && debt <= ${-limit}">
		</my-choice>
	`);

	expect(element('second').classList.contains('unselectable')).toBe(false);
	click('second');
	click('first');
	const wic = getWicState();
	expect(wic.readCounterTotal('gold')).toBe(Number.MAX_SAFE_INTEGER);
	expect(wic.readCounterTotal('debt')).toBe(-Number.MAX_SAFE_INTEGER);
	expect(errors).not.toHaveBeenCalled();
});

test('uses zero for invalid prospective amounts and restores a valid live amount while selected', () => {
	using errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	const outsideLimit = 2 ** 52;
	const amount = `enabled ? 5 : ${outsideLimit}`;
	const constantContribution = `debt += ${-outsideLimit}`;
	const liveContribution = `gold += ${amount}`;
	start(`
		<template id="my-choice"></template>
		<my-choice id="constant" contributions="${constantContribution}" selectable="debt == 0"></my-choice>
		<my-choice id="live" contributions="${liveContribution}" selectable="gold == 0 || gold == 5"></my-choice>
		<my-choice id="toggle" selectable contributions="enabled += 1"></my-choice>
		<wic-show id="raw" expression="${amount}"></wic-show>
	`);

	for (const [id, label, contribution, value] of [
		['constant', 'debt', constantContribution, -outsideLimit], ['live', 'gold', liveContribution, outsideLimit],
	] as const) {
		expect(errors).toHaveBeenCalledWith(expect.objectContaining({
			source: element(id), attributeName: 'contributions', attributeValue: contribution,
			offendingPart: contribution, details: { label, value },
		}));
		click(id);
		expect(element(id).classList.contains('selected')).toBe(true);
	}
	const wic = getWicState();
	expect(element('raw').textContent).toBe(String(outsideLimit));
	expect(wic.readCounterTotal('debt')).toBe(0);
	expect(wic.readCounterTotal('gold')).toBe(0);
	click('toggle');
	expect(wic.readCounterTotal('gold')).toBe(5);
	click('toggle');
	expect(wic.readCounterTotal('gold')).toBe(0);
	expect(element('live').classList.contains('selected')).toBe(true);
});

test('shares selectable evaluations by current and prospective totals', () => {
	using rounding = spyOn(Math, 'round');
	const selectable = 'round(points + 34.25) <= 39';
	start(`
		<template id="my-choice"></template>
		<my-choice id="grant" selectable contributions="points += 3"></my-choice>
		<my-choice id="a" selectable="${selectable}" contributions="points += 1; tags += 2"></my-choice>
		<my-choice id="b" selectable="${selectable}" contributions="tags += 2; points += 1"></my-choice>
		<my-choice id="c" selectable="${selectable}" contributions="points += 3"></my-choice>
	`);

	rounding.mockClear();
	click('grant');
	expect(rounding.mock.calls.filter(([amount]) => amount === 38.25)).toHaveLength(1);
	expect(rounding.mock.calls.filter(([amount]) => amount === 40.25)).toHaveLength(1);
	expect(element('c').classList.contains('unselectable')).toBe(true);
	click('a');
	click('b');
	expect(element('a').classList.contains('selected')).toBe(true);
	expect(element('b').classList.contains('selected')).toBe(true);

	rounding.mockClear();
	click('grant');
	expect(rounding.mock.calls.filter(([amount]) => amount === 36.25)).toHaveLength(1);
	expect(rounding.mock.calls.filter(([amount]) => amount === 37.25)).toHaveLength(0);
	expect(rounding.mock.calls.filter(([amount]) => amount === 39.25)).toHaveLength(1);
	expect(element('c').classList.contains('unselectable')).toBe(false);
});

test('shares selectable state reads in each evaluation context', () => {
	using rounding = spyOn(Math, 'round');
	const selectable = "round(points + (selected('gate') ? 34.25 : 24.25)) <= 36";
	start(`
		<template id="my-choice"></template>
		<my-choice id="gate" selectable></my-choice>
		<my-choice id="a" selectable="${selectable}" contributions="points += 1"></my-choice>
		<my-choice id="b" selectable="${selectable}" contributions="points += 1"></my-choice>
		<my-choice id="c" selectable="${selectable}" contributions="points += 3"></my-choice>
	`);

	rounding.mockClear();
	click('gate');
	expect(rounding.mock.calls.filter(([amount]) => amount === 35.25)).toHaveLength(1);
	expect(rounding.mock.calls.filter(([amount]) => amount === 37.25)).toHaveLength(1);
	expect(element('a').classList.contains('unselectable')).toBe(false);
	expect(element('b').classList.contains('unselectable')).toBe(false);
	expect(element('c').classList.contains('unselectable')).toBe(true);

	click('a');
	click('b');
	expect(element('a').classList.contains('selected')).toBe(true);
	expect(element('b').classList.contains('selected')).toBe(true);

	rounding.mockClear();
	click('gate');
	expect(rounding.mock.calls.filter(([amount]) => amount === 26.25)).toHaveLength(1);
	expect(rounding.mock.calls.filter(([amount]) => amount === 27.25)).toHaveLength(0);
	expect(rounding.mock.calls.filter(([amount]) => amount === 29.25)).toHaveLength(1);
	expect(element('c').classList.contains('unselectable')).toBe(false);
});

test('shares contribution amounts across labels and reports errors for the active receivers', () => {
	using errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	const amount = "invalid ? round('bad') : 20 / units";
	start(`
		<template id="my-choice"></template>
		<my-choice id="a" selectable contributions="gold += ${amount}"></my-choice>
		<my-choice id="b" selectable contributions="wood += ${amount}"></my-choice>
		<my-choice id="inactive" contributions="stone += ${amount}"></my-choice>
		<my-choice id="unit" selectable contributions="units += 1"></my-choice>
		<my-choice id="bad" selectable contributions="invalid += 1"></my-choice>
		<wic-show id="raw" expression="${amount}"></wic-show>
		<wic-show id="totals" expression="gold + ':' + wood + ':' + stone"></wic-show>
	`);
	expect(element('raw').textContent).toBe('Infinity');
	expect(errors).not.toHaveBeenCalled();
	click('a');
	click('b');
	expect(errors.mock.calls.map(([error]) => [error.source.id, error.details])).toEqual([
		['a', { label: 'gold', value: Infinity }], ['b', { label: 'wood', value: Infinity }],
	]);
	click('unit');
	expect(element('totals').textContent).toBe('20:20:0');

	errors.mockClear();
	click('bad');
	expect(element('raw').textContent).toBe('');
	expect(element('totals').textContent).toBe('0:0:0');
	expect(errors.mock.calls.map(([error]) => [error.source.id, error.details]).sort()).toEqual([
		['a', { label: 'gold' }], ['b', { label: 'wood' }], ['raw', undefined],
	]);
	for (const [error] of errors.mock.calls) expect(error.reason).toContain('round expects a number');
});

test('holds frozen states and classes while updating hidden and selected contributions', () => {
	start(`
		<template id="my-choice"></template>
		<my-choice id="toggle" selectable contributions="bonus += 3"></my-choice>
		<my-choice id="release" selectable contributions="released += 1"></my-choice>
		<my-choice id="held" force-select="bonus == 0" lock="bonus > 0" selectable
			freeze="released == 0" hide="bonus > 0" contributions="gold += bonus + 1" colors="warm: bonus == 0"></my-choice>
		<my-choice id="held-selectable" selectable freeze="released == 0"></my-choice>
		<wic-show id="total" expression="gold + ':' + selectable('held-selectable')"></wic-show>
	`);

	expect(element('total').textContent).toBe('1:false');
	expect(element('held-selectable').classList.contains('unselectable')).toBe(false);
	click('toggle');
	expect(element('total').textContent).toBe('4:false');
	expect(element('held').hidden).toBe(true);
	expect(element('held').classList.contains('warm')).toBe(true);
	expect(element('held').classList.contains('locked')).toBe(false);
	expect(element('held').classList.contains('forceSelected')).toBe(true);
	click('release');
	expect(element('total').textContent).toBe('0:true');
	expect(element('held').classList.contains('warm')).toBe(false);
	expect(element('held').classList.contains('locked')).toBe(true);
	expect(element('held').classList.contains('selected')).toBe(false);
});

test.each([true, false])('updates selectable from %s while force-selected', initiallySelectable => {
	start(`
		<template id="my-choice"></template>
		<my-choice id="force" selectable></my-choice>
		<my-choice id="availability" selectable></my-choice>
		<my-choice id="choice" force-select="selected('force')" contributions="gold += 1"
			selectable="${initiallySelectable ? '!' : ''}selected('availability')"></my-choice>
		<wic-show id="selectability" expression="selectable('choice')"></wic-show>
	`);

	const choice = getWicState().lookupStates('choice')!;
	const choiceElement = element('choice');
	expect(choice.selectable).toBe(initiallySelectable);
	expect(choiceElement.classList.contains('unselectable')).toBe(!initiallySelectable);
	if (initiallySelectable) click('choice');
	click('force');
	expect(choice).toMatchObject({ selected: true, selectable: initiallySelectable, forceSelected: true });
	expect(choiceElement.matches('.selected.forceSelected:not(.locked, .unselectable)')).toBe(true);

	click('availability');
	expect(choice.selectable).toBe(!initiallySelectable);
	expect(element('selectability').textContent).toBe(String(!initiallySelectable));
	expect(choiceElement.matches('.selected.forceSelected:not(.locked, .unselectable)')).toBe(true);
	{
		using counters = spyOn(getWicState(), 'setCounters');
		click('choice');
		expect(counters).not.toHaveBeenCalled();
		expect(choice.selected).toBe(true);
	}

	click('force');
	expect(choice).toMatchObject({ selected: false, selectable: !initiallySelectable, forceSelected: false });
	expect(choiceElement.matches('.selected, .forceSelected, .locked')).toBe(false);
	expect(choiceElement.classList.contains('unselectable')).toBe(initiallySelectable);
});

test.each([false, true])('restores previous selections after unfreezing with lock %s', locked => {
	start(`
		<template id="my-choice"></template>
		<my-choice id="force" selectable></my-choice>
		<my-choice id="freeze" selectable></my-choice>
		<my-choice id="lock" selectable></my-choice>
		<my-choice id="first" selectable force-select="selected('force')" freeze="selected('freeze')"
			lock="selected('lock')" contributions="gold += 2"></my-choice>
		<my-choice id="second" force-select="selected('force')" freeze="selected('freeze')" contributions="gold += 3"></my-choice>
		<wic-show id="total" expression="gold"></wic-show>
	`);

	const { lookupStates } = getWicState();
	click('second');
	expect(lookupStates('second')).toMatchObject({ selected: false, selectable: false });
	expect(element('total').textContent).toBe('0');
	click('first');
	click('force');
	expect(element('first').matches('.selected.forceSelected')).toBe(true);
	expect(element('second').matches('.selected.forceSelected')).toBe(true);
	click('second');
	expect(lookupStates('second')).toMatchObject({ selected: true, selectable: false });
	expect(element('total').textContent).toBe('5');

	if (locked) click('lock');
	expect(lookupStates('first')).toMatchObject({ selected: true, selectable: true, locked, forceSelected: true });
	expect(element('first').matches('.selected.forceSelected:not(.locked, .unselectable)')).toBe(true);
	click('freeze');
	click('force');
	expect(lookupStates('first')).toMatchObject({
		selected: true, selectable: false, locked, forceSelected: true, frozen: true,
	});
	expect(element('first').matches('.selected.forceSelected.frozen:not(.locked, .unselectable)')).toBe(true);
	expect(element('second').matches('.selected.forceSelected.frozen')).toBe(true);
	expect(element('total').textContent).toBe('5');

	click('freeze');
	expect(lookupStates('first')).toMatchObject({
		selected: !locked, selectable: true, locked, forceSelected: false, frozen: false,
	});
	expect(element('first').classList.contains('locked')).toBe(locked);
	expect(element('first').matches('.forceSelected, .unselectable')).toBe(false);
	expect(lookupStates('second')).toMatchObject({ selected: false, selectable: false, forceSelected: false, frozen: false });
	expect(element('total').textContent).toBe(locked ? '0' : '2');
});

test('updates each contribution independently and commits automatic selection with its contributions', () => {
	const errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	try {
		start(`
			<template id="my-choice"></template>
			<my-choice id="gate" selectable contributions="enabled += 1"></my-choice>
			<my-choice id="visibility" selectable contributions="invisible += 1"></my-choice>
			<my-choice id="bonus" selectable contributions="bonus += 1"></my-choice>
			<my-choice id="choice" force-select="enabled > 0" lock="enabled == 0" hide="invisible > 0"
				contributions="gold += 2 + bonus; wood += 3"></my-choice>
			<wic-show id="observer" expression="selected('choice') == (wood == 3) ? gold : selected('missing')"></wic-show>
		`);
		const setCounters = spyOn(getWicState(), 'setCounters');
		try {
			click('gate');
			expect(element('observer').textContent).toBe('2');

			setCounters.mockClear();
			click('visibility');
			expect(element('choice').hidden).toBe(true);
			expect(setCounters.mock.calls).toHaveLength(1);

			setCounters.mockClear();
			click('bonus');
			expect(element('observer').textContent).toBe('3');
			expect(setCounters.mock.calls).toHaveLength(2);

			click('gate');
			expect(element('observer').textContent).toBe('0');
			expect(errors.mock.calls).toHaveLength(0);
		} finally {
			setCounters.mockRestore();
		}
	} finally {
		errors.mockRestore();
	}
});

test('publishes a wic-roll result, both counted lists and tallies together to reactive consumers', () => {
	let candidate = 1;
	using random = spyOn(window.crypto, 'getRandomValues').mockImplementation(words => {
		(words as Uint32Array)[0] = 0;
		(words as Uint32Array)[1] = candidate;
		candidate += 2;
		return words;
	});
	start(`
		<wic-roll id="roll" counter="gold" min="1" max="6" limit="1"
			contributions="gold += 2; units += 1" tallies="hits"></wic-roll>
		<wic-reroll id="reroll" for="roll" contributions="gold += 10; skips += 1"></wic-reroll>
	`);
	const state = getWicState();
	const observations: (readonly number[])[] = [];
	const dispose = createRoot(dispose => {
		createEffect(
			() => [
				...['gold', 'units', 'skips'].map(label => state.readCounterTotal(label)),
				state.readTallyCount('hits', 2), state.readTallyCount('hits', 4),
			],
			observation => { observations.push(observation); },
			{ name: 'Observe wic-roll result and counted lists' },
		);
		return dispose;
	});
	try {
		flush();
		click('roll');
		click('reroll');
		expect(observations).toEqual([[0, 0, 0, 0, 0], [4, 1, 0, 1, 0], [16, 1, 1, 0, 1]]);
		expect(random).toHaveBeenCalledTimes(2);
	} finally {
		dispose();
	}
});

test('publishes a changed limit and current contribution amount together', () => {
	let candidate = 1;
	using random = spyOn(window.crypto, 'getRandomValues').mockImplementation(words => {
		(words as Uint32Array)[0] = 0;
		(words as Uint32Array)[1] = candidate;
		candidate += 2;
		return words;
	});
	start(`
		<template id="my-choice" selectable></template>
		<my-choice id="change" contributions="adjustment += -1; bonus += 2"></my-choice>
		<wic-roll id="roll" counter="gold" min="1" max="6" limit="2 + adjustment"
			contributions="gold += 2 + bonus; units += 1"></wic-roll>
	`);
	click('roll');
	click('roll');
	const state = getWicState();
	const observations: number[][] = [];
	const dispose = createRoot(dispose => {
		createEffect(
			() => ['gold', 'units'].map(label => state.readCounterTotal(label)),
			observation => { observations.push(observation); },
			{ name: 'Observe a wic-roll limit and contribution amount change' },
		);
		return dispose;
	});
	try {
		flush();
		click('change');
		expect(observations).toEqual([[8, 2], [6, 1]]);
		expect(random).toHaveBeenCalledTimes(2);
	} finally {
		dispose();
	}
});

test('tracks tally lookups by current number in ordinary and prospective expressions', () => {
	using errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	using rounding = spyOn(Math, 'round');
	using random = spyOn(window.crypto, 'getRandomValues').mockImplementation(words => {
		(words as Uint32Array).fill(0);
		return words;
	});
	start(`
		<template id="my-choice"></template>
		<my-choice id="target-source" force-select="true" contributions="target += 2"></my-choice>
		<my-choice id="switch" selectable contributions="target += 1"></my-choice>
		<my-choice id="prospective" selectable="round(71.25 + hits[target] + hits) &lt; 100"
			contributions="hits += 1"></my-choice>
		<wic-roll id="two" min="2" max="3" tallies="hits"></wic-roll>
		<wic-roll id="three" min="3" max="4" tallies="hits"></wic-roll>
		<wic-roll id="unrelated" min="2" max="3" tallies="other"></wic-roll>
		<wic-show id="ordinary" expression="round(41.25 + hits[target])"></wic-show>
		<wic-show id="short" expression="false ? round(91.25 + hits[2]) : 7"></wic-show>
	`);
	expect(element('ordinary').textContent).toBe('41');
	expect(element('short').textContent).toBe('7');
	const relevant = () => rounding.mock.calls.filter(([value]) => value >= 40 && value < 90);
	rounding.mockClear();
	click('three');
	click('unrelated');
	expect(relevant()).toEqual([]);
	click('two');
	expect(element('ordinary').textContent).toBe('42');
	expect(relevant()).toContainEqual([42.25]);
	expect(relevant()).toContainEqual([73.25]);
	rounding.mockClear();
	click('switch');
	expect(element('ordinary').textContent).toBe('42');
	expect(relevant()).toContainEqual([42.25]);
	expect(relevant()).toContainEqual([73.25]);
	rounding.mockClear();
	click('two');
	expect(relevant()).toEqual([]);
	click('three');
	expect(element('ordinary').textContent).toBe('43');
	expect(relevant()).toContainEqual([43.25]);
	expect(relevant()).toContainEqual([74.25]);
	expect(element('prospective').matches('.unselectable')).toBe(false);
	expect(element('short').textContent).toBe('7');
	expect(rounding.mock.calls.filter(([value]) => value >= 91 && value < 100)).toEqual([]);
	expect(random).toHaveBeenCalledTimes(5);
	expect(errors).not.toHaveBeenCalled();
});

test('separates counter and nested tally lookups and diagnoses nonnumeric brackets', () => {
	using errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	const candidates = [2, 0, 0];
	using random = spyOn(window.crypto, 'getRandomValues').mockImplementation(words => {
		(words as Uint32Array)[0] = 0;
		(words as Uint32Array)[1] = candidates.shift()!;
		return words;
	});
	const lookup = "hits + ':' + hits[3] + ':' + hits[lastRoll] + ':' + hits[numbers[1]] + ':' + hits[1.5]";
	const invalidLookup = "hits[selected('invalid') ? 'bad' : 3]";
	start(`
		<template id="my-choice"></template>
		<my-choice id="last" force-select="true" contributions="lastRoll += 3"></my-choice>
		<my-choice id="invalid" selectable></my-choice>
		<wic-roll id="roll" counter="hits" min="1" max="6" tallies="hits"></wic-roll>
		<wic-roll id="numbers" min="1" max="2" tallies="numbers"></wic-roll>
		<wic-show id="display" expression="${lookup}"></wic-show>
		<wic-show id="bad" expression="${invalidLookup}"></wic-show>
	`);
	for (const id of ['roll', 'roll', 'numbers']) click(id);
	expect(element('display').textContent).toBe('1:1:1:1:0');
	expect(element('bad').textContent).toBe('1');
	click('invalid');
	expect(element('bad').matches('.error')).toBe(true);
	expect(element('bad').textContent).toBe('');
	expect(errors).toHaveBeenCalledWith(expect.objectContaining({
		source: element('bad'), attributeName: 'expression', attributeValue: invalidLookup,
	}));
	click('invalid');
	expect(element('bad').matches('.error')).toBe(false);
	expect(element('bad').textContent).toBe('1');
	expect(random).toHaveBeenCalledTimes(3);
});

test('snapshots linked participants and publishes their result, list and tally changes together', () => {
	using errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	using logs = spyOn(console, 'log').mockImplementation(() => {});
	const candidates = [0, 1, 0, 0, 0];
	using random = spyOn(window.crypto, 'getRandomValues').mockImplementation(words => {
		const candidate = candidates.shift();
		if (candidate === undefined) throw new Error('Unexpected random draw.');
		(words as Uint32Array)[0] = 0;
		(words as Uint32Array)[1] = candidate;
		return words;
	});
	start(`
		<template id="my-choice" selectable></template>
		<my-choice id="stop-a"></my-choice><my-choice id="stop-b"></my-choice><my-choice id="stop-c"></my-choice>
		<wic-roll id="a" counter="gold" min="1" max="2" different link="team" tallies="hits"
			lock="selected('stop-a')" contributions="gold += 2; units += 1"></wic-roll>
		<wic-roll id="b" counter="gold" min="-2" max="-1" different link="team" tallies="hits"
			lock="selected('stop-b') || units > 2" contributions="gold += -2; units += 1"></wic-roll>
		<wic-roll id="c" counter="other" min="7" max="8" link="team" tallies="hits"
			freeze="selected('stop-c') || units > 2"></wic-roll>
	`);
	for (const id of ['stop-b', 'stop-c', 'a', 'stop-a', 'stop-b', 'b', 'stop-a', 'stop-c']) click(id);
	const state = getWicState();
	const a = element('a');
	const b = element('b');
	const c = element('c');
	expect(state.rolls.get(a)!.results).toEqual([1]);
	expect(state.rolls.get(b)!.results).toEqual([-1]);
	expect(b.matches('.locked')).toBe(false);
	expect(c.matches('.frozen')).toBe(false);
	const observations: (readonly number[])[] = [];
	const dispose = createRoot(dispose => {
		createEffect(
			() => [
				state.readCounterTotal('gold'), state.readCounterTotal('units'), state.readCounterTotal('other'),
				state.readTallyCount('hits', 2), state.readTallyCount('hits', -2), state.readTallyCount('hits', 7),
			],
			observation => { observations.push(observation); },
			{ name: 'Observe linked wic-roll outputs' },
		);
		return dispose;
	});
	try {
		flush();
		logs.mockClear();
		setStateChangeLogging(true);
		click('a');
		expect(observations).toEqual([[0, 2, 0, 0, 0, 0], [0, 4, 7, 1, 1, 1]]);
		expect(state.rolls.get(a)!.results).toEqual([1, 2]);
		expect(state.rolls.get(b)!.results).toEqual([-1, -2]);
		expect(state.rolls.get(c)!.results).toEqual([7]);
		expect([a, b, c].map(source => state.rolls.get(source)!.rollClicks)).toEqual([2, 2, 1]);
		expect(b.matches('.locked')).toBe(true);
		expect(c.matches('.frozen')).toBe(true);
		const generations = logs.mock.calls.map(([, change]) => change).filter(change => change?.state === 'generation');
		expect(generations).toHaveLength(3);
		expect(generations).toEqual(expect.arrayContaining([
			{ source: a, state: 'generation', value: 2 }, { source: b, state: 'generation', value: -2 },
			{ source: c, state: 'generation', value: 7 },
		]));
		expect(random).toHaveBeenCalledTimes(5);
		expect(errors).not.toHaveBeenCalled();
	} finally {
		dispose();
		setStateChangeLogging(false);
	}
});

test('a click replaces peers in resolved exclusive groups in one reactive update', () => {
	start(`
		<template id="my-choice"></template>
		<wic-clipboard id="rules" exclusive-kit="@hand; @weapon; @armor"></wic-clipboard>
		<section id="first" scope>
			<my-choice id="bow" selectable exclusive="'@hand'; @weapon" contributions="gold += 2"></my-choice>
			<my-choice id="shield" selectable exclusive="@armor" contributions="gold += 4"></my-choice>
			<my-choice id="sword" selectable exclusive="{rules:exclusive-kit}" contributions="gold += 8"></my-choice>
		</section>
		<section id="second" scope>
			<my-choice id="other" selectable exclusive="@hand" contributions="gold += 16"></my-choice>
		</section>
	`);
	click('bow');
	click('shield');
	click('other');

	const wic = getWicState();
	const observations: (readonly (boolean | number)[])[] = [];
	const dispose = createRoot(dispose => {
		createEffect(
			() => [
				...['bow', 'shield', 'sword', 'other'].map(id => wic.lookupStates(id)!.selected!),
				wic.readCounterTotal('gold'),
			],
			observation => { observations.push(observation); },
			{ name: 'Observe exclusive group selections and counter total' },
		);
		return dispose;
	});
	try {
		flush();
		click('sword');
		expect(observations).toEqual([
			[true, true, false, true, 22],
			[false, false, true, true, 24],
		]);
	} finally {
		dispose();
	}
});

test('both group conditions apply on selection and membership changes alone keep selections', () => {
	start(`
		<template id="my-choice"></template>
		<my-choice id="gate" selectable></my-choice>
		<my-choice id="bow" exclusive="weapon: selected('gate')" selectable></my-choice>
		<my-choice id="sword" exclusive="weapon" selectable></my-choice>
	`);
	click('bow');
	click('sword');
	expect(element('bow').classList.contains('selected')).toBe(true);
	click('bow');
	click('bow');
	expect(element('sword').classList.contains('selected')).toBe(true);

	click('gate');
	expect(element('bow').classList.contains('selected')).toBe(true);
	expect(element('sword').classList.contains('selected')).toBe(true);
	click('sword');
	click('sword');
	expect(element('bow').classList.contains('selected')).toBe(false);
	expect(element('sword').classList.contains('selected')).toBe(true);
});

test('exclusive clicks in the same turn use the preceding selection', () => {
	start(`
		<template id="my-choice"></template>
		<my-choice id="gate" selectable></my-choice>
		<my-choice id="bow" selectable exclusive="weapon: selected('gate')" contributions="gold += 2"></my-choice>
		<my-choice id="sword" selectable exclusive="weapon: selected('gate')" contributions="gold += 4"></my-choice>
		<wic-show id="total" expression="gold"></wic-show>
	`);

	element('gate').click();
	element('bow').click();
	element('sword').click();
	flush();
	expect(element('bow').classList.contains('selected')).toBe(false);
	expect(element('sword').classList.contains('selected')).toBe(true);
	expect(element('total').textContent).toBe('4');
});

test.each([false, true])('force-selection replaces only unprotected peers (incoming first: %s)', incomingFirst => {
	const incoming = `<my-choice id="incoming" exclusive="weapon: selected('normal')"
		force-select="selected('enable')" contributions="gold += 11"></my-choice>`;
	start(`
		<template id="my-choice"></template>
		<my-choice id="enable" selectable></my-choice>
		<my-choice id="forced" exclusive="weapon" force-select="true" contributions="gold += 3"></my-choice>
		<my-choice id="frozen" selectable exclusive="weapon: selected('enable')" freeze="selected('enable')"
			contributions="gold += 5"></my-choice>
		${incomingFirst ? incoming : ''}
		<my-choice id="normal" selectable exclusive="weapon" contributions="gold += selected('enable') ? 100 : 2"></my-choice>
		${incomingFirst ? '' : incoming}
		<wic-show id="total" expression="gold"></wic-show>
	`);
	click('frozen');
	click('normal');
	expect(element('total').textContent).toBe('10');

	click('enable');
	expect(element('normal').classList.contains('selected')).toBe(false);
	expect(element('incoming').classList.contains('forceSelected')).toBe(true);
	expect(element('incoming').classList.contains('selected')).toBe(true);
	expect(element('forced').classList.contains('selected')).toBe(true);
	expect(element('frozen').classList.contains('selected')).toBe(true);
	expect(element('frozen').classList.contains('frozen')).toBe(true);
	expect(element('total').textContent).toBe('19');
});

test('a group condition that fails at runtime is diagnosed and inactive', () => {
	const errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	try {
		start(`
			<template id="my-choice"></template>
			<my-choice id="bow" exclusive="weapon" selectable></my-choice>
			<my-choice id="sword" exclusive="weapon: selected('missing')" selectable></my-choice>
		`);
		click('bow');
		click('sword');
		expect(element('bow').classList.contains('selected')).toBe(true);
		expect(element('sword').classList.contains('selected')).toBe(true);
		expect(errors).toHaveBeenCalledTimes(1);
		expect(errors.mock.calls[0]?.[0]).toMatchObject({
			source: element('sword'), attributeName: 'exclusive', attributeValue: "weapon: selected('missing')",
			reason: expect.stringContaining('missing'),
		});
	} finally {
		errors.mockRestore();
	}
});

test('uses runtime fallbacks and evaluates only the branches an expression reads', () => {
	const errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	try {
		start(`
			<template id="my-choice"></template>
			<my-choice id="invalid" selectable="selected('missing')"></my-choice>
			<wic-show id="short" expression="false &amp; selected('skipped')"></wic-show>
			<wic-show id="rounded" expression="floor(12.678, 2) + ceil(0.05, 1)"></wic-show>
			<wic-show id="bad" expression="round(1, -1)">old content</wic-show>
		`);

		expect(element('short').textContent).toBe('false');
		expect(element('rounded').textContent).toBe(String(12.67 + 0.1));
		expect(element('bad').textContent).toBe('');
		expect(errors.mock.calls).toHaveLength(2);
		expect(errors.mock.calls[0]?.[0]).toMatchObject({
			source: element('invalid'), attributeName: 'selectable', attributeValue: "selected('missing')",
			reason: expect.stringContaining('missing'),
		});
		click('invalid');
		expect(element('invalid').classList.contains('selected')).toBe(true);
	} finally {
		errors.mockRestore();
	}
});

test('keeps the previous color when a counter changes the color and freezes the instance together', () => {
	start(`
		<template id="my-choice"></template>
		<my-choice id="toggle" selectable contributions="gold += 1"></my-choice>
		<my-choice id="held" freeze="gold > 0" colors="warm: gold == 0"></my-choice>
	`);
	expect(element('held').classList.contains('warm')).toBe(true);
	click('toggle');
	expect(element('held').classList.contains('frozen')).toBe(true);
	expect(element('held').classList.contains('warm')).toBe(true);
});

test('shares a display and instance condition while applying colors under each freeze gate', () => {
	using rounding = spyOn(Math, 'round');
	const condition = 'round(gold + 61.25) < 65';
	start(`
		<template id="my-choice"></template>
		<my-choice id="a" hide="${condition}" colors="cheap: ${condition}; ready: ${condition}"></my-choice>
		<my-choice id="b" hide="${condition}" colors="warning: ${condition}"></my-choice>
		<my-choice id="c" freeze="hold > 0" colors="dim: ${condition}"></my-choice>
		<my-choice id="fund" selectable contributions="gold += 5"></my-choice>
		<my-choice id="hold" selectable contributions="hold += 1"></my-choice>
		<wic-show id="display" expression="${condition}"></wic-show>
	`);
	expect(element('a').matches('[hidden].cheap.ready')).toBe(true);
	expect(element('b').matches('[hidden].warning')).toBe(true);
	expect(element('c').classList.contains('dim')).toBe(true);
	expect(element('display').textContent).toBe('true');
	click('hold');
	rounding.mockClear();

	click('fund');
	expect(rounding.mock.calls.filter(([value]) => value === 66.25)).toHaveLength(1);
	expect(element('a').matches('[hidden],.cheap,.ready')).toBe(false);
	expect(element('b').matches('[hidden],.warning')).toBe(false);
	expect(element('c').matches('.frozen.dim')).toBe(true);
	expect(element('display').textContent).toBe('false');

	rounding.mockClear();
	click('hold');
	expect(element('c').matches('.frozen,.dim')).toBe(false);
	expect(rounding.mock.calls.filter(([value]) => value === 66.25)).toHaveLength(0);

	removeElements(getWicState(), ['a', 'b', 'c', 'display'].map(element));
	flush();
	rounding.mockClear();
	click('fund');
	expect(rounding.mock.calls.filter(([value]) => value === 61.25)).toHaveLength(0);

	const replacement = document.createElement('my-choice');
	replacement.setAttribute('colors', `ready: ${condition}`);
	document.body.append(replacement);
	batches.push(initializeElements(replacement));
	expect(replacement.classList.contains('ready')).toBe(true);
	click('fund');
	expect(replacement.classList.contains('ready')).toBe(false);
});

test('reuses a settled state read on thaw and checks a removed ID on reevaluation', () => {
	using errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	const condition = "refresh >= 0 && selected('target')";
	start(`
		<template id="my-choice"></template>
		<my-choice id="target" force-select="true"></my-choice>
		<my-choice id="watch" hide="${condition}"></my-choice>
		<my-choice id="color" colors="live: ${condition}" freeze="hold > 0"></my-choice>
		<my-choice id="hold" selectable contributions="hold += 1"></my-choice>
		<my-choice id="refresh" selectable contributions="refresh += 1"></my-choice>
	`);
	click('hold');
	removeElements(getWicState(), [element('target')]);
	flush();
	expect(element('watch').hidden).toBe(true);
	expect(element('color').matches('.frozen.live')).toBe(true);
	expect(errors).not.toHaveBeenCalled();

	click('hold');
	expect(element('watch').hidden).toBe(true);
	expect(element('color').matches(':not(.frozen).live')).toBe(true);
	expect(errors).not.toHaveBeenCalled();

	click('refresh');
	expect(element('watch').hidden).toBe(false);
	expect(element('color').classList.contains('live')).toBe(false);
	expect(errors).toHaveBeenCalledTimes(2);
	expect(errors).toHaveBeenCalledWith(expect.objectContaining({
		source: element('watch'), attributeName: 'hide', reason: expect.stringContaining('target'),
	}));
	expect(errors).toHaveBeenCalledWith(expect.objectContaining({
		source: element('color'), attributeName: 'colors', reason: expect.stringContaining('target'),
	}));
});

test('reads a static instance’s defaults by ID without creating reactive state', () => {
	using errors = spyOn(diagnostics, 'error');
	start(`
		<template id="my-label">Label content</template>
		<my-label id="label" hidden class="authored selected unselectable locked forceSelected frozen"></my-label>
		<wic-show id="state-check" expression="selected('label') || selectable('label') || locked('label')
			|| forceSelected('label') || hidden('label') || frozen('label')"></wic-show>
		<div id="slot"></div>
		<wic-cloner id="create" template="my-label" location="#slot" limit="selected('label') ? 0 : 1"></wic-cloner>
	`);

	const label = element('label');
	const configuration = batches[0]!.wicElementsConfigurations.get(label);
	expect(configuration?.kind === 'instance' && configuration.state).toBeUndefined();
	expect(configuration?.kind === 'instance' && configuration.setState).toBeUndefined();
	expect(configuration?.disposeReactivity).toBeUndefined();
	expect(label.hidden).toBe(false);
	expect(label.className).toBe('authored');
	expect(element('state-check').textContent).toBe('false');
	click('create');
	const clone = element('slot').firstElementChild;
	expect(clone?.textContent).toBe('Label content');
	expect(clone?.hasAttribute('id')).toBe(false);
	expect(element('create').classList.contains('locked')).toBe(true);
	expect(errors.mock.calls).toHaveLength(0);
});

test('tracks only the instance states that can change', () => {
	using errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	start(`
		<template id="my-choice"></template>
		<my-choice id="toggle" selectable></my-choice>
		<my-choice id="gated" selectable="(" lock="selected('toggle')"></my-choice>
		<my-choice id="forced" force-select="selected('toggle')"></my-choice>
		<my-choice id="decoration" colors="warm: selected('toggle')"></my-choice>
		<wic-show id="state-check"
			expression="selectable('gated') + ':' + locked('gated') + ':' + selected('forced') + ':' + hidden('gated')"></wic-show>
	`);

	const { lookupStates } = getWicState();
	for (const [id, names] of Object.entries({
		toggle: ['selected'], gated: ['selected', 'locked'], forced: ['selected', 'forceSelected'], decoration: [],
	})) {
		const state = lookupStates(id)!;
		const getters = Object.keys(state).filter(name => Object.getOwnPropertyDescriptor(state, name)?.get);
		expect(getters).toEqual(names);
	}

	expect(errors).toHaveBeenCalled();
	expect(element('state-check').textContent).toBe('true:false:false:false');
	click('toggle');
	expect(element('state-check').textContent).toBe('true:true:true:false');
	expect(element('decoration').classList.contains('warm')).toBe(true);
});

test('applies constant DOM states once and updates mutable classes through clicks and reset', () => {
	using changes = spyOn(diagnostics, 'stateChange');
	start(`
		<template id="my-choice"></template>
		<my-choice id="choice" selectable hidden class="authored selected unselectable locked forceSelected frozen">
		</my-choice>
		<my-choice id="decoration" hidden class="selected" colors="warm: selected('choice')"></my-choice>
		<wic-reset id="reset"></wic-reset>
	`);

	const choice = element('choice');
	const decoration = element('decoration');
	expect(choice.hidden).toBe(false);
	expect(choice.className).toBe('authored');
	expect(decoration.hidden).toBe(false);
	expect(decoration.classList.contains('selected')).toBe(false);
	expect(changes).toHaveBeenCalledWith('choice', 'selectable', true, choice);

	choice.classList.add('locked');
	decoration.classList.add('selected');
	decoration.hidden = true;
	click('choice');
	expect(choice.classList.contains('selected')).toBe(true);
	expect(decoration.classList.contains('warm')).toBe(true);
	expect(changes).toHaveBeenCalledWith('choice', 'selected', true, choice);
	click('reset');
	expect(choice.className).toBe('authored locked');
	expect(decoration.classList.contains('warm')).toBe(false);
	expect(decoration.classList.contains('selected')).toBe(true);
	expect(decoration.hidden).toBe(true);
});

test('routes descendant clicks past ineligible instances and stops at locked eligible instances', () => {
	using warnings = spyOn(console, 'warn');
	start(`
		<template id="my-choice"><p? for="body"></p?></template>
		<my-choice id="unlock" selectable></my-choice>
		<my-choice id="force" selectable></my-choice>
		<my-choice id="blocked" selectable="false" lock="!selected('unlock')"
			force-select="selected('force')"></my-choice>
		<my-choice id="parent" selectable contributions="gold += 1">
			<r! for="body">
				<my-choice id="wrapper">
					<r! for="body"><span id="wrapper-target"></span></r!>
				</my-choice>
				<my-choice id="inner" selectable contributions="gold += 2" lock="!selected('unlock')">
					<r! for="body"><span id="locked-target"></span></r!>
				</my-choice>
			</r!>
		</my-choice>
		<wic-show id="total" expression="gold"></wic-show>
	`);
	expect(element('wrapper').classList.contains('unselectable')).toBe(false);
	expect(element('inner').classList.contains('locked')).toBe(true);
	expect(element('inner').classList.contains('unselectable')).toBe(false);
	const blocked = getWicState().lookupStates('blocked')!;
	const blockedElement = element('blocked');
	expect(blocked).toMatchObject({ selectable: false, locked: true, forceSelected: false });
	expect(blockedElement.matches('.locked:not(.forceSelected, .unselectable)')).toBe(true);
	click('force');
	expect(blocked).toMatchObject({ selected: true, selectable: false, locked: true, forceSelected: true });
	expect(blockedElement.matches('.selected.forceSelected:not(.locked, .unselectable)')).toBe(true);
	click('force');
	expect(blocked).toMatchObject({ selected: false, selectable: false, locked: true, forceSelected: false });
	expect(blockedElement.matches('.locked:not(.selected, .forceSelected, .unselectable)')).toBe(true);
	expect(element('parent').classList.contains('unselectable')).toBe(false);
	click('locked-target');
	expect(element('inner').classList.contains('selected')).toBe(false);
	expect(element('parent').classList.contains('selected')).toBe(false);
	click('wrapper-target');
	expect(element('parent').classList.contains('selected')).toBe(true);
	click('unlock');
	expect(blocked).toMatchObject({ selectable: false, locked: false, forceSelected: false });
	expect(blockedElement.matches('.unselectable:not(.locked, .forceSelected)')).toBe(true);
	expect(element('inner').classList.contains('locked')).toBe(false);
	click('locked-target');
	expect(element('inner').classList.contains('selected')).toBe(true);
	expect(element('total').textContent).toBe('3');
	click('unlock');
	expect(blockedElement.matches('.locked:not(.forceSelected, .unselectable)')).toBe(true);
	expect(element('inner').classList.contains('selected')).toBe(false);
	expect(element('total').textContent).toBe('1');
	expect(warnings.mock.calls.filter(([message]) => String(message).startsWith('[STRICT_READ_UNTRACKED]')))
		.toHaveLength(0);
});

test('a later batch shares counter totals and disposal withdraws contributions', () => {
	const errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	try {
		start(`
			<template id="my-choice"></template>
			<my-choice id="first" force-select="true" contributions="gold += 5"></my-choice>
			<wic-show id="total" expression="gold"></wic-show>
		`);
		const later = document.createElement('my-choice');
		later.setAttribute('force-select', "selected('first')");
		later.setAttribute('contributions', 'gold += 3');
		document.body.append(later);
		const batch = initializeElements(later);
		batches.push(batch);
		expect(element('total').textContent).toBe('8');
		expect(errors.mock.calls).toHaveLength(0);

		batch.wicElementsConfigurations.get(later)?.disposeReactivity?.();
		const disposed = batch.wicElementsConfigurations.get(later)!;
		if (disposed.kind !== 'instance') throw new Error('Expected an instance.');
		expect(disposed.setState).toBeUndefined();
		later.remove();
		flush();
		expect(element('total').textContent).toBe('5');
	} finally {
		errors.mockRestore();
	}
});

test('pausing preserves selected contributions, stored states and DOM until activation', () => {
	start(`
		<template id="my-choice"></template>
		<my-choice id="selected" selectable contributions="gold += bonus + 5"></my-choice>
		<my-choice id="held" freeze="true" colors="warm: bonus == 0"></my-choice>
		<wic-show id="total" expression="gold" colors="warm: bonus == 0"></wic-show>
	`);
	click('selected');
	const wic = getWicState();
	const selected = batches[0]!.wicElementsConfigurations.get(element('selected'))!;
	const held = batches[0]!.wicElementsConfigurations.get(element('held'))!;
	if (selected.kind !== 'instance' || held.kind !== 'instance') throw new Error('Expected instances.');
	const selectedState = { ...selected.state! };
	const heldState = { ...held.state! };
	const selectedClasses = element('selected').className;
	const heldClasses = element('held').className;

	pauseReactivity();
	updateCounterContribution(wic, held, 'bonus', 2);
	flush();
	click('selected');
	expect(selected.state).toEqual(selectedState);
	expect(held.state).toEqual(heldState);
	expect(element('selected').className).toBe(selectedClasses);
	expect(element('held').className).toBe(heldClasses);
	expect(wic.contributions.get('gold')?.get(selected.element)).toBe(5);
	expect(element('total').textContent).toBe('5');
	expect(element('total').classList.contains('warm')).toBe(true);

	activateReactivity();
	expect(wic.contributions.get('gold')?.get(selected.element)).toBe(7);
	expect(element('total').textContent).toBe('7');
	expect(element('total').classList.contains('warm')).toBe(false);
	expect(element('held').className).toBe(heldClasses);
});

test('paused choice clicks neither select nor evaluate a contribution', () => {
	const errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	try {
		start(`
			<template id="my-choice"></template>
			<my-choice id="choice" selectable contributions="gold += bonus == 0 ? 5 : round(1, -1)"></my-choice>
			<wic-show id="total" expression="gold"></wic-show>
		`);
		const wic = getWicState();
		const choice = batches[0]!.wicElementsConfigurations.get(element('choice'))!;
		if (choice.kind !== 'instance') throw new Error('Expected an instance.');
		pauseReactivity();
		updateCounterContribution(wic, choice, 'bonus', 1);
		flush();
		click('choice');
		expect(choice.state?.selected).toBe(false);
		expect(element('choice').classList.contains('selected')).toBe(false);
		expect(wic.contributions.has('gold')).toBe(false);
		expect(element('total').textContent).toBe('0');
		expect(errors.mock.calls).toHaveLength(0);

		activateReactivity();
		click('choice');
		expect(choice.state?.selected).toBe(true);
		expect(errors.mock.calls.length).toBeGreaterThan(0);
	} finally {
		errors.mockRestore();
	}
});

test('one pause and activation controls both earlier and later initialization batches', () => {
	start(`
		<template id="my-choice"></template>
		<my-choice id="source" contributions="bonus += 1"></my-choice>
		<wic-show id="first" expression="gold"></wic-show>
	`);
	const later = document.createElement('wic-show');
	later.id = 'later';
	later.setAttribute('expression', 'gold * 2');
	document.body.append(later);
	batches.push(initializeElements(later));
	const wic = getWicState();
	const source = batches[0]!.wicElementsConfigurations.get(element('source'))!;

	pauseReactivity();
	updateCounterContribution(wic, source, 'gold', 3);
	flush();
	expect(element('first').textContent).toBe('0');
	expect(later.textContent).toBe('0');
	activateReactivity();
	expect(element('first').textContent).toBe('3');
	expect(later.textContent).toBe('6');

	pauseReactivity();
	updateCounterContribution(wic, source, 'gold', 4);
	flush();
	expect(element('first').textContent).toBe('3');
	expect(later.textContent).toBe('6');
	activateReactivity();
	expect(element('first').textContent).toBe('4');
	expect(later.textContent).toBe('8');
});

test('resuming unchanged instance states produces no state-change messages', () => {
	start(`
		<template id="my-choice"></template>
		<my-choice id="held" force-select="true" hide="true" freeze="true"></my-choice>
	`);
	const changes = spyOn(diagnostics, 'stateChange');
	try {
		pauseReactivity();
		activateReactivity();
		expect(changes).not.toHaveBeenCalled();
	} finally {
		changes.mockRestore();
	}
});

test('activation blocks choice and reset clicks during both settling phases', () => {
	start(`
		<template id="my-choice"></template>
		<my-choice id="choice" selectable contributions="gold += 5"></my-choice>
		<wic-reset id="reset"></wic-reset>
		<wic-show id="total" expression="gold"></wic-show>
	`);
	click('choice');
	pauseReactivity();
	const wic = getWicState();
	const phases: string[] = [];
	const dispose = createRoot(dispose => {
		for (const [phase, enabled] of [
			['evaluation', wic.reactivity!.evaluationEnabled], ['freeze', wic.reactivity!.freezeEnabled],
		] as const) {
			createEffect(enabled, active => {
				if (!active) return;
				phases.push(phase);
				expect(wic.clicksEnabled).toBe(false);
				element('choice').click();
				element('reset').click();
			}, { name: `Check clicks during ${phase} activation` });
		}
		return dispose;
	});
	try {
		activateReactivity();
		expect(phases).toEqual(['evaluation', 'freeze']);
		expect(wic.clicksEnabled).toBe(true);
		expect(element('total').textContent).toBe('5');
		click('reset');
		expect(element('total').textContent).toBe('0');
	} finally {
		dispose();
	}
});

test('a fresh WIC lifetime has independent reactivity controls', () => {
	start(`
		<template id="my-choice"></template>
		<my-choice id="old-source" contributions="bonus += 1"></my-choice>
		<wic-show id="old-total" expression="gold"></wic-show>
	`);
	const oldWic = getWicState();
	const oldSource = batches[0]!.wicElementsConfigurations.get(element('old-source'))!;
	const oldTotal = element('old-total');
	start(`
		<template id="my-choice"></template>
		<my-choice id="new-source" contributions="bonus += 1"></my-choice>
		<wic-show id="new-total" expression="gold"></wic-show>
	`);
	const newWic = getWicState();
	const newSource = batches[1]!.wicElementsConfigurations.get(element('new-source'))!;
	pauseReactivity();
	updateCounterContribution(oldWic, oldSource, 'gold', 2);
	updateCounterContribution(newWic, newSource, 'gold', 3);
	flush();
	expect(oldTotal.textContent).toBe('2');
	expect(element('new-total').textContent).toBe('0');
	activateReactivity();
	expect(oldTotal.textContent).toBe('2');
	expect(element('new-total').textContent).toBe('3');
});

test('later initialization preserves existing frozen values and colors while new instances settle before freezing', () => {
	start(`
		<template id="my-choice"></template>
		<my-choice id="held" force-select="bonus == 0" lock="bonus > 0" freeze="true"
			hide="bonus > 0" contributions="gold += bonus + 1" colors="warm: bonus == 0"></my-choice>
		<wic-show id="total" expression="gold"></wic-show>
	`);
	const later = document.createElement('section');
	later.innerHTML = `
		<my-choice id="new-source" force-select="true" contributions="bonus += 1" freeze="true" colors="warm: bonus > 0"></my-choice>
	`;
	document.body.append(later);
	batches.push(initializeElements(later));
	const held = batches[0]!.wicElementsConfigurations.get(element('held'))!;
	const source = batches[1]!.wicElementsConfigurations.get(element('new-source'))!;
	if (held.kind !== 'instance' || source.kind !== 'instance') throw new Error('Expected instances.');

	expect(held.state).toMatchObject({ selected: true, forceSelected: true, locked: false, frozen: true, hidden: true });
	expect(element('held').classList.contains('selected')).toBe(true);
	expect(element('held').classList.contains('forceSelected')).toBe(true);
	expect(element('held').classList.contains('locked')).toBe(false);
	expect(element('held').classList.contains('warm')).toBe(true);
	expect(element('held').hidden).toBe(true);
	expect(element('total').textContent).toBe('2');
	expect(source.state).toMatchObject({ selected: true, forceSelected: true, frozen: true });
	expect(element('new-source').classList.contains('selected')).toBe(true);
	expect(element('new-source').classList.contains('warm')).toBe(true);
});
