import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { flush } from '@solidjs/signals';
import { Window } from 'happy-dom';
import { initializeClicks } from '../src/clicks.ts';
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
			<my-choice id="choice" contributions="gold += 5">
				<replacement for="body"><wic-reset><span id="reset-target">Reset</span></wic-reset></replacement>
			</my-choice>
			<wic-counter id="total" expression="gold"></wic-counter>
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

	test('a locked eligible choice prevents a click from reaching its reset ancestor', () => {
		start(`
			<template id="my-choice"></template>
			<my-choice id="choice" contributions="gold += 5"></my-choice>
			<wic-reset><my-choice id="locked" selectable lock="true"></my-choice></wic-reset>
			<wic-counter id="total" expression="gold"></wic-counter>
		`);
		document.getElementById('choice')!.click();
		flush();
		document.getElementById('locked')!.click();
		flush();
		expect(document.getElementById('total')!.textContent).toBe('5');
		expect(document.getElementById('locked')!.classList.contains('selected')).toBe(false);
	});

	test('pausing blocks reset and choice clicks until activation completes', () => {
		start(`
			<template id="my-choice"></template>
			<my-choice id="choice" contributions="gold += 5"></my-choice>
			<wic-reset id="reset"></wic-reset>
			<wic-counter id="total" expression="gold"></wic-counter>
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
