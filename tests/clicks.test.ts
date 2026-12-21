import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { flush } from '@solidjs/signals';
import { Window } from 'happy-dom';
import { initializeClicks } from '../src/clicks.ts';
import { diagnostics } from '../src/diagnostics.ts';
import { initializeElements } from '../src/elements-initialization.ts';
import { activateReactivity, pauseReactivity } from '../src/reactivity.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import type { PreparationBatch } from '../src/template-expansion.ts';
import { initializeWicState } from '../src/wic-state.ts';

describe('initializeClicks', () => {
	let window: Window;
	let document: Document;
	let preparation: PreparationBatch;

	beforeEach(() => {
		window = new Window();
		document = window.document as unknown as Document;
	});

	afterEach(async () => {
		for (const configuration of preparation.wicElementsConfigurations.values()) configuration.disposeReactivity?.();
		flush();
		await window.happyDOM.close();
	});

	function start(markup: string): void {
		document.body.innerHTML = markup;
		initializeWicState(discoverTemplates(document, false), false);
		preparation = initializeElements(document);
		initializeClicks(document);
	}

	test('handles reset descendants inside a choice and installs only one listener', () => {
		start(`
			<template id="my-choice"><placeholder for="body"></placeholder></template>
			<my-choice id="choice" selectable contributions="gold += 5">
				<replacement for="body"><wic-reset><span id="reset-target">Reset</span></wic-reset></replacement>
			</my-choice>
			<wic-show id="total" expression="gold"></wic-show>
		`);
		initializeClicks(document);
		document.getElementById('choice')!.click();
		flush();
		expect(document.getElementById('total')!.textContent).toBe('5');

		document.getElementById('reset-target')!.click();
		expect(document.getElementById('total')!.textContent).toBe('0');
		expect(document.getElementById('choice')!.classList.contains('selected')).toBe(false);

		document.getElementById('choice')!.click();
		flush();
		expect(document.getElementById('total')!.textContent).toBe('5');
	});

	test.each(['selectable lock="true"', 'selectable="false"'])('a choice with %s takes the click before its reset ancestor',
		attributes => {
			start(`
				<template id="my-choice"></template>
				<my-choice id="choice" selectable contributions="gold += 5"></my-choice>
				<wic-reset><my-choice id="blocked" ${attributes}></my-choice></wic-reset>
				<wic-show id="total" expression="gold"></wic-show>
			`);
			document.getElementById('choice')!.click();
			flush();
			document.getElementById('blocked')!.click();
			flush();
			expect(document.getElementById('total')!.textContent).toBe('5');
			expect(document.getElementById('blocked')!.classList.contains('selected')).toBe(false);
		});

	test('an unavailable wic-reroll takes the click before an eligible choice ancestor', () => {
		using errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
		using random = spyOn(window.crypto, 'getRandomValues').mockImplementation(words => {
			(words as Uint32Array).fill(0);
			return words;
		});
		start(`
			<template id="my-choice" selectable><placeholder for="body"></placeholder></template>
			<wic-roll id="roll" counter="rolled" min="1" max="6"></wic-roll>
			<my-choice id="parent" contributions="gold += 5">
				<replacement for="body">
					<wic-reroll id="locked" for="roll"></wic-reroll>
					<wic-reroll id="unpaired"></wic-reroll>
					<wic-reroll id="invalid" for="roll" result="'1'"></wic-reroll>
					<wic-reroll id="unmatched" for="roll" result="9"></wic-reroll>
				</replacement>
			</my-choice>
			<wic-show id="total" expression="gold"></wic-show>
		`);
		for (const id of ['locked', 'unpaired', 'roll', 'invalid', 'unmatched']) {
			document.getElementById(id)!.click();
			flush();
			expect(document.getElementById('parent')!.classList.contains('selected')).toBe(false);
		}
		expect(document.getElementById('total')!.textContent).toBe('0');
		expect(random).toHaveBeenCalledTimes(1);
		expect(errors).toHaveBeenCalledTimes(2);
	});

	test.each([
		{ name: 'authored', template: '', instance: 'contributions="gold += 2"' },
		{ name: 'inherited', template: 'contributions="gold += 2"', instance: '' },
		{ name: 'empty', template: '', instance: 'contributions' },
		{ name: 'rejected', template: '', instance: 'contributions="gold +="' },
	])('routes clicks past a child with $name contributions and no selectable', ({ name, template, instance }) => {
		using errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
		start(`
			<template id="my-choice"><placeholder for="body"></placeholder></template>
			<template id="child-choice" ${template}><span id="target"></span></template>
			<my-choice id="parent" selectable contributions="gold += 5">
				<replacement for="body"><child-choice id="child" ${instance}></child-choice></replacement>
			</my-choice>
			<wic-show id="total" expression="gold"></wic-show>
			<wic-show id="selectability" expression="selectable('child')"></wic-show>
		`);
		document.getElementById('target')!.click();
		flush();
		expect(document.getElementById('parent')!.classList.contains('selected')).toBe(true);
		expect(document.getElementById('child')!.matches('.selected, .unselectable')).toBe(false);
		expect(document.getElementById('selectability')!.textContent).toBe('false');
		expect(document.getElementById('total')!.textContent).toBe('5');
		expect(errors).toHaveBeenCalledTimes(name === 'rejected' ? 1 : 0);
	});

	test.each([
		{ name: 'bare selectable', template: '', instance: 'selectable' },
		{ name: 'inherited selectable', template: 'selectable', instance: '' },
		{ name: 'rejected selectable', template: '', instance: 'selectable="gold >"' },
	])('uses saved $name after configuration cleanup', ({ name, template, instance }) => {
		using errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
		start(`
			<template id="my-choice" ${template}></template>
			<my-choice id="choice" ${instance}></my-choice>
			<wic-show id="selectability" expression="selectable('choice')"></wic-show>
		`);
		const choice = document.getElementById('choice')!;
		expect(choice.hasAttribute('selectable')).toBe(false);
		choice.click();
		flush();
		expect(choice.classList.contains('selected')).toBe(true);
		expect(document.getElementById('selectability')!.textContent).toBe('true');
		expect(errors).toHaveBeenCalledTimes(name === 'rejected selectable' ? 1 : 0);
	});

	test('pausing blocks reset and choice clicks until activation completes', () => {
		start(`
			<template id="my-choice"></template>
			<my-choice id="choice" selectable contributions="gold += 5"></my-choice>
			<wic-reset id="reset"></wic-reset>
			<wic-show id="total" expression="gold"></wic-show>
		`);
		document.getElementById('choice')!.click();
		flush();
		pauseReactivity();
		document.getElementById('reset')!.click();
		document.getElementById('choice')!.click();
		activateReactivity();
		expect(document.getElementById('total')!.textContent).toBe('5');

		document.getElementById('reset')!.click();
		expect(document.getElementById('total')!.textContent).toBe('0');
	});
});
