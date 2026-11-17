import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { flush } from '@solidjs/signals';
import { Window } from 'happy-dom';
import { diagnostics } from '../src/diagnostics.ts';
import { initializeClicks, initializeElements } from '../src/elements-initialization.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import type { PreparationBatch } from '../src/template-expansion.ts';
import { getWicState, initializeWicState } from '../src/wic-state.ts';

let window: Window;
let document: Document;
let batches: PreparationBatch[];

beforeEach(() => {
	window = new Window();
	document = window.document as unknown as Document;
	batches = [];
});

afterEach(async () => {
	for (const batch of batches) {
		for (const configuration of batch.wicElementsConfigurations.values()) configuration.disposeReactivity?.();
	}
	flush();
	await window.happyDOM.close();
});

function start(markup: string): void {
	document.body.innerHTML = markup;
	initializeWicState(discoverTemplates(document, false), false);
	const batch = initializeElements(document);
	batches.push(batch);
	initializeClicks(document, batch);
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
		<my-choice id="source" force-select="true" selected="gold += 5" freeze="gold == 5"
			colors="warm: gold == 5"></my-choice>
		<wic-counter id="total" expression="gold" colors="warm: gold == 5"></wic-counter>
	`);

	expect(element('observer').hidden).toBe(true);
	expect(element('observer').classList.contains('unselectable')).toBe(true);
	expect(element('source').classList.contains('selected')).toBe(true);
	expect(element('source').classList.contains('frozen')).toBe(true);
	expect(element('source').classList.contains('warm')).toBe(true);
	expect(element('total').textContent).toBe('5');
	expect(element('total').classList.contains('warm')).toBe(true);
	expect(getWicState().resetBaseline?.get(element('source'))?.state).toMatchObject({ selected: true, frozen: true });
});

test('uses prospective contributions for selectable and keeps exact-budget selections stable', () => {
	start(`
		<template id="my-choice"></template>
		<my-choice id="source" selected="gold += 5; __proto__ += 4"></my-choice>
		<my-choice id="spend" selectable="gold >= 0" selected="gold += -5"></my-choice>
		<wic-counter id="total" expression="gold + ':' + __proto__"></wic-counter>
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

test('holds frozen states and classes while updating hidden and selected contributions', () => {
	start(`
		<template id="my-choice"></template>
		<my-choice id="toggle" selected="bonus += 3"></my-choice>
		<my-choice id="release" selected="released += 1"></my-choice>
		<my-choice id="held" force-select="bonus == 0" lock="bonus > 0" selectable
			freeze="released == 0" hide="bonus > 0" selected="gold += bonus + 1" colors="warm: bonus == 0"></my-choice>
		<my-choice id="held-selectable" selectable freeze="released == 0"></my-choice>
		<wic-counter id="total" expression="gold + ':' + selectable('held-selectable')"></wic-counter>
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

test('updates each contribution independently and commits automatic selection with its contributions', () => {
	const errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	try {
		start(`
			<template id="my-choice"></template>
			<my-choice id="gate" selected="enabled += 1"></my-choice>
			<my-choice id="visibility" selected="invisible += 1"></my-choice>
			<my-choice id="bonus" selected="bonus += 1"></my-choice>
			<my-choice id="choice" force-select="enabled > 0" lock="enabled == 0" hide="invisible > 0"
				selected="gold += 2 + bonus; wood += 3"></my-choice>
			<wic-counter id="observer" expression="selected('choice') == (wood == 3) ? gold : selected('missing')"></wic-counter>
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

test('uses runtime fallbacks and evaluates only the branches an expression reads', () => {
	const errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	try {
		start(`
			<template id="my-choice"></template>
			<my-choice id="invalid" selectable="selected('missing')"></my-choice>
			<wic-counter id="short" expression="false &amp; selected('skipped')"></wic-counter>
			<wic-counter id="rounded" expression="floor(12.678, 2) + ceil(0.05, 1)"></wic-counter>
			<wic-counter id="bad" expression="round(1, -1)">old content</wic-counter>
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
		<my-choice id="toggle" selected="gold += 1"></my-choice>
		<my-choice id="held" freeze="gold > 0" colors="warm: gold == 0"></my-choice>
	`);
	expect(element('held').classList.contains('warm')).toBe(true);
	click('toggle');
	expect(element('held').classList.contains('frozen')).toBe(true);
	expect(element('held').classList.contains('warm')).toBe(true);
});

test('routes a descendant click to the first eligible instance even when it is locked', () => {
	start(`
		<template id="my-choice"><placeholder for="body"></placeholder></template>
		<my-choice id="parent" selectable>
			<replacement for="body">
				<my-choice id="inner" selectable lock="true">
					<replacement for="body"><span id="target"></span></replacement>
				</my-choice>
			</replacement>
		</my-choice>
	`);
	click('target');
	expect(element('inner').classList.contains('selected')).toBe(false);
	expect(element('parent').classList.contains('selected')).toBe(false);
});

test('a later batch shares counter totals and disposal withdraws contributions after overflow', () => {
	const errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	try {
		start(`
			<template id="my-choice"></template>
			<my-choice id="first" force-select="true" selected="gold += 1e308"></my-choice>
			<wic-counter id="total" expression="gold"></wic-counter>
		`);
		const later = document.createElement('my-choice');
		later.setAttribute('force-select', "selected('first')");
		later.setAttribute('selected', 'gold += 1e308');
		document.body.append(later);
		const batch = initializeElements(later);
		batches.push(batch);
		expect(element('total').textContent).toBe('Infinity');
		expect(errors.mock.calls).toHaveLength(1);

		batch.wicElementsConfigurations.get(later)?.disposeReactivity?.();
		later.remove();
		flush();
		expect(element('total').textContent).toBe('1e+308');
		expect(getWicState().resetBaseline?.size).toBe(1);
	} finally {
		errors.mockRestore();
	}
});
