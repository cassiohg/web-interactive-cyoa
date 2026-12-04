import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import { diagnostics } from '../src/diagnostics.ts';
import { initializeElements } from '../src/elements-initialization.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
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
					<p id="@notes" wic-dynamic="id">Rule notes</p>
					<my-choice id="discarded-choice" lock="[1]"></my-choice>
				</wic-clipboard>
				<wic-counter expression="@cost"></wic-counter>
			</section>
		`;
		initializeWicState(discoverTemplates(document, keepConfigurations), keepConfigurations);
		const section = document.querySelector('section')!;
		const choice = document.getElementById('choice')!;
		const clipboard = document.querySelector<HTMLElement>('wic-clipboard')!;
		const notes = clipboard.querySelector('p')!;
		const discardedChoice = clipboard.querySelector('my-choice')!;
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

		expect(notes.id).toBe('@notes');
		expect(notes.getAttribute('wic-dynamic')).toBe('id');
		expect(notes.isConnected).toBe(false);
		expect(discardedChoice.isConnected).toBe(false);
		expect(wicElementsConfigurations.has(discardedChoice)).toBe(false);
		expect(getWicState().sources.has('discarded-choice')).toBe(false);
		expect(clipboard.childNodes).toHaveLength(0);
		expect(clipboard.isConnected).toBe(keepConfigurations);
		expect(Array.from(section.children)).toEqual(keepConfigurations ? [choice, clipboard, counter] : [choice, counter]);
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

	test('uses a receiver index through nested copies while copy-only parameters leave the next value available', () => {
		document.body.innerHTML = `
			<template id="my-choice"></template>
			<wic-clipboard id="bridge" expression-gate="copy('rules', 'expression-gate')"></wic-clipboard>
			<section id="team$" scope>
				<div index>
					<my-choice id="copy-only" selectable="copy('bridge', 'expression-gate')"></my-choice>
					<my-choice id="reader$" selectable="copy('bridge', 'expression-gate')"></my-choice>
					<my-choice id="reader$" selectable="copy('bridge', 'expression-gate')"></my-choice>
				</div>
				<div index>
					<my-choice id="@choice$" selectable></my-choice>
					<my-choice id="@choice$" selectable></my-choice>
				</div>
			</section>
			<wic-clipboard id="rules" expression-gate="selected('@choice$')"></wic-clipboard>
		`;
		initializeWicState(discoverTemplates(document, false), false);
		const { wicElementsConfigurations } = initializeElements(document);
		const choices = Array.from(document.querySelectorAll('my-choice'));
		expect(choices.map(choice => choice.id)).toEqual(['copy-only', 'reader0', 'reader1', '_team$_choice0', '_team$_choice1']);
		const resolved = choices.slice(0, 3)
			.map(choice => wicElementsConfigurations.get(choice)?.attributes.get('selectable')?.resolvedValue);
		expect(resolved)
			.toEqual(["((selected('_team$_choice0')))", "((selected('_team$_choice0')))", "((selected('_team$_choice1')))"]);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('counts the decoded run in a local copy address and leaves unrelated scopes available', () => {
		document.body.innerHTML = String.raw`
			<template id="my-choice"></template>
			<wic-clipboard id="gate0" expression-check="true"></wic-clipboard>
			<div index>
				<div index>
					<my-choice id="receiver" hide="copy('gate$\u0024', 'expression-check')"></my-choice>
					<my-choice id="inner$"></my-choice>
				</div>
				<my-choice id="fallback$$"></my-choice>
				<my-choice id="outer$"></my-choice>
			</div>
		`;
		initializeWicState(discoverTemplates(document, false), false);
		const { wicElementsConfigurations } = initializeElements(document);
		const choices = Array.from(document.querySelectorAll('my-choice'));
		expect(choices.map(choice => choice.id)).toEqual(['receiver', 'inner0', 'fallback0', 'outer1']);
		expect(wicElementsConfigurations.get(choices[0]!)?.attributes.get('hide')?.resolvedValue).toBe('(true)');
		expect(errorSpy).toHaveBeenCalledTimes(1);
		expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
			source: choices[2], attributeName: 'id', offendingPart: '$$', details: { requestedDepth: 2, availableDepth: 1 },
		}));
	});

	test.each([false, true])('resolves forward controls with keepConfigurations=%j', keepConfigurations => {
		document.body.innerHTML = `
			<template id="Choice-Card">
				<span class="slot" data-place="expanded"></span>
			</template>
			<section id="trip" scope>
				<wic-cloner-remover for="@cloner"></wic-cloner-remover>
				<wic-cloner id="@cloner" template="Choice-Card" location=".slot"
					limit="selected('@card') ? copy('@rules', 'expression-cap') : 0"
					freeze="@capacity >= 0"></wic-cloner>
				<wic-summary selector="choice-card"></wic-summary>
				<choice-card id="@card" force-select="true" selected="@capacity += 2"></choice-card>
				<wic-clipboard id="@rules" scope expression-cap="@capacity"></wic-clipboard>
				<wic-counter expression="@capacity"></wic-counter>
			</section>`;
		const templates = discoverTemplates(document, keepConfigurations);
		initializeWicState(templates, keepConfigurations);
		const remover = document.querySelector('wic-cloner-remover')!;
		const cloner = document.querySelector('wic-cloner')!;
		const summary = document.querySelector('wic-summary')!;
		const card = document.querySelector('choice-card')!;

		const { wicElementsConfigurations, wicElementsWithTargets } = initializeElements(document);

		const clonerControl = wicElementsWithTargets.get(cloner);
		const removerControl = wicElementsWithTargets.get(remover);
		const summaryControl = wicElementsWithTargets.get(summary);
		expect(Array.from(wicElementsWithTargets.keys())).toEqual([remover, cloner, summary]);
		for (const [element, configuration] of wicElementsWithTargets) {
			expect(wicElementsConfigurations.get(element)).toBe(configuration);
		}
		expect(clonerControl?.kind === 'cloner' && clonerControl.locationTarget)
			.toBe(card.querySelector('[data-place="expanded"]')!);
		expect(removerControl?.kind === 'cloner-remover' && removerControl.cloner).toBe(cloner);
		const summarySources = summaryControl?.kind === 'summary' ? summaryControl.sources : [];
		expect(summarySources.map(source => source.id)).toEqual(['_trip_card']);
		expect(getWicState().preparedElements.get(summary)).toBe(summaryControl);
		expect(card.classList.contains('selected')).toBe(true);
		expect(document.querySelector('wic-counter')?.textContent).toBe('2');
		expect(clonerControl).toMatchObject({ kind: 'cloner', limit: 2 });
		expect(cloner.classList.contains('locked')).toBe(false);
		expect(cloner.classList.contains('frozen')).toBe(true);
		expect(remover.matches('.locked.frozen')).toBe(true);
		expect(cloner.getAttribute('limit')).toBe(keepConfigurations
			? "selected('_trip_card') ? (_trip_capacity) : 0" : null);
		expect(cloner.getAttribute('freeze')).toBe(keepConfigurations ? '_trip_capacity >= 0' : null);
		expect(cloner.getAttribute('template')).toBe(keepConfigurations ? 'Choice-Card' : null);
		expect(remover.getAttribute('for')).toBe(keepConfigurations ? '_trip_cloner' : null);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('saves the first location match, paired cloner, and outermost eligible summary sources', () => {
		document.body.innerHTML = `
			<template id="parent-choice"><leaf-choice class="match"></leaf-choice></template>
			<template id="leaf-choice"></template>
			<wic-cloner-remover for="creator"></wic-cloner-remover>
			<wic-cloner id="creator" template="parent-choice" location=".slot"></wic-cloner>
			<wic-summary selector=".match"></wic-summary>
			<span id="first-slot" class="slot"></span>
			<span class="slot"></span>
			<parent-choice id="parent" class="match"></parent-choice>
			<leaf-choice id="sibling" class="match"></leaf-choice>
			<div class="match"></div>
			<wic-summary selector=".other"><leaf-choice id="inside" class="match"></leaf-choice></wic-summary>`;

		initializeWicState(discoverTemplates(document), true);
		const { wicElementsWithTargets } = initializeElements(document);

		const creator = document.getElementById('creator')!;
		const cloner = wicElementsWithTargets.get(creator);
		const remover = wicElementsWithTargets.get(document.querySelector('wic-cloner-remover')!);
		const summary = wicElementsWithTargets.get(document.querySelector('wic-summary')!);
		expect(cloner?.kind === 'cloner' && cloner.locationTarget).toBe(document.getElementById('first-slot')!);
		expect(remover?.kind === 'cloner-remover' && remover.cloner).toBe(creator);
		const sources = summary?.kind === 'summary' ? summary.sources : [];
		expect(sources.map(source => source.id)).toEqual(['parent', 'sibling']);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('removes rejected retained attributes after resolving the batch and keeps well-formed unmatched selectors', () => {
		document.body.innerHTML = `
			<template id="my-choice"></template>
			<wic-summary id="summary" selector="["></wic-summary>
			<wic-cloner id="matched" template="my-choice" location="#summary[selector]"></wic-cloner>
			<wic-cloner id="unmatched" template="my-choice" location="#missing"></wic-cloner>
			<wic-cloner-remover id="remover" for="summary"></wic-cloner-remover>`;

		initializeWicState(discoverTemplates(document), true);
		const { wicElementsWithTargets } = initializeElements(document);

		const summary = document.getElementById('summary')!;
		const matched = wicElementsWithTargets.get(document.getElementById('matched')!);
		const unmatched = document.getElementById('unmatched')!;
		expect(matched?.kind === 'cloner' && matched.locationTarget).toBe(summary);
		expect(summary.hasAttribute('selector')).toBe(false);
		expect(document.getElementById('remover')?.hasAttribute('for')).toBe(false);
		expect(wicElementsWithTargets.get(unmatched)).toMatchObject({ kind: 'cloner', locationTarget: null });
		expect(unmatched.getAttribute('location')).toBe('#missing');
		expect(errorSpy.mock.calls.map(([diagnostic]) => [
			diagnostic.source.id, diagnostic.attributeName, diagnostic.attributeValue,
		])).toEqual([['summary', 'selector', '['], ['remover', 'for', 'summary']]);
	});

	test('applies constant DOM states after cloner and summary selectors resolve', () => {
		document.body.innerHTML = `
			<template id="my-choice"></template>
			<my-choice id="choice" selectable hidden class="locked"></my-choice>
			<wic-cloner id="creator" template="my-choice" location="#choice[hidden].locked"></wic-cloner>
			<wic-summary id="summary" selector="#choice[hidden].locked"></wic-summary>`;
		initializeWicState(discoverTemplates(document, false), false);

		const { wicElementsWithTargets } = initializeElements(document);

		const choice = document.getElementById('choice')!;
		const cloner = wicElementsWithTargets.get(document.getElementById('creator')!);
		const summary = wicElementsWithTargets.get(document.getElementById('summary')!);
		expect(cloner?.kind === 'cloner' && cloner.locationTarget).toBe(choice);
		expect(summary?.kind === 'summary' && summary.sources).toEqual([choice]);
		expect(choice.hasAttribute('hidden')).toBe(false);
		expect(choice.classList.contains('locked')).toBe(false);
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
			<wic-cloner id="zero" template="my-choice" location="#slot" limit="0"></wic-cloner>
			<wic-cloner id="negative" template="my-choice" location="#slot" limit="-1"></wic-cloner>
			<wic-cloner id="unlimited" template="my-choice" location="#slot"></wic-cloner>`;
		initializeWicState(discoverTemplates(document, true), true);
		initializeElements(document);

		expect(document.getElementById('zero')?.getAttribute('limit')).toBe('0');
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
