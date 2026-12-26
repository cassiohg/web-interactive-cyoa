import { setTemplateMarkup } from './fixtures/template-markup.ts';
import { afterEach, beforeEach, expect, spyOn, test, type Mock } from 'bun:test';
import { flush } from '@solidjs/signals';
import { Window } from 'happy-dom';
import { initializeClicks } from '../src/clicks.ts';
import { removeElements } from '../src/cloning.ts';
import { diagnostics, setStateChangeLogging } from '../src/diagnostics.ts';
import { synchronizeDisplayCopies } from '../src/display-copies.ts';
import { initializeElements } from '../src/elements-initialization.ts';
import type { Roll } from '../src/rolls.ts';
import * as showAnimations from '../src/show-animations.ts';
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
	const state = getWicState();
	removeElements(state, [...state.rolls.values()].flatMap(roll => [
		roll.configuration.element, ...[...roll.rerolls.keys()].map(reroll => reroll.element),
	]));
	const { preparedElements, sources } = state;
	for (const element of document.querySelectorAll('*')) {
		const configuration = preparedElements.get(element);
		if (typeof configuration === 'object') configuration.disposeReactivity?.();
	}
	// The wic-roll registry also includes controls in prepared picker sources outside the document.
	for (const source of sources.values()) {
		const configuration = preparedElements.get(source.element);
		if (typeof configuration === 'object') configuration.disposeReactivity?.();
	}
	flush();
	errors.mockRestore();
	randomValues.mockRestore();
	await window.happyDOM.close();
});

function start(markup: string, keepConfigurations = false): void {
	setTemplateMarkup(document.body, markup);
	initializeWicState(discoverTemplates(document, keepConfigurations), keepConfigurations);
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

function clickAndSynchronize(id: string): void {
	click(id);
	synchronizeDisplayCopies(getWicState());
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
	candidates.push(candidateCount / 4, candidateCount / 4, candidateCount * 3 / 4);
	start(`
		<wic-roll id="fractional" counter="gold" min="-1.5" max="2"></wic-roll>
		<wic-roll id="override" counter="gold" min="1" max="4" float></wic-roll>
		<wic-roll id="standalone" min="0.5" max="1.5"></wic-roll>
		<wic-show id="fractional-result" for="standalone"></wic-show>
		<wic-show id="display" expression="gold"></wic-show>
	`);
	expect(element('fractional-result').textContent).toBe('');
	click('fractional');
	expect(element('display').textContent).toBe('-0.625');
	click('override');
	expect(element('display').textContent).toBe('1.125');
	click('standalone');
	expect(element('fractional-result').textContent).toBe('1.25');
	expect(element('display').textContent).toBe('1.125');
	expect(randomValues).toHaveBeenCalledTimes(3);
	expect(errors).not.toHaveBeenCalled();
});

test('restores the exact saved fractional result and withdraws it completely as the limit falls', () => {
	candidates.push(0, candidateCount * 3 / 4);
	start(`
		<wic-roll id="roll" counter="gold" min="0.1" max="1.1" limit="2 - lower"></wic-roll>
		<wic-increment id="lower" contributions="lower += 1"></wic-increment>
		<wic-show id="display" expression="gold"></wic-show>
	`);
	click('roll');
	click('roll');
	const state = getWicState();
	const roll = state.rolls.get(element('roll'))!;
	expect(roll.results).toEqual([0.1, 0.85]);
	click('lower');
	expect(state.readCounterTotal('gold')).toBe(roll.results[0]!);
	expect(element('display').textContent).toBe('0.1');
	click('lower');
	expect(state.readCounterTotal('gold')).toBe(0);
	expect(element('display').textContent).toBe('0');
	expect(state.contributions.has('gold')).toBe(false);
	expect(randomValues).toHaveBeenCalledTimes(2);
});

test('draws independent unique pools and rejects against the current eligible count', () => {
	using logs = spyOn(console, 'log').mockImplementation(() => {});
	setStateChangeLogging(true);
	// The full three-value pool rejects both top candidates; a remaining two-value pool accepts the top candidate.
	candidates.push(candidateCount - 1, candidateCount - 2, 0, 0, candidateCount - 1, 0, 0, 0);
	start(`
		<wic-roll id="a" counter="aTotal" min="1" max="3" unique></wic-roll>
		<wic-roll id="b" counter="bTotal" min="1" max="3" unique></wic-roll>
	`);
	const state = getWicState();
	const a = element('a');
	const b = element('b');
	click('a');
	expect(randomValues).toHaveBeenCalledTimes(3);
	click('b');
	click('a');
	expect(randomValues).toHaveBeenCalledTimes(5);
	for (const id of ['b', 'a', 'a']) click(id);
	expect(state.rolls.get(a)!.results).toEqual([1, 2, 3, 1]);
	expect(state.rolls.get(b)!.results).toEqual([1, 3]);
	expect(randomValues).toHaveBeenCalledTimes(8);
	expect(logs.mock.calls.map(([, change]) => change).filter(change => change?.state === 'generation')).toEqual([
		{ source: a, state: 'generation', value: 1 }, { source: b, state: 'generation', value: 1 },
		{ source: a, state: 'generation', value: 2 }, { source: b, state: 'generation', value: 3 },
		{ source: a, state: 'generation', value: 3 }, { source: a, state: 'generation', value: 1 },
	]);
	expect(errors).not.toHaveBeenCalled();
});

test('uses a sparse unique pool for the widest permitted integer interval', () => {
	const bound = Math.floor(largestContribution);
	candidates.push(candidateCount - 1, 0, 0);
	start(`<wic-roll id="roll" counter="gold" min="-${bound}" max="${bound}" unique></wic-roll>`);
	click('roll');
	click('roll');
	expect(getWicState().rolls.get(element('roll'))!.results).toEqual([-bound, bound]);
	expect(randomValues).toHaveBeenCalledTimes(3);
	expect(errors).not.toHaveBeenCalled();
});

test.each(['different', 'unique different'])(
	'%s alternates a two-value integer interval even when every candidate has the same rank', attributes => {
		candidates.push(0, 0, 0, 0, 0);
		start(`<wic-roll id="roll" counter="gold" min="1" max="2" ${attributes}></wic-roll>`);
		for (let index = 0; index < 5; index++) click('roll');
		const roll = getWicState().rolls.get(element('roll'))!;
		expect(roll.results).toEqual([1, 2, 1, 2, 1]);
		expect(roll.skips).toEqual([undefined, undefined, undefined, undefined, undefined]);
		expect(randomValues).toHaveBeenCalledTimes(5);
		expect(errors).not.toHaveBeenCalled();
	},
);

test('unique and different preserve the previous result for later in each fresh pool', () => {
	candidates.push(0, 0, 0, 1, 1, 0);
	start('<wic-roll id="roll" counter="gold" min="1" max="3" unique different></wic-roll>');
	for (let index = 0; index < 6; index++) click('roll');
	const results = getWicState().rolls.get(element('roll'))!.results;
	expect(results).toEqual([1, 3, 2, 3, 2, 1]);
	expect(new Set(results.slice(0, 3))).toEqual(new Set([1, 2, 3]));
	expect(new Set(results.slice(3, 6))).toEqual(new Set([1, 2, 3]));
	expect(results.slice(1).every((value, index) => value !== results[index])).toBe(true);
	expect(randomValues).toHaveBeenCalledTimes(6);
	expect(errors).not.toHaveBeenCalled();
});

test('ignores float unique and rejects an identical float only when different is present', () => {
	using logs = spyOn(console, 'log').mockImplementation(() => {});
	setStateChangeLogging(true);
	candidates.push(candidateCount / 4, candidateCount / 4, candidateCount / 4, candidateCount / 4, candidateCount * 3 / 4);
	start(`
		<wic-roll id="unrestricted" counter="gold" min="1" max="2" float unique></wic-roll>
		<wic-roll id="different" counter="silver" min="0.5" max="1.5" unique different></wic-roll>
	`);
	for (const id of ['unrestricted', 'unrestricted', 'different', 'different']) click(id);
	const state = getWicState();
	const unrestricted = element('unrestricted');
	const different = element('different');
	expect(state.rolls.get(unrestricted)!.results).toEqual([1.25, 1.25]);
	expect(state.rolls.get(different)!.results).toEqual([0.75, 1.25]);
	expect(randomValues).toHaveBeenCalledTimes(5);
	expect(logs.mock.calls.map(([, change]) => change).filter(change => change?.state === 'generation')).toEqual([
		{ source: unrestricted, state: 'generation', value: 1.25 },
		{ source: unrestricted, state: 'generation', value: 1.25 },
		{ source: different, state: 'generation', value: 0.75 },
		{ source: different, state: 'generation', value: 1.25 },
	]);
	expect(errors).not.toHaveBeenCalled();
});

test('different rejects distinct floating candidates that round to the preceding result', () => {
	candidates.push(0, candidateCount / 4, candidateCount / 2);
	start('<wic-roll id="roll" counter="gold" min="1" max="1.0000000000000004" different></wic-roll>');
	click('roll');
	click('roll');
	expect(getWicState().rolls.get(element('roll'))!.results).toEqual([1, 1.0000000000000002]);
	expect(randomValues).toHaveBeenCalledTimes(3);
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
	['a missing bound', 'counter="gold" max="6"'],
	['a nonnumeric bound', 'counter="gold" min="1 + 1" max="6"'],
	['a nonfinite bound', 'counter="gold" min="1" max="Infinity"'],
	['an inverted interval', 'counter="gold" min="6" max="1"'],
	['equal integer bounds', 'counter="gold" min="3" max="3"'],
	['equal floating-point bounds', 'counter="gold" min="1.5" max="1.5" float'],
])('applies .error and ignores clicks for %s', (_description, settings) => {
	start(`
		<template id="my-choice" selectable><p? for="body"></p?></template>
		<my-choice id="parent">
			<r! for="body"><wic-roll id="roll" ${settings}><span id="target">Roll</span></wic-roll></r!>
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

test.each([
	{ name: 'integer tally only', attributes: 'min="1" max="2" tallies="hits"', tally: 1, gold: 0 },
	{ name: 'blank optional counter', attributes: 'min="1" max="2" counter=" " tallies="hits"', tally: 1, gold: 0 },
	{ name: 'invalid counter and valid tally', attributes: `min="1" max="2" counter="'bad'" tallies="hits"`,
		tally: 1, gold: 0, badCounter: true },
	{ name: 'invalid counter without tally', attributes: `min="1" max="2" counter="'bad'"`,
		tally: 0, gold: 0, badCounter: true },
	{ name: 'multiple counter labels', attributes: 'min="1" max="2" counter="gold silver"',
		tally: 0, gold: 0, badCounter: 'gold silver' },
	{ name: 'integer counter only', attributes: 'min="1" max="2" counter="gold"', tally: 0, gold: 1 },
	{ name: 'no outputs', attributes: 'min="1" max="2"', tally: 0, gold: 0 },
	{ name: 'no valid tally', attributes: 'min="1" max="2" tallies="bad-name"', tally: 0, gold: 0 },
	{ name: 'float without outputs', attributes: 'min="1" max="2" float', tally: 0, gold: 0 },
	{ name: 'float with invalid counter', attributes: `min="1" max="2" float counter="'bad'"`,
		tally: 0, gold: 0, badCounter: true },
	{ name: 'float without counter', attributes: 'min="1" max="2" float tallies="hits"', tally: 0, gold: 0 },
	{ name: 'fractional bound without counter', attributes: 'min="1.5" max="2.5" tallies="hits"',
		tally: 0, gold: 0 },
	{ name: 'float with counter', attributes: 'min="1" max="2" float counter="gold" tallies="hits"',
		tally: 0, gold: 1 },
	{ name: 'fractional bound with counter', attributes: 'min="1.5" max="2.5" counter="gold" tallies="hits"',
		tally: 0, gold: 1.5 },
])('accepts optional roll outputs for $name', ({ attributes, tally, gold, badCounter }) => {
	candidates.push(0);
	start(`<wic-roll id="roll" ${attributes}></wic-roll>`);
	expect(element('roll').classList.contains('error')).toBe(false);
	click('roll');
	const state = getWicState();
	expect(randomValues).toHaveBeenCalledTimes(1);
	expect(state.readTallyCount('hits', 1)).toBe(tally);
	expect(state.readCounterTotal('gold')).toBe(gold);
	if (badCounter) expect(errors).toHaveBeenCalledWith(expect.objectContaining({
		source: element('roll'), attributeName: 'counter', attributeValue: badCounter === true ? "'bad'" : badCounter,
	}));
});

test('publishes each considered position independently of its counter, including restored equal results', () => {
	using playback = spyOn(showAnimations, 'playShowAnimation');
	candidates.push(0, 0, 1);
	start(`
		<template id="my-choice" selectable></template>
		<my-choice force-select="true" contributions="gold += 20"></my-choice>
		<my-choice id="reduce" contributions="adjustment += -1"></my-choice>
		<wic-roll id="roll" min="1" max="2" counter="gold" limit="2 + adjustment"></wic-roll>
		<wic-show id="result" for="roll" animate></wic-show><wic-show id="total" expression="gold"></wic-show>
		<wic-reset id="reset-roll" selector="#roll"></wic-reset>
	`);
	const result = element('result');
	const state = getWicState();
	const roll = state.rolls.get(element('roll'))!;
	expect(result.textContent).toBe('');
	expect(element('total').textContent).toBe('20');
	clickAndSynchronize('roll');
	clickAndSynchronize('roll');
	expect(playback).toHaveBeenCalledTimes(2);
	expect(playback.mock.calls.map(([, target, properties]) => [target, properties])).toEqual(
		Array(2).fill([result, expect.objectContaining({ '--wic-current-number': '1' })]),
	);
	for (const positions of [[0], [0, 1]]) {
		clickAndSynchronize('reduce');
		expect(roll.consideredResultPositions).toEqual(positions);
		expect(playback).toHaveBeenCalledTimes(2);
		expect(state.showAnimations.get(result)?.properties).toEqual(showAnimations.showAnimationProperties(1, 1));
	}
	expect(result.textContent).toBe('1');
	expect(element('total').textContent).toBe('21');
	clickAndSynchronize('reset-roll');
	expect(result.textContent).toBe('');
	expect(playback).toHaveBeenCalledTimes(2);
	expect(state.showAnimations.get(result)?.properties).toBeUndefined();
	expect(element('total').textContent).toBe('20');
	clickAndSynchronize('roll');
	expect(result.textContent).toBe('2');
	expect(playback).toHaveBeenCalledTimes(3);
	expect(playback.mock.calls[2]?.[2]).toEqual(expect.objectContaining({ '--wic-current-number': '2' }));
	expect(element('total').textContent).toBe('22');
	expect(errors).not.toHaveBeenCalled();
});

test('shows saved re-roll results silently and plays only the last result generated when the limit increases', () => {
	using playback = spyOn(showAnimations, 'playShowAnimation');
	candidates.push(1, 4, 3, 2, 3);
	start(`
		<template id="my-choice" selectable></template>
		<my-choice id="reduce"></my-choice>
		<wic-roll id="roll" min="1" max="6" counter="gold" limit="selected('reduce') ? 1 : 3"></wic-roll>
		<wic-reroll id="reroll" for="roll"></wic-reroll>
		<wic-show id="result" for="roll" animate></wic-show>
		<wic-show id="total" expression="gold"></wic-show><wic-show id="skips" for="reroll"></wic-show>
	`);
	const state = getWicState();
	const roll = state.rolls.get(element('roll'))!;
	const result = element('result');
	function expectResult(previous: number, current: number, plays: number): void {
		expect(result.textContent).toBe(String(current));
		expect(element('total').textContent).toBe(String(current));
		const properties = showAnimations.showAnimationProperties(previous, current);
		expect(state.showAnimations.get(result)?.properties).toEqual(properties);
		expect(playback).toHaveBeenCalledTimes(plays);
	}

	for (let index = 0; index < 3; index++) clickAndSynchronize('roll');
	expect(roll.results).toEqual([2, 5, 4]);
	expectResult(5, 4, 3);
	clickAndSynchronize('reduce');
	expect(roll.consideredResultPositions).toEqual([0]);
	expectResult(4, 2, 3);
	clickAndSynchronize('reroll');
	expect(roll.consideredResultPositions).toEqual([1]);
	expect(element('skips').textContent).toBe('1');
	expectResult(2, 5, 3);
	clickAndSynchronize('reroll');
	expect(roll.consideredResultPositions).toEqual([2]);
	expect(element('skips').textContent).toBe('2');
	expectResult(5, 4, 3);
	expect(randomValues).toHaveBeenCalledTimes(3);

	// WIC generates two results together. Only the final four reaches the wic-show, even though it already shows four.
	clickAndSynchronize('reduce');
	expect(roll.results).toEqual([2, 5, 4, 3, 4]);
	expect(roll.consideredResultPositions).toEqual([2, 3, 4]);
	expectResult(4, 4, 4);
	expect(randomValues).toHaveBeenCalledTimes(5);
	expect(errors).not.toHaveBeenCalled();
});

test.each([false, true])('ignores floating-point tallies locally and saves them for copies (keep: %j)', keep => {
	candidates.push(0, 0, 0);
	start(`
		<wic-roll id="float" min="1" max="2" counter="gold" float
			tallies="{missing:tallies}; bad-name; invalid: 1 +"></wic-roll>
		<wic-roll id="fraction" min="1.5" max="2" counter="gold" tallies="{@rules:list}"></wic-roll>
		<section id="area" scope>
			<wic-clipboard id="@rules" list="@hits: 1"></wic-clipboard>
			<wic-roll id="integer" min="1" max="2" tallies="{fraction:tallies}"></wic-roll>
		</section>
	`, keep);
	const state = getWicState();
	for (const id of ['float', 'fraction']) {
		const source = element(id);
		expect(source.hasAttribute('tallies')).toBe(false);
		expect(source.matches('.error')).toBe(false);
		expect(state.rolls.get(source)!.tallies).toHaveLength(0);
		click(id);
	}
	expect(state.readCounterTotal('gold')).toBe(2.5);
	expect(element('integer').getAttribute('tallies')).toBe(keep ? 'areahits: 1' : null);
	click('integer');
	expect(state.readTallyCount('areahits', 1)).toBe(1);
	expect(errors).not.toHaveBeenCalled();
});

test.each([false, true])('resolves scoped tally copies and isolates invalid list items (retention: %j)', keep => {
	candidates.push(0, 1, 2);
	const authored = '{rules:list}; {missing:list}; @after';
	start(`
		<wic-clipboard id="rules" list="@all; @recent: 1; @recent: 2; @recent: ; bad-name; round; true; @post: 1"></wic-clipboard>
		<section id="area" scope>
			<wic-roll id="roll" min="1" max="6" tallies="${authored}"></wic-roll>
		</section>
	`, keep);
	const roll = element('roll');
	expect(roll.matches('.error')).toBe(false);
	expect(roll.getAttribute('tallies')).toBe(keep ? 'areaall; arearecent: 2; areapost: 1; areaafter' : null);
	for (const id of ['roll', 'roll', 'roll']) click(id);
	const state = getWicState();
	const counts = (label: string) => [1, 2, 3].map(value => state.readTallyCount(`area${label}`, value));
	expect(counts('all')).toEqual([1, 1, 1]);
	expect(counts('recent')).toEqual([0, 1, 1]);
	expect(counts('post')).toEqual([0, 0, 1]);
	expect(counts('after')).toEqual([1, 1, 1]);
	expect(errors).toHaveBeenCalledWith(expect.objectContaining({
		source: roll, attributeName: 'tallies', attributeValue: authored,
	}));
	expect(randomValues).toHaveBeenCalledTimes(3);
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
	// Leave thawing pending for the wic-roll's delegated click handler to settle.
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

test('resets a frozen wic-roll to its initial state and discards the results behind its cap', () => {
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

test.each(['connected', 'detached'])('withdraws the wic-roll contribution when WIC removes a %s clone', attachment => {
	candidates.push(1, 4, 3);
	start(`
		<template id="roll-card">
			<wic-roll id="roll" counter="gold" min="1" max="6" limit="2" tallies="hits"></wic-roll>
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
	expect(getWicState().readTallyCount('hits', 2)).toBe(1);
	expect(getWicState().readTallyCount('hits', 5)).toBe(1);
	click('remove');
	expect(element('display').textContent).toBe('0');
	const state = getWicState();
	expect(state.readTallyCount('hits', 2)).toBe(0);
	expect(state.readTallyCount('hits', 5)).toBe(0);
	expect(state.preparedElements.has(oldRoll)).toBe(false);
	expect(state.rolls.has(oldRoll)).toBe(false);
	click('create');
	click('roll');
	expect(element('display').textContent).toBe('4');
	expect(state.readTallyCount('hits', 4)).toBe(1);
	expect(element('roll').classList.contains('locked')).toBe(false);
	expect(randomValues).toHaveBeenCalledTimes(3);
	expect(errors).not.toHaveBeenCalled();
});

test('cleans up a wic-roll owned by a removed independent picker', () => {
	candidates.push(0);
	start(`
		<template id="menu-source">
			<wic-roll id="roll" counter="gold" min="2" max="3" limit="1" tallies="hits"></wic-roll>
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
	expect(state.readTallyCount('hits', 2)).toBe(1);
	click('remove');
	expect(element('display').textContent).toBe('0');
	expect(state.readTallyCount('hits', 2)).toBe(0);
	expect(roll.isConnected).toBe(false);
	expect(state.rolls.has(roll)).toBe(false);
	expect(errors).not.toHaveBeenCalled();
});

test('copies limit and freeze expressions through a wic-roll to a preceding receiver', () => {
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

test('logs applied limit and contribution changes and every generation with the wic-roll source', () => {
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

test('preserves the saved results and skips and updates counters and tallies while both limits change', () => {
	using logs = spyOn(console, 'log').mockImplementation(() => {});
	setStateChangeLogging(true);
	candidates.push(1, 3, 2, 0, 5);
	start(`
		<template id="my-choice" selectable></template>
		<my-choice id="lower-limit" contributions="rollAdjustment += -1"></my-choice>
		<my-choice id="lower-reroll-limit" contributions="rerollAdjustment += -1"></my-choice>
		<my-choice id="shift-limits" contributions="rollAdjustment += 1; rerollAdjustment += -1"></my-choice>
		<my-choice id="zero" contributions="rollAdjustment += -3"></my-choice>
		<my-choice id="hold"></my-choice>
		<wic-reroll id="a" for="roll" contributions="gold += 10"></wic-reroll>
		<wic-roll id="roll" counter="gold" min="1" max="6" limit="3 + rollAdjustment"
			reroll-limit="2 + rerollAdjustment" freeze="selected('hold')" contributions="gold += 2"
			tallies="hits; recent: 2"></wic-roll>
		<wic-reroll id="b" for="roll" contributions="gold += 20"></wic-reroll>
		<wic-show id="display" expression="gold"></wic-show>
		<wic-show id="result" for="roll"></wic-show>
		<wic-show id="a-count" for="a"></wic-show><wic-show id="b-count" for="b"></wic-show>
	`);
	const state = getWicState();
	const roll = state.rolls.get(element('roll'))!;
	expect(element('result').textContent).toBe('');
	expect(element('a-count').textContent).toBe('0');
	expect(element('b-count').textContent).toBe('0');
	function expectOutputs(considered: readonly number[], counts: { a: number; b: number }): void {
		const total = (considered.at(-1) ?? 0) + 2 * considered.length + 10 * counts.a + 20 * counts.b;
		expect(element('display').textContent).toBe(String(total));
		expect(element('result').textContent).toBe(considered.length ? String(considered.at(-1)) : '');
		expect(element('a-count').textContent).toBe(String(counts.a));
		expect(element('b-count').textContent).toBe(String(counts.b));
		const recent = considered.slice(-2);
		for (let value = 1; value <= 6; value++) {
			expect(state.readTallyCount('hits', value)).toBe(considered.filter(result => result === value).length);
			expect(state.readTallyCount('recent', value)).toBe(recent.filter(result => result === value).length);
		}
	}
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
		{ actions: ['zero'], limits: [0, 1], clicks: [3, 2], results: [2, 4, 3, 1],
			skips: ['-', 'b', 'a', '-'], considered: [], counts: { a: 0, b: 0 } },
		{ actions: ['zero'], limits: [3, 1], clicks: [3, 2], results: [2, 4, 3, 1],
			skips: ['-', 'b', 'a', '-'], considered: [2, 3, 1], counts: { a: 0, b: 1 } },
	];
	for (const { actions, ...expected } of rows) {
		for (const id of actions) click(id);
		expect(history(roll)).toEqual(expected);
		expect(roll.consideredSkips).toBe(expected.counts.a + expected.counts.b);
		expectOutputs(expected.considered, expected.counts);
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
	expectOutputs([2, 3, 1], { a: 0, b: 1 });
	expect(randomValues).toHaveBeenCalledTimes(4);

	element('hold').click();
	click('roll');
	expect(history(roll)).toEqual({
		limits: [3, 2], clicks: [3, 2], results: [2, 4, 3, 1, 6], skips: ['-', 'b', 'a', '-', '-'],
		considered: [2, 1, 6], counts: { a: 1, b: 1 },
	});
	expectOutputs([2, 1, 6], { a: 1, b: 1 });
	for (const id of ['roll', 'a', 'b']) expect(element(id).matches('.locked:not(.frozen)')).toBe(true);
	expect(randomValues).toHaveBeenCalledTimes(5);
	expect(logs.mock.calls.map(([, change]) => change).filter(change => change?.state === 'generation')).toEqual(
		[2, 4, 3, 1, 6].map(value => ({ source: element('roll'), state: 'generation', value })),
	);
	expect(errors).not.toHaveBeenCalled();
});

test('updates live contribution amounts for held counts and applies new counts on thaw', () => {
	candidates.push(0, 1, 2, 3);
	start(`
		<template id="my-choice" selectable></template>
		<my-choice id="hold"></my-choice><my-choice id="lower"></my-choice>
		<my-choice id="bonus" contributions="bonus += 2"></my-choice>
		<wic-roll id="roll" counter="gold" min="1" max="6" limit="selected('lower') ? 1 : 2"
			freeze="selected('hold')" contributions="gold += bonus + 2"></wic-roll>
		<wic-reroll id="reroll" for="roll" contributions="gold += (bonus + 1) * 10"></wic-reroll>
		<wic-show id="display" expression="gold"></wic-show>
	`);
	for (const id of ['roll', 'roll', 'reroll']) click(id);
	const roll = getWicState().rolls.get(element('roll'))!;
	expect(element('display').textContent).toBe('17');
	click('hold');
	click('bonus');
	expect(element('display').textContent).toBe('41');
	click('lower');
	expect([roll.limit, roll.consideredResultPositions.length, roll.consideredSkips]).toEqual([2, 2, 1]);
	expect(element('display').textContent).toBe('41');
	click('hold');
	expect([roll.limit, roll.consideredResultPositions.length, roll.consideredSkips]).toEqual([1, 1, 0]);
	expect(element('display').textContent).toBe('5');
	click('lower');
	click('reroll');
	expect(history(roll).counts).toEqual({ reroll: 2 });
	expect(element('display').textContent).toBe('72');
	expect(randomValues).toHaveBeenCalledTimes(4);
	expect(errors).not.toHaveBeenCalled();
});

test('aggregates repeated results across wic-roll elements and retains the last valid reactive tally size', () => {
	candidates.push(1, 1, 2, 1, 2);
	const sizes = "stage == 0 ? 'bad' : stage == 1 ? 2 : stage == 2 ? -1 : stage == 3 ? 1.5 : " +
		"stage == 4 ? 'bad' : stage == 5 ? 0 : 1";
	start(`
		<wic-roll id="a" min="1" max="6" tallies="hits; recent1: 1; recent2: 2; dynamic: ${sizes}"></wic-roll>
		<wic-roll id="b" min="1" max="6" tallies="hits; recent1: 1; recent2: 2; dynamic: ${sizes}"></wic-roll>
		<wic-increment id="step" contributions="stage += 1"></wic-increment>
	`);
	for (const id of ['a', 'a', 'a', 'b', 'b']) click(id);
	const state = getWicState();
	const counts = (label: string) => [state.readTallyCount(label, 2), state.readTallyCount(label, 3)];
	const appliedSizes = () => ['a', 'b'].map(id =>
		state.rolls.get(element(id))!.tallies.find(tally => tally.label === 'dynamic')!.size,
	);
	expect(counts('hits')).toEqual([3, 2]);
	expect(counts('recent1')).toEqual([0, 2]);
	expect(counts('recent2')).toEqual([2, 2]);
	expect(counts('dynamic')).toEqual([3, 2]);
	expect(appliedSizes()).toEqual([null, null]);
	click('step');
	expect(counts('dynamic')).toEqual([2, 2]);
	expect(appliedSizes()).toEqual([2, 2]);
	for (let stage = 2; stage <= 4; stage++) {
		click('step');
		expect(counts('dynamic')).toEqual([2, 2]);
		expect(appliedSizes()).toEqual([2, 2]);
	}
	expect(errors).toHaveBeenCalledWith(expect.objectContaining({
		source: element('a'), attributeName: 'tallies',
		attributeValue: `hits; recent1: 1; recent2: 2; dynamic: ${sizes}`,
	}));
	click('step');
	expect(counts('dynamic')).toEqual([0, 0]);
	expect(appliedSizes()).toEqual([0, 0]);
	click('step');
	expect(counts('dynamic')).toEqual([0, 2]);
	expect(appliedSizes()).toEqual([1, 1]);
	expect(randomValues).toHaveBeenCalledTimes(5);
});

test('holds tally sizes and limits while frozen but updates a list reading a tally from another wic-roll', () => {
	candidates.push(0, 1, 2, 0, 0);
	start(`
		<template id="my-choice" selectable></template>
		<my-choice id="hold"></my-choice><my-choice id="small"></my-choice><my-choice id="lower"></my-choice>
		<wic-roll id="roll" counter="result" min="1" max="6" limit="selected('lower') ? 2 : 3"
			freeze="selected('hold')" tallies="held: selected('small') ? 1 : 3"
			contributions="gold += other[1]"></wic-roll>
		<wic-roll id="other" min="1" max="6" tallies="other"></wic-roll>
	`);
	for (const id of ['roll', 'roll', 'roll']) click(id);
	const state = getWicState();
	const held = () => [1, 2, 3].map(value => state.readTallyCount('held', value));
	expect(held()).toEqual([1, 1, 1]);
	click('hold');
	click('small');
	click('lower');
	expect(held()).toEqual([1, 1, 1]);
	click('other');
	expect(state.readCounterTotal('gold')).toBe(3);
	click('other');
	expect(state.readCounterTotal('gold')).toBe(6);
	expect(held()).toEqual([1, 1, 1]);
	click('hold');
	expect(held()).toEqual([0, 1, 0]);
	expect(state.readCounterTotal('gold')).toBe(4);
	expect(errors).not.toHaveBeenCalled();
});

test('consumes unique and different results only on generation across re-rolls, limits, freeze and reset', () => {
	using logs = spyOn(console, 'log').mockImplementation(() => {});
	setStateChangeLogging(true);
	// Rank selection gives the first pool in order [2, 4, 3, 1, 6, 5], then starts a new pool with 1.
	candidates.push(1, 3, 2, 0, 1, 0, 0, 0);
	start(`
		<template id="my-choice" selectable></template>
		<my-choice id="lower-limit" contributions="rollAdjustment += -1"></my-choice>
		<my-choice id="lower-reroll-limit" contributions="rerollAdjustment += -1"></my-choice>
		<my-choice id="hold"></my-choice>
		<wic-increment id="expand" contributions="rollAdjustment += 1"></wic-increment>
		<wic-roll id="roll" counter="gold" min="1" max="6" unique different tallies="hits"
			limit="3 + rollAdjustment" reroll-limit="2 + rerollAdjustment" freeze="selected('hold')"></wic-roll>
		<wic-reroll id="a" for="roll"></wic-reroll><wic-reroll id="b" for="roll"></wic-reroll>
		<wic-reset id="reset-roll" selector="#roll"></wic-reset>
	`);
	const state = getWicState();
	const rollElement = element('roll');
	const roll = state.rolls.get(rollElement)!;
	for (const id of ['roll', 'roll', 'roll', 'a']) click(id);
	expect(history(roll)).toEqual({
		limits: [3, 2], clicks: [3, 1], results: [2, 4, 3, 1], skips: ['-', '-', 'a', '-'],
		considered: [2, 4, 1], counts: { a: 1, b: 0 },
	});
	for (const id of ['lower-limit', 'b', 'lower-reroll-limit', 'lower-limit']) click(id);
	expect(history(roll)).toEqual({
		limits: [3, 1], clicks: [3, 2], results: [2, 4, 3, 1], skips: ['-', 'b', 'a', '-'],
		considered: [2, 3, 1], counts: { a: 0, b: 1 },
	});
	// B's re-roll and the changing limits use saved results without consuming another pool value.
	expect(randomValues).toHaveBeenCalledTimes(4);
	click('hold');
	click('lower-reroll-limit');
	for (const id of ['roll', 'a', 'b']) click(id);
	expect([roll.limit, roll.rerollLimit]).toEqual([3, 1]);
	expect(randomValues).toHaveBeenCalledTimes(4);
	click('hold');
	expect(history(roll)).toEqual({
		limits: [3, 2], clicks: [3, 2], results: [2, 4, 3, 1, 6], skips: ['-', 'b', 'a', '-', '-'],
		considered: [2, 1, 6], counts: { a: 1, b: 1 },
	});
	expect(randomValues).toHaveBeenCalledTimes(5);
	click('expand');
	expect(randomValues).toHaveBeenCalledTimes(5);
	click('roll');
	expect(history(roll).considered).toEqual([2, 1, 6, 5]);
	expect(roll.results).toEqual([2, 4, 3, 1, 6, 5]);
	expect([state.readTallyCount('hits', 3), state.readTallyCount('hits', 4)]).toEqual([0, 0]);
	click('expand');
	click('roll');
	expect(roll.results).toEqual([2, 4, 3, 1, 6, 5, 1]);
	expect(randomValues).toHaveBeenCalledTimes(7);
	click('reset-roll');
	expect(roll.results).toEqual([]);
	expect(state.readTallyCount('hits', 1)).toBe(0);
	click('roll');
	expect(roll.results).toEqual([1]);
	expect(state.readTallyCount('hits', 1)).toBe(1);
	expect(randomValues).toHaveBeenCalledTimes(8);
	expect(logs.mock.calls.map(([, change]) => change).filter(change => change?.state === 'generation')).toEqual(
		[2, 4, 3, 1, 6, 5, 1, 1].map(value => ({ source: rollElement, state: 'generation', value })),
	);
	expect(errors).not.toHaveBeenCalled();
});

test('starts a fresh unique pool when WIC removes and recreates a wic-roll clone', () => {
	candidates.push(0, 0, 0);
	start(`
		<template id="roll-card"><wic-roll id="roll" counter="gold" min="1" max="3" unique></wic-roll></template>
		<div id="slot"></div>
		<wic-cloner id="create" template="roll-card" location="#slot"></wic-cloner>
		<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
	`);
	for (const id of ['create', 'roll', 'roll']) click(id);
	const state = getWicState();
	const original = element('roll');
	expect(state.rolls.get(original)!.results).toEqual([1, 3]);
	click('remove');
	expect(state.rolls.has(original)).toBe(false);
	expect(state.readCounterTotal('gold')).toBe(0);
	click('create');
	const replacement = element('roll');
	expect(replacement).not.toBe(original);
	click('roll');
	expect(state.rolls.get(replacement)!.results).toEqual([1]);
	expect(randomValues).toHaveBeenCalledTimes(3);
	expect(errors).not.toHaveBeenCalled();
});

test.each(['#roll', ''])(
	'clears both unique and different generation history on reset with selector %j', selector => {
		candidates.push(0, 0, 0, 0);
		start(`
			<wic-roll id="roll" counter="gold" min="1" max="2" unique different></wic-roll>
			<wic-reset id="reset" selector="${selector}"></wic-reset>
		`);
		for (const id of ['roll', 'roll', 'roll']) click(id);
		const roll = getWicState().rolls.get(element('roll'))!;
		expect(roll.results).toEqual([1, 2, 1]);
		click('reset');
		expect(roll.results).toEqual([]);
		click('roll');
		expect(roll.results).toEqual([1]);
		expect(randomValues).toHaveBeenCalledTimes(4);
		expect(errors).not.toHaveBeenCalled();
	},
);

test('links only direct matches and generates once per participant despite repeated labels', () => {
	using logs = spyOn(console, 'log').mockImplementation(() => {});
	setStateChangeLogging(true);
	candidates.push(...Array<number>(11).fill(0));
	start(`
		<wic-roll id="a" counter="gold" min="1" max="2" link=" attack ; aim "></wic-roll>
		<wic-roll id="b" counter="gold" min="1" max="2" link="attack; damage"></wic-roll>
		<wic-roll id="c" counter="gold" min="1" max="2" link="damage"></wic-roll>
		<wic-roll id="d" counter="gold" min="1" max="2" link="attack; aim; attack"></wic-roll>
		<wic-roll id="upper" counter="gold" min="1" max="2" link="Attack"></wic-roll>
		<wic-roll id="empty" counter="gold" min="1" max="2" link=" ; "></wic-roll>
	`);
	const state = getWicState();
	const ids = ['a', 'b', 'c', 'd', 'upper', 'empty'];
	const rows = [
		{ action: 'a', participants: ['a', 'b', 'd'], clicks: [1, 1, 0, 1, 0, 0] },
		{ action: 'b', participants: ['a', 'b', 'c', 'd'], clicks: [2, 2, 1, 2, 0, 0] },
		{ action: 'c', participants: ['b', 'c'], clicks: [2, 3, 2, 2, 0, 0] },
		{ action: 'upper', participants: ['upper'], clicks: [2, 3, 2, 2, 1, 0] },
		{ action: 'empty', participants: ['empty'], clicks: [2, 3, 2, 2, 1, 1] },
	];
	for (const row of rows) {
		logs.mockClear();
		click(row.action);
		const rolls = ids.map(id => state.rolls.get(element(id))!);
		expect(rolls.map(roll => roll.rollClicks)).toEqual(row.clicks);
		for (const [index, roll] of rolls.entries()) {
			expect(roll.results).toEqual(Array<number>(row.clicks[index]!).fill(1));
			expect(roll.skips).toEqual(Array<undefined>(row.clicks[index]!).fill(undefined));
		}
		const generations = logs.mock.calls.map(([, change]) => change).filter(change => change?.state === 'generation');
		expect(generations).toHaveLength(row.participants.length);
		expect(generations).toEqual(expect.arrayContaining(row.participants.map(id => ({
			source: element(id), state: 'generation', value: 1,
		}))));
	}
	expect(state.readCounterTotal('gold')).toBe(6);
	expect(randomValues).toHaveBeenCalledTimes(11);
	expect(errors).not.toHaveBeenCalled();
});

test('links a later clone and a detached independent picker source, and excludes both after removal', () => {
	using logs = spyOn(console, 'log').mockImplementation(() => {});
	setStateChangeLogging(true);
	candidates.push(...Array<number>(7).fill(0));
	start(`
		<template id="clone-card">
			<wic-roll id="clone-roll" counter="gold" min="3" max="4" tallies="hits" link="team"></wic-roll>
		</template>
		<template id="private-source" selectable>
			<wic-roll id="private-roll" counter="gold" min="5" max="6" tallies="hits" link="team"></wic-roll>
		</template>
		<template id="picker-card">
			<wic-picker id="private-picker" template="private-source" independent></wic-picker>
		</template>
		<div id="slot"></div>
		<wic-cloner id="create-roll" template="clone-card" location="#slot"></wic-cloner>
		<wic-cloner-remover id="remove-roll" for="create-roll"></wic-cloner-remover>
		<wic-cloner id="create-picker" template="picker-card" location="#slot"></wic-cloner>
		<wic-cloner-remover id="remove-picker" for="create-picker"></wic-cloner-remover>
		<wic-roll id="trigger" counter="gold" min="1" max="2" tallies="hits" link="team"></wic-roll>
	`);
	const state = getWicState();
	const triggerElement = element('trigger');
	const trigger = state.rolls.get(triggerElement)!;
	click('trigger');
	expect(trigger.results).toEqual([1]);
	for (const id of ['create-roll', 'create-picker']) click(id);
	const cloneElement = element('clone-roll');
	const clone = state.rolls.get(cloneElement)!;
	const picker = state.pickers.entries.get(element('private-picker'))!;
	const expansion = picker.configuration.expansion!;
	const source = expansion.fragment.querySelector('private-source')!;
	const privateElement = expansion.fragment.querySelector('#private-roll')!;
	const privateRoll = state.rolls.get(privateElement)!;
	expect(privateElement.isConnected).toBe(false);

	// A rendered option is a display copy; clicking its wic-roll chooses the option without rolling.
	click('private-picker');
	synchronizeDisplayCopies(state);
	const optionRoll = element('private-picker').querySelector('wic-picker-options wic-roll') as HTMLElement;
	expect(optionRoll).not.toBeNull();
	expect(state.rolls.has(optionRoll)).toBe(false);
	optionRoll.click();
	flush();
	synchronizeDisplayCopies(state);
	expect(picker.assigned).toBe(source);
	const displayedRoll = element('private-picker').querySelector(':scope > private-source wic-roll')!;
	expect(displayedRoll).not.toBeNull();
	expect(state.rolls.has(displayedRoll)).toBe(false);
	expect(randomValues).toHaveBeenCalledTimes(1);

	click('trigger');
	expect([trigger.results, clone.results, privateRoll.results]).toEqual([[1, 1], [3], [5]]);
	expect([trigger.rollClicks, clone.rollClicks, privateRoll.rollClicks]).toEqual([2, 1, 1]);
	expect(state.readCounterTotal('gold')).toBe(9);
	expect([1, 3, 5].map(value => state.readTallyCount('hits', value))).toEqual([2, 1, 1]);
	expect(randomValues).toHaveBeenCalledTimes(4);

	click('remove-roll');
	expect(state.rolls.has(cloneElement)).toBe(false);
	expect(state.preparedElements.has(cloneElement)).toBe(false);
	expect(state.readCounterTotal('gold')).toBe(6);
	expect(state.readTallyCount('hits', 3)).toBe(0);
	click('trigger');
	expect([trigger.rollClicks, privateRoll.rollClicks]).toEqual([3, 2]);
	expect([trigger.results, privateRoll.results]).toEqual([[1, 1, 1], [5, 5]]);
	expect(state.readCounterTotal('gold')).toBe(6);
	expect([1, 3, 5].map(value => state.readTallyCount('hits', value))).toEqual([3, 0, 2]);
	expect(randomValues).toHaveBeenCalledTimes(6);

	click('remove-picker');
	expect(state.rolls.has(privateElement)).toBe(false);
	expect(state.preparedElements.has(privateElement)).toBe(false);
	expect(state.readCounterTotal('gold')).toBe(1);
	expect(state.readTallyCount('hits', 5)).toBe(0);
	click('trigger');
	expect(trigger.rollClicks).toBe(4);
	expect(trigger.results).toEqual([1, 1, 1, 1]);
	expect(state.rolls.size).toBe(1);
	expect(state.readCounterTotal('gold')).toBe(1);
	expect(state.readTallyCount('hits', 1)).toBe(4);
	expect(randomValues).toHaveBeenCalledTimes(7);
	const generations = logs.mock.calls.map(([, change]) => change).filter(change => change?.state === 'generation');
	expect(generations.filter(change => change.source === triggerElement)).toHaveLength(4);
	expect(generations.filter(change => change.source === cloneElement)).toHaveLength(1);
	expect(generations.filter(change => change.source === privateElement)).toHaveLength(2);
	expect(errors).not.toHaveBeenCalled();
});

test('keeps a shared picker source linked after its last picker is removed and reused', () => {
	candidates.push(...Array<number>(6).fill(0));
	start(`
		<template id="shared-source" selectable>
			<wic-roll id="shared-roll" counter="gold" min="3" max="4" tallies="hits" link="team"></wic-roll>
		</template>
		<template id="picker-card"><wic-picker id="shared-picker" template="shared-source"></wic-picker></template>
		<div id="slot"></div>
		<wic-cloner id="create-picker" template="picker-card" location="#slot"></wic-cloner>
		<wic-cloner-remover id="remove-picker" for="create-picker"></wic-cloner-remover>
		<wic-roll id="trigger" counter="gold" min="1" max="2" tallies="hits" link="team"></wic-roll>
	`);
	const state = getWicState();
	click('create-picker');
	const expansion = state.pickers.entries.get(element('shared-picker'))!.configuration.expansion!;
	const sharedElement = expansion.fragment.querySelector('#shared-roll')!;
	const shared = state.rolls.get(sharedElement)!;
	const trigger = state.rolls.get(element('trigger'))!;
	expect(sharedElement.isConnected).toBe(false);
	click('trigger');
	expect([trigger.rollClicks, shared.rollClicks]).toEqual([1, 1]);
	expect(state.readCounterTotal('gold')).toBe(4);
	click('remove-picker');
	expect(state.rolls.get(sharedElement)).toBe(shared);
	expect(state.preparedElements.has(sharedElement)).toBe(true);
	expect(state.readCounterTotal('gold')).toBe(4);
	expect(state.readTallyCount('hits', 3)).toBe(1);
	click('trigger');
	expect([trigger.results, shared.results]).toEqual([[1, 1], [3, 3]]);
	expect([trigger.rollClicks, shared.rollClicks]).toEqual([2, 2]);
	expect(state.readCounterTotal('gold')).toBe(4);
	expect(state.readTallyCount('hits', 3)).toBe(2);
	click('create-picker');
	expect(state.pickers.entries.get(element('shared-picker'))!.configuration.expansion).toBe(expansion);
	expect(state.rolls.size).toBe(2);
	click('trigger');
	expect([trigger.rollClicks, shared.rollClicks]).toEqual([3, 3]);
	expect(shared.results).toEqual([3, 3, 3]);
	expect(state.readCounterTotal('gold')).toBe(4);
	expect(state.readTallyCount('hits', 3)).toBe(3);
	expect(randomValues).toHaveBeenCalledTimes(6);
	expect(errors).not.toHaveBeenCalled();
});

test.each([false, true])('uses saved scoped copied link labels after DOM edits (retention: %j)', keep => {
	candidates.push(...Array<number>(10).fill(0));
	start(`
		<wic-clipboard id="rules" labels="@attack; common"></wic-clipboard>
		<section id="red" scope>
			<wic-roll id="red1" counter="gold" min="1" max="2" link="{rules:labels}"></wic-roll>
			<wic-roll id="red2" counter="gold" min="1" max="2" link="@attack"></wic-roll>
		</section>
		<section id="blue-team" scope>
			<wic-roll id="blue" counter="gold" min="1" max="2" link="{rules:labels}"></wic-roll>
		</section>
		<wic-roll id="case" counter="gold" min="1" max="2" link="Common"></wic-roll>
		<wic-roll id="empty" counter="gold" min="1" max="2" link=""></wic-roll>
	`, keep);
	const state = getWicState();
	const ids = ['red1', 'red2', 'blue', 'case', 'empty'];
	const clicks = () => ids.map(id => state.rolls.get(element(id))!.rollClicks);
	click('red1');
	expect(clicks()).toEqual([1, 1, 1, 0, 0]);
	element('red1').setAttribute('link', 'Common');
	element('red2').setAttribute('link', 'changed');
	element('blue').removeAttribute('link');
	click('red1');
	expect(clicks()).toEqual([2, 2, 2, 0, 0]);
	click('blue');
	expect(clicks()).toEqual([3, 2, 3, 0, 0]);
	click('case');
	click('empty');
	expect(clicks()).toEqual([3, 2, 3, 1, 1]);
	expect(randomValues).toHaveBeenCalledTimes(10);
	expect(errors).not.toHaveBeenCalled();
});

test('rejects a blocked clicked wic-roll and excludes blocked participants from an accepted action', () => {
	candidates.push(...Array<number>(5).fill(0));
	start(`
		<wic-roll id="start" counter="gold" min="1" max="2" link="team"></wic-roll>
		<wic-roll id="eligible" counter="gold" min="1" max="2" link="team"></wic-roll>
		<wic-roll id="invalid" min="1" max="1" link="team"></wic-roll>
		<wic-roll id="locked" counter="gold" min="1" max="2" lock="true" link="team"></wic-roll>
		<wic-roll id="frozen" counter="gold" min="1" max="2" freeze="true" link="team"></wic-roll>
		<wic-roll id="zero" counter="gold" min="1" max="2" limit="0" link="team"></wic-roll>
		<wic-roll id="cap" counter="gold" min="1" max="2" limit="1" link="team"></wic-roll>
	`);
	const state = getWicState();
	const ids = ['start', 'eligible', 'invalid', 'locked', 'frozen', 'zero', 'cap'];
	const clicks = () => ids.map(id => state.rolls.get(element(id))!.rollClicks);
	for (const id of ['invalid', 'locked', 'frozen', 'zero']) click(id);
	expect(clicks()).toEqual([0, 0, 0, 0, 0, 0, 0]);
	expect(randomValues).not.toHaveBeenCalled();
	click('start');
	expect(clicks()).toEqual([1, 1, 0, 0, 0, 0, 1]);
	expect(element('cap').matches('.locked')).toBe(true);
	click('cap');
	expect(clicks()).toEqual([1, 1, 0, 0, 0, 0, 1]);
	click('start');
	expect(clicks()).toEqual([2, 2, 0, 0, 0, 0, 1]);
	expect(randomValues).toHaveBeenCalledTimes(5);
	expect(element('invalid').matches('.error')).toBe(true);
	expect(element('locked').matches('.locked')).toBe(true);
	expect(element('frozen').matches('.frozen')).toBe(true);
	expect(errors).toHaveBeenCalledWith(expect.objectContaining({ source: element('invalid') }));
});

test('keeps linked pools independent and confines re-rolls and automatic generation to their owner', () => {
	using logs = spyOn(console, 'log').mockImplementation(() => {});
	setStateChangeLogging(true);
	candidates.push(...Array<number>(9).fill(0));
	start(`
		<template id="my-choice" selectable></template>
		<my-choice id="lower-limit" contributions="rollAdjustment += -1"></my-choice>
		<my-choice id="lower-reroll-limit" contributions="rerollAdjustment += -1"></my-choice>
		<my-choice id="grow"></my-choice>
		<wic-roll id="a" counter="gold" min="1" max="6" unique different link="team" tallies="hits"
			limit="3 + rollAdjustment" reroll-limit="2 + rerollAdjustment"></wic-roll>
		<wic-roll id="b" counter="gold" min="1" max="6" unique different link="team" tallies="hits"
			limit="selected('grow') ? 4 : 3"></wic-roll>
		<wic-reroll id="x" for="a"></wic-reroll><wic-reroll id="y" for="a"></wic-reroll>
	`);
	const state = getWicState();
	const aElement = element('a');
	const bElement = element('b');
	const a = state.rolls.get(aElement)!;
	const b = state.rolls.get(bElement)!;
	for (let index = 0; index < 3; index++) click('a');
	expect(a.results).toEqual([1, 6, 5]);
	expect(b.results).toEqual([1, 6, 5]);
	expect([a.rollClicks, b.rollClicks]).toEqual([3, 3]);
	click('x');
	expect(a.results).toEqual([1, 6, 5, 4]);
	expect(b.results).toEqual([1, 6, 5]);
	expect([a.rerollClicks, b.rerollClicks]).toEqual([1, 0]);
	for (const id of ['lower-limit', 'y', 'lower-reroll-limit', 'lower-limit']) click(id);
	expect(history(a)).toEqual({
		limits: [3, 1], clicks: [3, 2], results: [1, 6, 5, 4], skips: ['-', 'y', 'x', '-'],
		considered: [1, 5, 4], counts: { x: 0, y: 1 },
	});
	expect(b.results).toEqual([1, 6, 5]);
	expect(randomValues).toHaveBeenCalledTimes(7);
	click('lower-reroll-limit');
	expect(history(a)).toEqual({
		limits: [3, 2], clicks: [3, 2], results: [1, 6, 5, 4, 3], skips: ['-', 'y', 'x', '-', '-'],
		considered: [1, 4, 3], counts: { x: 1, y: 1 },
	});
	expect(b.results).toEqual([1, 6, 5]);
	expect([a.rollClicks, b.rollClicks]).toEqual([3, 3]);
	expect(randomValues).toHaveBeenCalledTimes(8);
	click('grow');
	click('b');
	expect(a.results).toEqual([1, 6, 5, 4, 3]);
	expect(b.results).toEqual([1, 6, 5, 4]);
	expect([a.rollClicks, b.rollClicks]).toEqual([3, 4]);
	expect(randomValues).toHaveBeenCalledTimes(9);
	const generations = logs.mock.calls.map(([, change]) => change).filter(change => change?.state === 'generation');
	expect(generations.filter(change => change.source === aElement).map(change => change.value)).toEqual([1, 6, 5, 4, 3]);
	expect(generations.filter(change => change.source === bElement).map(change => change.value)).toEqual([1, 6, 5, 4]);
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

test('validates wic-reroll result expressions reactively and targets the first occurrence only on an accepted click', () => {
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

test('holds each lock while frozen but validates the wic-reroll result and settles new locks before a thawed click', () => {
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

test('settles a new wic-reroll lock against a frozen wic-roll and holds it through later initialization until thaw', () => {
	candidates.push(0, 1);
	start(`
		<template id="hold-choice" selectable></template>
		<hold-choice id="hold"></hold-choice>
		<hold-choice id="release" contributions="keys += 1"></hold-choice>
		<template id="reroll-choice">
			<wic-reroll id="retry" for="die" lock="true"></wic-reroll>
			<wic-reroll id="other" for="die" lock="cost > keys"></wic-reroll>
			<wic-show id="status" expression="frozen('retry') + ':' + locked('retry') + ':' + locked('other')"></wic-show>
			<hold-choice force-select="true" contributions="cost += 1"></hold-choice>
		</template>
		<wic-roll id="die" freeze="selected('hold')" min="1" max="2" counter="gold"></wic-roll>
		<wic-reroll id="existing" for="die" lock="cost > keys"></wic-reroll>
		<wic-cloner id="clone" template="reroll-choice" location="#out"></wic-cloner>
		<wic-cloner id="another" template="hold-choice" location="#out"></wic-cloner>
		<div id="out"></div>
	`);
	for (const id of ['die', 'hold', 'clone']) click(id);
	const roll = getWicState().rolls.get(element('die'))!;
	const saved = history(roll);
	expect(element('status').textContent).toBe('true:true:true');
	expect(element('retry').matches('.frozen.locked')).toBe(true);
	expect(element('other').matches('.frozen.locked')).toBe(true);
	expect(element('existing').matches('.frozen:not(.locked)')).toBe(true);

	// The shared lock expression becomes false. Initializing another clone must leave both new locks held.
	for (const id of ['release', 'another', 'retry', 'other', 'existing']) click(id);
	expect(element('status').textContent).toBe('true:true:true');
	expect(element('other').matches('.frozen.locked')).toBe(true);
	expect(history(roll)).toEqual(saved);

	click('hold');
	expect(element('status').textContent).toBe('false:true:false');
	expect(element('retry').matches('.locked:not(.frozen)')).toBe(true);
	expect(element('other').matches('.locked, .frozen')).toBe(false);
	click('retry');
	expect(history(roll)).toEqual(saved);
	expect(randomValues).toHaveBeenCalledTimes(1);
	click('other');
	expect(roll.results).toEqual([1, 2]);
	expect(roll.consideredResultPositions).toEqual([1]);
	expect(errors).not.toHaveBeenCalled();
});

test('allows a wic-reroll without a result expression to skip a fractional result', () => {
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

test('releases unused wic-reroll clones but keeps a removed wic-reroll with a currently excluded skip', () => {
	candidates.push(0, 1);
	start(`
		<template id="my-choice" selectable></template>
		<template id="reroll-card">
			<wic-reroll id="reroll" for="roll" contributions="paid += price + 1"></wic-reroll>
		</template>
		<wic-roll id="roll" min="1" max="2" counter="gold" reroll-limit="1 - disabled"></wic-roll>
		<my-choice id="disable" contributions="disabled += 1; price += 2"></my-choice>
		<wic-cloner id="create" template="reroll-card" location="#slot"></wic-cloner>
		<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
		<div id="slot"></div>
	`);
	const state = getWicState();
	const roll = state.rolls.get(element('roll'))!;
	const uses = () => state.expressionReaders.readers.get(state.expressionContext)?.get('price + 1')?.uses ?? 0;
	for (const id of ['roll', 'create', 'reroll', 'disable', 'remove']) click(id);
	expect(roll.consideredSkips).toBe(0);
	expect(state.readCounterTotal('paid')).toBe(0);
	expect(uses()).toBe(1);

	// New controls with the same ID cannot own the skip recorded by the first control.
	for (let i = 0; i < 3; i++) {
		click('create');
		expect(uses()).toBe(2);
		click('remove');
		expect(uses()).toBe(1);
		expect(roll.rerolls.size).toBe(1);
	}
	click('disable');
	expect(roll.consideredSkips).toBe(1);
	expect(state.readCounterTotal('gold')).toBe(2);
	expect(state.readCounterTotal('paid')).toBe(1);
	expect(randomValues).toHaveBeenCalledTimes(2);
	expect(errors).not.toHaveBeenCalled();
});

test('keeps the skips and counts of a removed wic-reroll until the wic-roll resets', () => {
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

test('retains a removed wic-reroll\'s scoped copied list when a new control reuses its ID', () => {
	using logs = spyOn(console, 'log').mockImplementation(() => {});
	setStateChangeLogging(true);
	candidates.push(1, 3, 2, 0);
	start(`
		<template id="my-choice" selectable></template>
		<template id="reroll-card">
			<section id="scope" scope><wic-reroll id="reroll" for="roll" contributions="{rules:reward}"></wic-reroll></section>
		</template>
		<wic-clipboard id="rules" reward="gold += @bonus == 2 ? 'bad' : @bonus + 5"></wic-clipboard>
		<my-choice id="bonus" contributions="scopebonus += 1"></my-choice>
		<my-choice id="extra" contributions="scopebonus += 1"></my-choice>
		<my-choice id="disable"></my-choice>
		<wic-roll id="roll" counter="gold" min="1" max="6" limit="2"
			reroll-limit="selected('disable') ? 0 : 2"></wic-roll>
		<wic-cloner id="create" template="reroll-card" location="#slot"></wic-cloner>
		<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
		<div id="slot"></div><wic-show id="display" expression="gold"></wic-show>
	`);
	for (const id of ['roll', 'roll', 'create', 'reroll']) click(id);
	const state = getWicState();
	const roll = state.rolls.get(element('roll'))!;
	const original = element('reroll');
	const removed = roll.skips[1]!;
	expect(element('display').textContent).toBe('8');
	click('remove');
	expect(state.preparedElements.has(original)).toBe(false);
	expect(state.sources.has('reroll')).toBe(false);
	click('bonus');
	expect(element('display').textContent).toBe('9');
	expect(logs.mock.calls.map(([, change]) => change)).toContainEqual({
		source: original, state: 'contribution', label: 'gold', value: 6,
	});
	click('disable');
	expect(removed.count).toBe(0);
	expect(element('display').textContent).toBe('4');
	click('disable');
	expect(removed.count).toBe(1);
	expect(element('display').textContent).toBe('9');
	click('extra');
	expect(element('display').textContent).toBe('3');
	expect(errors).toHaveBeenCalledWith(expect.objectContaining({
		source: original, attributeName: 'contributions', attributeValue: '{rules:reward}',
		details: { label: 'gold', value: 'bad' },
	}));
	click('extra');
	click('create');
	const replacement = element('reroll');
	expect(replacement).not.toBe(original);
	click('reroll');
	const current = roll.skips[2]!;
	expect(current).not.toBe(removed);
	expect(current.configuration.element).toBe(replacement);
	expect([removed.count, current.count]).toEqual([1, 1]);
	expect(element('display').textContent).toBe('13');
	const amounts = [...state.contributions.get('gold')!].filter(([identity]) =>
		'configuration' in identity && identity.configuration.element === original
			|| 'configuration' in identity && identity.configuration.element === replacement,
	);
	expect(amounts.map(([, amount]) => amount)).toEqual([6, 6]);
	expect(randomValues).toHaveBeenCalledTimes(4);
});

test('unpairs surviving wic-reroll elements when WIC removes their wic-roll and keeps the pairing error on later result evaluations', () => {
	candidates.push(1, 3);
	start(`
		<template id="my-choice" selectable></template>
		<my-choice id="hold"></my-choice>
		<my-choice id="invalid"></my-choice>
		<template id="roll-card">
			<wic-roll id="roll" counter="gold" min="1" max="6" freeze="selected('hold')" limit="1"></wic-roll>
		</template>
		<template id="reroll-card">
			<wic-reroll id="reroll" for="roll" result="selected('invalid') ? '2' : 2" lock="true"></wic-reroll>
			<wic-reroll id="counted" for="roll"></wic-reroll><wic-show id="skip-count" for="counted"></wic-show>
		</template>
		<div id="slot"></div>
		<wic-cloner id="create-roll" template="roll-card" location="#slot"></wic-cloner>
		<wic-cloner id="create-reroll" template="reroll-card" location="#slot"></wic-cloner>
		<wic-cloner-remover id="remove-roll" for="create-roll"></wic-cloner-remover>
		<wic-show id="display" expression="gold"></wic-show>
	`);
	for (const id of ['create-roll', 'create-reroll', 'roll', 'counted', 'hold']) click(id);
	const roll = getWicState().rolls.get(element('roll'))!;
	const reroll = element('reroll');
	expect(reroll.matches('.frozen.locked:not(.error)')).toBe(true);
	expect(element('skip-count').textContent).toBe('1');
	click('remove-roll');
	expect(element('display').textContent).toBe('0');
	expect(element('skip-count').textContent).toBe('0');
	expect(element('skip-count').classList.contains('error')).toBe(false);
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
	expect(randomValues).toHaveBeenCalledTimes(2);
	expect(getWicState().rolls.get(element('roll'))?.rerolls.size).toBe(0);
});

test('pairs a wic-reroll by saved ID with a prepared wic-roll in a detached picker expansion', () => {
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
	// A document click can reach the original wic-roll after page code mounts the prepared element.
	document.body.append(original);
	click('roll');
	click('reroll');
	expect(history(roll).considered).toEqual([4]);
	expect(element('display').textContent).toBe('4');
	expect(errors).not.toHaveBeenCalled();
});

test.each([false, true])('captures bare roll animation and requires a visible original with retention %j', keep => {
	const warnings = spyOn(diagnostics, 'warn').mockImplementation(() => {});
	try {
		start(`
			<wic-roll id="roll" animate="hold" min="1" max="6"></wic-roll>
			<div style="display:none"><wic-show id="result" for="roll"></wic-show></div>
		`, keep);
		expect(element('roll').getAttribute('animate')).toBe(keep ? '' : null);
		expect(warnings).toHaveBeenCalledWith(expect.objectContaining({
			source: element('roll'), attributeName: 'animate', attributeValue: 'hold',
		}));
	} finally {
		warnings.mockRestore();
	}
	candidates.push(3);
	click('roll');
	expect(element('result').textContent).toBe('4');
	expect(getWicState().rollAnimation).toBeUndefined();
});

test('replacing the WIC lifetime cancels an animated roll after one actual draw', () => {
	candidates.push(0);
	start(`
		<wic-roll id="die" animate min="1" max="2" unique different></wic-roll>
		<wic-show for="die"></wic-show>
	`);
	const state = getWicState();
	const cancel = spyOn(globalThis, 'clearInterval');
	try {
		click('die');
		const timer = state.rollAnimation!.timer;
		expect(state.rolls.get(element('die'))!.results).toEqual([1]);
		expect(randomValues).toHaveBeenCalledTimes(1);
		removeElements(state, [element('die'), ...document.querySelectorAll('wic-show')]);
		initializeWicState(new Map(), false);
		expect(cancel).toHaveBeenCalledWith(timer);
		expect(getWicState().rollAnimation).toBeUndefined();
	} finally {
		cancel.mockRestore();
	}
});
