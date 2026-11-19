import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { flush } from '@solidjs/signals';
import { Window } from 'happy-dom';
import { diagnostics } from '../src/diagnostics.ts';
import { initializeClicks, initializeElements } from '../src/elements-initialization.ts';
import { activateReactivity, pauseReactivity } from '../src/reactivity.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import type { PreparationBatch } from '../src/template-expansion.ts';
import { getWicState, initializeWicState } from '../src/wic-state.ts';

describe('initializeElements', () => {
	let window: Window;
	let document: Document;
	let errorSpy: Mock<typeof diagnostics.error>;

	beforeEach(() => {
		window = new Window();
		document = window.document as unknown as Document;
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(() => {});
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		await window.happyDOM.close();
	});

	test.each([false, true])('publishes configurations with keepConfigurations=%j', keepConfigurations => {
		document.body.innerHTML = `
			<template id="my-choice"></template>
			<section id="trip" scope>
				<my-choice id="choice" hide="copy('rules', 'expression-cost')"
					lock="[1]" selectable="" selected="invalid += [1]"></my-choice>
				<wic-clipboard id="rules" scope expression-cost="@cost + 2" expression-bad="[1]">
					<p id="@promoted" wic-dynamic="id">Rule notes</p>
				</wic-clipboard>
				<wic-counter expression="@cost"></wic-counter>
			</section>
		`;
		initializeWicState(discoverTemplates(document, keepConfigurations), keepConfigurations);
		const section = document.querySelector('section')!;
		const choice = document.getElementById('choice')!;
		const clipboard = document.querySelector<HTMLElement>('wic-clipboard')!;
		const child = document.getElementById('@promoted')!;
		const counter = document.querySelector('wic-counter')!;

		const { wicElementsConfigurations, wicElementsWithTargets } = initializeElements(document);

		const instance = wicElementsConfigurations.get(choice)!;
		const source = wicElementsConfigurations.get(clipboard)!.attributes;
		expect(wicElementsWithTargets.size).toBe(0);
		expect(instance.attributes.get('hide')).toMatchObject({
			originalValue: "copy('rules', 'expression-cost')", resolvedValue: '(_trip_cost + 2)',
		});
		expect(instance.attributes.get('lock')?.resolved).toBeNull();
		expect(instance.attributes.get('selectable')?.resolved).toBeNull();
		expect(instance.attributes.get('selected')?.resolvedValue).toBe('');
		expect(source.get('expression-cost')).toMatchObject({
			originalValue: '@cost + 2', resolvedValue: '@cost + 2',
		});
		expect(wicElementsConfigurations.get(counter)?.attributes.get('expression')?.resolvedValue).toBe('_trip_cost');

		// Publication distinguishes accepted receivers, reusable definitions, and rejected scalars.
		expect(choice.getAttribute('hide')).toBe(keepConfigurations ? '(_trip_cost + 2)' : null);
		expect(choice.getAttribute('lock')).toBeNull();
		expect(choice.getAttribute('selectable')).toBe(keepConfigurations ? '' : null);
		expect(choice.getAttribute('selected')).toBe(keepConfigurations ? '' : null);
		expect(choice.hasAttribute('freeze')).toBe(false);
		expect(choice.id).toBe('choice');
		expect(clipboard.getAttribute('expression-cost')).toBe(keepConfigurations ? '@cost + 2' : null);
		expect(clipboard.hasAttribute('expression-bad')).toBe(false);
		expect(counter.getAttribute('expression')).toBe(keepConfigurations ? '_trip_cost' : null);
		expect(errorSpy.mock.calls.map(([diagnostic]) => diagnostic.attributeName).sort()).toEqual([
			'expression-bad', 'lock', 'selected',
		]);

		// Clipboard cleanup preserves the child's scope substitution, identity and position.
		expect(child.id).toBe('_rules_promoted');
		expect(clipboard.isConnected).toBe(keepConfigurations);
		expect(child.parentElement).toBe(keepConfigurations ? clipboard : section);
		expect(Array.from(section.children)).toEqual([choice, keepConfigurations ? clipboard : child, counter]);
	});

	test('checks copy addresses during traversal and parses receiver expressions afterward', () => {
		document.body.innerHTML = `
			<template id="my-choice" selectable="true"></template>
			<section id="trip" scope>
				<my-choice id="@choice" hide="copy('later')" selectable="[1]"></my-choice>
				<a id="@link" wic-dynamic="id">Later sibling</a>
			</section>
		`;
		const choice = document.querySelector('my-choice')!;
		const link = document.querySelector('a')!;
		initializeWicState(discoverTemplates(document), false);

		const observations: string[][] = [];
		errorSpy.mockImplementation(({ attributeName }) => {
			observations.push([attributeName!, choice.id, link.id]);
		});
		const instance = initializeElements(document).wicElementsConfigurations.get(choice)!;

		expect(observations).toEqual([
			['hide', '_trip_choice', '@link'],
			['selectable', '_trip_choice', '_trip_link'],
		]);
		expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
			source: choice, attributeName: 'selectable', attributeValue: '[1]',
		}));
		expect(instance).toMatchObject({ kind: 'instance', selectablePresent: true });
		expect(instance.attributes.get('selectable')?.resolved).toBeNull();
	});

	test.each([false, true])('resolves forward controls with keepConfigurations=%j', keepConfigurations => {
		document.body.innerHTML = `
			<template id="Choice-Card">
				<span class="slot" data-place="expanded"></span>
			</template>
			<section id="trip" scope>
				<wic-cloner-remover for="@cloner"></wic-cloner-remover>
				<wic-cloner id="@cloner" template="Choice-Card" location=".slot"></wic-cloner>
				<wic-summary selector="choice-card"></wic-summary>
				<choice-card id="@card"></choice-card>
			</section>`;
		const templates = discoverTemplates(document, keepConfigurations);
		initializeWicState(templates, keepConfigurations);
		const remover = document.querySelector('wic-cloner-remover')!;
		const cloner = document.querySelector('wic-cloner')!;
		const summary = document.querySelector('wic-summary')!;

		const { wicElementsConfigurations, wicElementsWithTargets } = initializeElements(document);

		const clonerControl = wicElementsWithTargets.get(cloner);
		const removerControl = wicElementsWithTargets.get(remover);
		const summaryControl = wicElementsWithTargets.get(summary);
		expect(Array.from(wicElementsWithTargets.keys())).toEqual([remover, cloner, summary]);
		for (const [element, configuration] of wicElementsWithTargets) {
			expect(wicElementsConfigurations.get(element)).toBe(configuration);
		}
		expect(clonerControl?.kind === 'cloner' && clonerControl.locationTarget)
			.toBe(document.querySelector('[data-place="expanded"]')!);
		expect(removerControl?.kind === 'cloner-remover' && removerControl.cloner).toBe(cloner);
		const summarySources = summaryControl?.kind === 'summary' ? summaryControl.sources : [];
		expect(summarySources.map(source => source.id)).toEqual(['_trip_card']);
		expect(getWicState().preparedElements.get(summary)).toBe(summaryControl);
		expect(cloner.classList.contains('locked')).toBe(false);
		expect(cloner.getAttribute('template')).toBe(keepConfigurations ? 'Choice-Card' : null);
		expect(remover.getAttribute('for')).toBe(keepConfigurations ? '_trip_cloner' : null);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('uses saved cloner IDs and registered instances in later connected batches', () => {
		document.body.innerHTML = `
			<template id="my-choice"></template>
			<wic-cloner id="creator" template="my-choice" location=".target"></wic-cloner>
			<my-choice id="choice" class="target"></my-choice>`;
		initializeWicState(discoverTemplates(document, false), false);
		initializeElements(document);
		const creator = document.getElementById('creator')!;
		const choice = document.getElementById('choice')!;
		creator.id = 'edited';
		choice.id = 'edited-choice';
		const later = document.createElement('section');
		later.innerHTML = '<wic-cloner-remover for="creator"></wic-cloner-remover><wic-summary selector=".target"></wic-summary>';
		document.body.append(later);

		const { wicElementsWithTargets } = initializeElements(later);

		const remover = wicElementsWithTargets.get(later.querySelector('wic-cloner-remover')!);
		const summary = wicElementsWithTargets.get(later.querySelector('wic-summary')!);
		expect(remover?.kind === 'cloner-remover' && remover.cloner).toBe(creator);
		expect(summary?.kind === 'summary' && summary.sources).toEqual([choice]);
		expect(errorSpy).not.toHaveBeenCalled();

		creator.remove();
		const unpaired = document.createElement('wic-cloner-remover');
		unpaired.setAttribute('for', 'creator');
		document.body.append(unpaired);
		expect(initializeElements(unpaired).wicElementsWithTargets.get(unpaired))
			.toMatchObject({ kind: 'cloner-remover', cloner: null });
		expect(unpaired.classList.contains('locked')).toBe(true);
		expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
			source: unpaired, attributeName: 'for', attributeValue: 'creator',
		}));
	});

	test('locks valid zero and negative limits at the initial clone count', () => {
		document.body.innerHTML = `
			<template id="my-choice"></template>
			<div id="slot"></div>
			<wic-cloner id="zero" template="my-choice" location="#slot" limit></wic-cloner>
			<wic-cloner id="negative" template="my-choice" location="#slot" limit="-1"></wic-cloner>
			<wic-cloner id="unlimited" template="my-choice" location="#slot"></wic-cloner>`;
		initializeWicState(discoverTemplates(document, true), true);
		initializeElements(document);

		expect(document.getElementById('zero')?.getAttribute('limit')).toBe('');
		expect(document.getElementById('negative')?.getAttribute('limit')).toBe('-1');
		expect(document.querySelectorAll('wic-cloner.locked')).toHaveLength(2);
		expect(document.getElementById('unlimited')?.classList.contains('locked')).toBe(false);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('keeps removed copy sources available to later roots and preserves earlier results', () => {
		document.body.innerHTML = `
			<template id="my-choice"></template>
			<template id="defaults-choice" lock="2"></template>
			<wic-clipboard id="rules" expression-cost="3"></wic-clipboard>
			<my-choice id="first" hide="copy('rules', 'expression-cost')"></my-choice>
		`;
		initializeWicState(discoverTemplates(document, false), false);
		const first = document.getElementById('first')!;
		const initial = initializeElements(document).wicElementsConfigurations.get(first)!;
		const hide = initial.attributes.get('hide')!;
		const resolved = hide.resolved;
		expect(hide.resolvedValue).toBe('(3)');
		expect(document.querySelector('template, wic-clipboard')).toBeNull();

		// Repeated preparation must ignore later edits to already published attributes.
		first.setAttribute('hide', 'edited');
		const repeated = initializeElements(first);
		expect(repeated.wicElementsConfigurations.size).toBe(0);
		expect(repeated.wicElementsWithTargets.size).toBe(0);

		const later = document.createElement('my-choice');
		later.setAttribute('hide', "copy('rules', 'expression-cost')");
		later.setAttribute('lock', "copy('defaults-choice', 'lock')");
		const fragment = document.createDocumentFragment();
		fragment.append(later);
		const { wicElementsConfigurations } = initializeElements(fragment);

		expect(Array.from(wicElementsConfigurations.keys())).toEqual([later]);
		expect(wicElementsConfigurations.get(later)?.attributes.get('hide')?.resolvedValue).toBe('(3)');
		expect(wicElementsConfigurations.get(later)?.attributes.get('lock')?.resolvedValue).toBe('(2)');
		expect(initial.attributes.get('hide')).toBe(hide);
		expect(hide.resolved).toBe(resolved);
		expect(first.getAttribute('hide')).toBe('edited');
		expect(errorSpy).not.toHaveBeenCalled();
	});
});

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
			<my-choice id="choice" selected="gold += 5">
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
			<my-choice id="choice" selected="gold += 5"></my-choice>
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
			<my-choice id="choice" selected="gold += 5"></my-choice>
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
