import { afterEach, beforeEach, expect, spyOn, test, type Mock } from 'bun:test';
import { flush } from '@solidjs/signals';
import { Window } from 'happy-dom';
import { initializeClicks } from '../src/clicks.ts';
import { removeElements } from '../src/cloning.ts';
import { diagnostics } from '../src/diagnostics.ts';
import * as displayCopies from '../src/display-copies.ts';
import { initializeElements } from '../src/elements-initialization.ts';
import * as picker from '../src/picker.ts';
import { settleReactivity } from '../src/reactivity.ts';
import * as showAnimations from '../src/show-animations.ts';
import * as summary from '../src/summary.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import { getWicState, initializeWicState, updateCounterContribution } from '../src/wic-state.ts';

let window: Window;
let document: Document;
let errors: Mock<typeof diagnostics.error>;
let started: boolean;

beforeEach(() => {
	window = new Window();
	document = window.document as unknown as Document;
	errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	started = false;
});

afterEach(async () => {
	if (started) {
		const state = getWicState();
		removeElements(state, [...document.body.children, ...state.clones.keys()]);
		flush();
	}
	errors.mockRestore();
	await window.happyDOM.close();
});

function start(shows: string, pickerMarkup = ''): void {
	document.body.innerHTML = `
		<template id="counter-source"></template>
		<template id="source-card">${shows}</template>
		<template id="host-card"><wic-summary id="inner" selector="#source"></wic-summary>${pickerMarkup}</template>
		<counter-source id="contributor"></counter-source>
		<source-card id="source" force-select="true"></source-card>
		<host-card id="host" force-select="true"></host-card>
		<wic-summary id="summary" selector="#source"></wic-summary>
		<wic-summary id="outer" selector="#host"></wic-summary>
	`;
	initializeWicState(discoverTemplates(document, false), false);
	started = true;
	initializeElements(document);
	initializeClicks(document);
}

function element(id: string): HTMLElement {
	const result = document.getElementById(id);
	if (!result) throw new Error(`Missing element #${id}.`);
	return result;
}

function showCopies(id: string): HTMLElement[] {
	return ['summary', 'inner', 'outer__inner'].map(prefix => element(`${prefix}__${id}`));
}

function contribute(label: string, value: number): void {
	const state = getWicState();
	const contributor = state.preparedElements.get(element('contributor'));
	if (!contributor || contributor === 'other') throw new Error('Expected a prepared contributor.');
	updateCounterContribution(state, contributor, label, value);
}

test('delivers an animation-only assignment after settling without replanning copies', async () => {
	start('<wic-show id="result" expression="mode == 0 ? 1 : \'1\'" animate></wic-show>');
	const state = getWicState();
	displayCopies.synchronizeDisplayCopies(state);
	await Promise.resolve();
	const result = element('result');
	const copies = showCopies('result');
	const configuration = state.preparedElements.get(result);
	if (typeof configuration !== 'object' || configuration.kind !== 'show') throw new Error('Expected a prepared show.');
	const text = result.firstChild;
	using playback = spyOn(showAnimations, 'playShowAnimation').mockImplementation(() => {});
	using summaryPlans = spyOn(summary, 'planSummaryCopies');
	using pickerPlans = spyOn(picker, 'planPickerCopies');

	contribute('mode', 1);
	expect(configuration.value).toBe(1);
	settleReactivity(state);
	expect(configuration.value).toBe('1');
	expect(result.firstChild).toBe(text);
	expect(result.textContent).toBe('1');
	expect(state.clicksEnabled).toBe(true);
	expect(playback).not.toHaveBeenCalled();
	await Promise.resolve();

	const targets = [result, ...copies];
	expect(playback).toHaveBeenCalledTimes(targets.length);
	expect(playback.mock.calls.map(([, target, properties]) => ({ target, properties }))).toEqual(
		expect.arrayContaining(targets.map(target => ({ target, properties: showAnimations.showAnimationProperties(1, '1') }))),
	);
	expect(showCopies('result')).toEqual(copies);
	expect(summaryPlans).not.toHaveBeenCalled();
	expect(pickerPlans).not.toHaveBeenCalled();
	expect(errors).not.toHaveBeenCalled();
});

test('rebuilds copies with fresh playback and restores only unrelated playback', async () => {
	start(`
		<wic-show id="changed" expression="value" animate></wic-show>
		<wic-show id="unrelated" expression="other" animate></wic-show>
	`);
	const state = getWicState();
	// Both displays receive an assignment before only one of them changes again.
	contribute('value', 1);
	contribute('other', 1);
	settleReactivity(state);
	displayCopies.synchronizeDisplayCopies(state);
	await Promise.resolve();
	const previousChanged = showCopies('changed');
	const previousUnrelated = showCopies('unrelated');
	using playback = spyOn(showAnimations, 'playShowAnimation');
	using restoration = spyOn(showAnimations, 'restoreShowAnimation');

	contribute('value', 2);
	settleReactivity(state);
	displayCopies.synchronizeDisplayCopies(state);
	const changed = showCopies('changed');
	const unrelated = showCopies('unrelated');
	for (const [index, copy] of changed.entries()) expect(copy).not.toBe(previousChanged[index]);
	for (const [index, copy] of unrelated.entries()) expect(copy).not.toBe(previousUnrelated[index]);

	const targets = [element('changed'), ...changed];
	expect(playback).toHaveBeenCalledTimes(targets.length);
	expect(playback.mock.calls.map(([, target, properties]) => ({ target, properties }))).toEqual(
		expect.arrayContaining(targets.map(target => ({ target, properties: showAnimations.showAnimationProperties(1, 2) }))),
	);
	expect(restoration).toHaveBeenCalledTimes(unrelated.length);
	expect(restoration.mock.calls.map(([, target]) => target)).toEqual(expect.arrayContaining(unrelated));
	expect(errors).not.toHaveBeenCalled();
});

test('releases a rejected mirror and its missing display in an enclosing mirror', () => {
	start('<wic-show id="result" expression="value" animate></wic-show>');
	const state = getWicState();
	contribute('value', 1);
	settleReactivity(state);
	displayCopies.synchronizeDisplayCopies(state);
	const original = element('result');
	const previous = showCopies('result');
	using restoration = spyOn(showAnimations, 'restoreShowAnimation');

	// Only the inner mirror collides. Its enclosing mirror still mounts, now without the nested display.
	const collision = document.createElement('div');
	collision.id = 'inner__marker';
	document.body.append(collision);
	const marker = document.createElement('span');
	marker.id = 'marker';
	element('source').append(marker);
	displayCopies.synchronizeDisplayCopies(state);

	expect(errors).toHaveBeenCalledTimes(1);
	expect(errors).toHaveBeenCalledWith(expect.objectContaining({ source: element('inner'), reason: 'Duplicate mirror ID.' }));
	expect(element('outer__inner').children.length).toBe(0);
	expect(state.displayCopies.showsByOriginal.get(original)?.size).toBe(1);
	expect(state.displayCopies.restores.size).toBe(0);
	for (const copy of previous) {
		expect(state.displayCopies.copiedShows.has(copy)).toBe(false);
		expect(state.showAnimations.has(copy)).toBe(false);
	}
	expect(restoration).toHaveBeenCalledTimes(1);
	expect(restoration.mock.calls[0]?.[1]).toBe(element('summary__result'));

	// Both returning copies start at the current value, without the withdrawn displays' previous values.
	collision.remove();
	displayCopies.synchronizeDisplayCopies(state);
	for (const copy of [element('inner__result'), element('outer__inner__result')]) {
		expect(state.showAnimations.get(copy)?.properties).toEqual(showAnimations.showAnimationProperties(1, 1));
	}
});

test('updates a filled picker and its mirror after its source leaves all observed roots', () => {
	start(
		'<wic-show id="result" expression="value" animate></wic-show>',
		'<wic-picker id="slot" selector="#source"></wic-picker>',
	);
	const state = getWicState();
	element('slot').click();
	displayCopies.synchronizeDisplayCopies(state);
	element('slot__source').click();
	displayCopies.synchronizeDisplayCopies(state);

	// Drain the removal mutation first. The next assignment cannot reach the picker through an observer.
	const source = element('source');
	source.remove();
	displayCopies.synchronizeDisplayCopies(state);
	expect(element('slot__result').textContent).toBe('0');
	contribute('value', 1);
	settleReactivity(state);
	displayCopies.synchronizeDisplayCopies(state);
	document.body.append(source);

	for (const copy of [element('slot__result'), element('outer__slot__result')]) {
		expect(copy.textContent).toBe('1');
		expect(state.showAnimations.get(copy)?.properties).toEqual(showAnimations.showAnimationProperties(0, 1));
	}
	expect(errors).not.toHaveBeenCalled();
});
