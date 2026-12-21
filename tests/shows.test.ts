import { afterEach, beforeEach, expect, spyOn, test, type Mock } from 'bun:test';
import { flush } from '@solidjs/signals';
import { Window } from 'happy-dom';
import { initializeClicks } from '../src/clicks.ts';
import { removeElements } from '../src/cloning.ts';
import { diagnostics } from '../src/diagnostics.ts';
import { synchronizeDisplayCopies } from '../src/display-copies.ts';
import { initializeElements } from '../src/elements-initialization.ts';
import { activateReactivity, pauseReactivity, settleReactivity } from '../src/reactivity.ts';
import * as showAnimations from '../src/show-animations.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import { getWicState, initializeWicState, updateCounterContribution } from '../src/wic-state.ts';

let window: Window;
let document: Document;
let errors: Mock<typeof diagnostics.error>;
let warnings: Mock<typeof diagnostics.warn>;
let started: boolean;

beforeEach(() => {
	window = new Window();
	document = window.document as unknown as Document;
	errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	warnings = spyOn(diagnostics, 'warn').mockImplementation(() => {});
	started = false;
});

afterEach(async () => {
	if (started) {
		const state = getWicState();
		removeElements(state, [...document.body.children, ...state.clones.keys()]);
		flush();
	}
	errors.mockRestore();
	warnings.mockRestore();
	await window.happyDOM.close();
});

function start(markup: string, keepConfigurations = false): void {
	document.body.innerHTML = markup;
	initializeWicState(discoverTemplates(document, keepConfigurations), keepConfigurations);
	started = true;
	initializeElements(document);
	initializeClicks(document);
}

function element(id: string): HTMLElement {
	return document.getElementById(id)!;
}

function click(id: string): void {
	element(id).click();
	const state = getWicState();
	settleReactivity(state);
	synchronizeDisplayCopies(state);
}

function prepare(markup: string): void {
	const section = document.createElement('section');
	section.innerHTML = markup;
	document.body.append(section);
	initializeElements(section);
}

test.each([false, true])('selects the source, preserves copies and keeps colors independent (retention: %j)', keep => {
	using playback = spyOn(showAnimations, 'playShowAnimation').mockImplementation(() => {});
	start(`
		<template id="my-choice" selectable></template><template id="clone-choice"></template>
		<my-choice id="flag"></my-choice>
		<wic-show id="paired" for="increment" expression="{rules:expression}"
			colors="on: selected('flag')" animate="false"><wic-increment id="discarded"></wic-increment></wic-show>
		<wic-show id="bad-pair" for="missing" expression="{missing:expression}"
			colors="on: selected('flag')"></wic-show>
		<wic-show id="copied" expression="{paired:expression}"></wic-show>
		<wic-show id="blank-for" for="  " expression="3"></wic-show>
		<wic-show id="required" for="  "></wic-show>
		<wic-show id="absent"></wic-show>
		<wic-show id="empty-expression" for="" expression="  "></wic-show>
		<wic-show id="own-error" for="broken"></wic-show>
		<wic-increment id="increment"></wic-increment>
		<wic-cloner id="broken" template="clone-choice" location="#missing-location"></wic-cloner>
		<wic-clipboard id="rules" expression="20 + 2"></wic-clipboard>
	`, keep);
	const paired = element('paired');
	const bad = element('bad-pair');
	expect(paired.textContent).toBe('0');
	expect(element('copied').textContent).toBe('22');
	expect(element('blank-for').textContent).toBe('3');
	expect(element('required').matches('.error')).toBe(true);
	expect(element('absent').matches('.error')).toBe(true);
	expect(element('empty-expression').matches('.error')).toBe(true);
	expect(bad.matches('.error')).toBe(true);
	expect(bad.textContent).toBe('');
	expect(element('broken').matches('.error')).toBe(true);
	expect(element('own-error').matches('.error')).toBe(false);
	expect(element('own-error').textContent).toBe('0');
	expect(paired.hasAttribute('expression')).toBe(false);
	expect(bad.hasAttribute('expression')).toBe(false);
	expect(paired.getAttribute('for')).toBe(keep ? 'increment' : null);
	expect(paired.getAttribute('animate')).toBe(keep ? '' : null);
	expect(getWicState().sources.has('discarded')).toBe(false);
	expect(warnings).toHaveBeenCalledWith(expect.objectContaining({
		source: paired, attributeName: 'animate', attributeValue: 'false',
	}));
	const badDiagnostics = errors.mock.calls.filter(([diagnostic]) => diagnostic.source === bad);
	expect(badDiagnostics.map(([diagnostic]) => diagnostic.attributeName)).toEqual(['for']);
	expect(errors).toHaveBeenCalledWith(expect.objectContaining({ source: element('required'), attributeName: 'expression' }));
	expect(errors).toHaveBeenCalledWith(expect.objectContaining({ source: element('absent'), attributeName: 'expression' }));
	expect(errors).toHaveBeenCalledWith(expect.objectContaining({
		source: element('empty-expression'), attributeName: 'expression',
	}));
	click('flag');
	expect(paired.classList.contains('on')).toBe(true);
	expect(bad.classList.contains('on')).toBe(true);
	click('increment');
	expect(paired.textContent).toBe('1');
	expect(playback.mock.calls.map(([, target]) => target)).toEqual([paired]);
});

test('binds once by saved ID across later clone creation, edits and target removal', () => {
	start(`
		<template id="clone-choice"><wic-increment id="target"></wic-increment></template>
		<wic-show id="early" for="target" expression="999"></wic-show>
		<div id="slot"></div>
		<wic-cloner id="create" template="clone-choice" location="#slot"></wic-cloner>
		<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
	`);
	expect(element('early').matches('.error')).toBe(true);
	click('create');
	click('target');
	expect(element('early').textContent).toBe('');
	prepare('<wic-show id="bound" for="target"></wic-show>');
	const bound = element('bound');
	expect(bound.textContent).toBe('1');
	element('target').id = 'edited';
	click('edited');
	expect(bound.textContent).toBe('2');
	click('remove');
	expect(bound.textContent).toBe('');
	expect(bound.matches('.error')).toBe(true);
	expect(errors).toHaveBeenCalledWith(expect.objectContaining({ source: bound, attributeName: 'for' }));
	click('create');
	click('target');
	expect(bound.textContent).toBe('');
	expect(bound.matches('.error')).toBe(true);
	expect(element('early').textContent).toBe('');
	expect(element('early').matches('.error')).toBe(true);
});

test('follows increment counts through bounds, decrements, late pairing and reset', () => {
	using playback = spyOn(showAnimations, 'playShowAnimation').mockImplementation(() => {});
	start(`
		<template id="my-choice" selectable></template>
		<my-choice id="lower" contributions="adjustment += -2"></my-choice>
		<wic-show id="first" for="increment" animate></wic-show>
		<wic-increment id="increment" min="-2" max="3 + adjustment"></wic-increment>
		<wic-decrement id="decrement" for="increment"></wic-decrement>
		<wic-reset id="reset" selector="#increment"></wic-reset>
	`);
	expect(element('first').textContent).toBe('0');
	expect(playback).not.toHaveBeenCalled();
	for (const id of ['increment', 'increment', 'increment']) click(id);
	expect(element('first').textContent).toBe('3');
	playback.mockClear();
	prepare('<wic-show id="later" for="increment" animate></wic-show>');
	expect(element('later').textContent).toBe('3');
	expect(playback).not.toHaveBeenCalled();
	click('lower');
	expect(element('first').textContent).toBe('1');
	expect(element('later').textContent).toBe('1');
	for (const id of ['decrement', 'decrement', 'decrement']) click(id);
	expect(element('first').textContent).toBe('-2');
	expect(element('later').textContent).toBe('-2');
	playback.mockClear();
	click('decrement');
	expect(playback).not.toHaveBeenCalled();
	click('reset');
	expect(element('first').textContent).toBe('0');
	expect(element('later').textContent).toBe('0');
	expect(errors).not.toHaveBeenCalled();
});

test('counts detached retained clones and silences the new display while existing displays animate', () => {
	using playback = spyOn(showAnimations, 'playShowAnimation').mockImplementation(() => {});
	start(`
		<template id="clone-choice"><wic-show class="inside" for="create" animate></wic-show></template>
		<div id="slot"></div>
		<wic-show id="existing" for="create" animate></wic-show>
		<wic-cloner id="create" template="clone-choice" location="#slot"></wic-cloner>
		<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
		<wic-reset id="reset" selector="#create"></wic-reset>
	`);
	const existing = element('existing');
	expect(existing.textContent).toBe('0');
	click('create');
	const first = element('slot').firstElementChild!;
	const firstShow = first.querySelector('wic-show')!;
	expect(firstShow.textContent).toBe('1');
	expect(playback.mock.calls.map(([, target]) => target)).toEqual([existing]);
	first.remove();
	flush();
	expect(existing.textContent).toBe('1');
	playback.mockClear();
	click('create');
	const secondShow = element('slot').querySelector('wic-show')!;
	expect(existing.textContent).toBe('2');
	expect(firstShow.textContent).toBe('2');
	expect(secondShow.textContent).toBe('2');
	expect(playback.mock.calls.map(([, target]) => target)).toEqual(expect.arrayContaining([existing, firstShow]));
	expect(playback.mock.calls.map(([, target]) => target)).not.toContain(secondShow);
	playback.mockClear();
	click('remove');
	expect(existing.textContent).toBe('1');
	expect(firstShow.textContent).toBe('1');
	expect(playback.mock.calls.map(([, target]) => target)).not.toContain(secondShow);
	expect(getWicState().cloners.get(element('create'))!.roots.has(first)).toBe(true);
	playback.mockClear();
	click('reset');
	expect(existing.textContent).toBe('0');
	expect(playback.mock.calls.map(([, target]) => target)).toEqual([existing]);
	expect(getWicState().cloners.get(element('create'))!.roots.size).toBe(0);
	expect(errors).not.toHaveBeenCalled();
});

test('animates both expression error transitions using the assigned empty string', () => {
	using playback = spyOn(showAnimations, 'playShowAnimation').mockImplementation(() => {});
	start(`
		<template id="my-choice" selectable></template>
		<my-choice id="fail"></my-choice><my-choice id="advance"></my-choice>
		<wic-show id="result" animate
			expression="selected('fail') ? selected('missing') : selected('advance') ? 14 : 10"></wic-show>
	`);
	const result = element('result');
	expect(result.textContent).toBe('10');
	expect(playback).not.toHaveBeenCalled();
	click('fail');
	expect(result.textContent).toBe('');
	expect(result.matches('.error')).toBe(true);
	expect(playback.mock.calls.at(-1)?.[2]).toEqual({
		'--wic-previous-text': '"10"', '--wic-current-text': '""',
		'--wic-previous-number': '10', '--wic-current-number': '0',
	});
	click('advance');
	click('fail');
	expect(result.textContent).toBe('14');
	expect(result.matches('.error')).toBe(false);
	expect(playback).toHaveBeenCalledTimes(2);
	expect(playback.mock.calls.at(-1)?.[2]).toEqual({
		'--wic-previous-text': '""', '--wic-current-text': '"14"',
		'--wic-previous-number': '0', '--wic-current-number': '14',
	});
});

test('shares expression results and animates changed values, not unchanged restart results', () => {
	using playback = spyOn(showAnimations, 'playShowAnimation').mockImplementation(() => {});
	start(`
		<template id="my-choice"></template><my-choice id="source"></my-choice>
		<wic-show id="number" expression="gold" colors="positive: gold > 0" animate></wic-show>
		<wic-show id="shared-a" expression="gold > 0" animate></wic-show>
		<wic-show id="shared-b" expression="gold > 0" animate></wic-show>
		<wic-show id="single" expression="gold >= 1" animate></wic-show>
	`);
	const state = getWicState();
	const source = state.preparedElements.get(element('source'));
	if (!source || source === 'other') throw new Error('Expected a prepared source.');
	pauseReactivity();
	activateReactivity();
	expect(playback).not.toHaveBeenCalled();
	pauseReactivity();
	updateCounterContribution(state, source, 'gold', 1);
	activateReactivity();
	expect(playback.mock.calls.map(([, target]) => target.id).sort()).toEqual(['number', 'shared-a', 'shared-b', 'single']);
	playback.mockClear();
	pauseReactivity();
	updateCounterContribution(state, source, 'gold', 2);
	activateReactivity();
	expect(element('number').textContent).toBe('2');
	expect(element('shared-a').textContent).toBe('true');
	expect(element('shared-b').textContent).toBe('true');
	expect(element('single').textContent).toBe('true');
	expect(playback.mock.calls.map(([, target]) => target.id)).toEqual(['number']);
	playback.mockClear();
	updateCounterContribution(state, source, 'gold', 3);
	settleReactivity(state);
	synchronizeDisplayCopies(state);
	expect(element('number').textContent).toBe('3');
	expect(playback.mock.calls.map(([, target]) => target.id)).toEqual(['number']);
	expect(errors).not.toHaveBeenCalled();
});

test('supplies CSS strings and numbers from typed expression values', () => {
	using playback = spyOn(showAnimations, 'playShowAnimation').mockImplementation(() => {});
	start(`
		<wic-increment id="next" contributions="stage += 1"></wic-increment>
		<wic-show id="result" animate expression="stage == 0 ? -2.5 : stage == 1 ? 1 / 0 : stage == 2 ? -1 / 0 :
			stage == 3 ? 0 / 0 : stage == 4 ? '5' : true"></wic-show>
	`);
	expect(element('result').textContent).toBe('-2.5');
	const cases = [
		{ text: 'Infinity', previous: '"-2.5"', current: '"Infinity"', previousNumber: '-2.5', currentNumber: '2147483647' },
		{ text: '-Infinity', previous: '"Infinity"', current: '"-Infinity"', previousNumber: '2147483647',
			currentNumber: '-2147483648' },
		{ text: 'NaN', previous: '"-Infinity"', current: '"NaN"', previousNumber: '-2147483648', currentNumber: '0' },
		{ text: '5', previous: '"NaN"', current: '"5"', previousNumber: '0', currentNumber: '0' },
		{ text: 'true', previous: '"5"', current: '"true"', previousNumber: '0', currentNumber: '0' },
	];
	for (const [index, expected] of cases.entries()) {
		click('next');
		expect(element('result').textContent).toBe(expected.text);
		expect(playback).toHaveBeenCalledTimes(index + 1);
		expect(playback.mock.calls.at(-1)?.[2]).toEqual({
			'--wic-previous-text': expected.previous, '--wic-current-text': expected.current,
			'--wic-previous-number': expected.previousNumber, '--wic-current-number': expected.currentNumber,
		});
	}
	expect(errors).not.toHaveBeenCalled();
});
