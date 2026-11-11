import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import { diagnostics } from '../src/diagnostics.ts';
import { initializeElements } from '../src/elements-initialization.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import { initializeWicState } from '../src/wic-state.ts';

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
				<wic-clipboard id="rules" expression-cost="@cost + 2" expression-bad="[1]">
					<p id="promoted">Rule notes</p>
				</wic-clipboard>
				<wic-counter expression="@cost"></wic-counter>
			</section>
		`;
		initializeWicState(discoverTemplates(document, keepConfigurations), keepConfigurations);
		const section = document.querySelector('section')!;
		const choice = document.getElementById('choice')!;
		const clipboard = document.querySelector<HTMLElement>('wic-clipboard')!;
		const child = document.getElementById('promoted')!;
		const counter = document.querySelector('wic-counter')!;

		const result = initializeElements(document);

		const instance = result.instances.get(choice)!;
		const source = result.providedElements.get(clipboard)!;
		expect(instance.attributes.get('hide')).toMatchObject({
			originalValue: "copy('rules', 'expression-cost')", resolvedValue: '(_trip_cost + 2)',
		});
		expect(instance.attributes.get('lock')?.resolved).toBeNull();
		expect(instance.attributes.get('selectable')?.resolved).toBeNull();
		expect(instance.attributes.get('selected')?.resolvedValue).toBe('');
		expect(source.get('expression-cost')).toMatchObject({
			originalValue: '@cost + 2', resolvedValue: '@cost + 2',
		});
		expect(result.providedElements.get(counter)?.get('expression')?.resolvedValue).toBe('_trip_cost');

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

		// Clipboard cleanup preserves the existing child in its original position.
		expect(clipboard.isConnected).toBe(keepConfigurations);
		expect(child.parentElement).toBe(keepConfigurations ? clipboard : section);
		expect(Array.from(section.children)).toEqual([choice, keepConfigurations ? clipboard : child, counter]);
	});

	test('validates captured configuration after completing traversal', () => {
		document.body.innerHTML = `
			<template id="my-choice" selectable="true"></template>
			<section id="trip" scope>
				<my-choice id="@choice" selectable="[1]"></my-choice>
				<a id="@link" wic-dynamic="id">Later sibling</a>
			</section>
		`;
		const choice = document.querySelector('my-choice')!;
		const link = document.querySelector('a')!;
		initializeWicState(discoverTemplates(document), false);

		const observations: string[][] = [];
		errorSpy.mockImplementation(() => {
			observations.push([choice.id, link.id]);
		});
		const instance = initializeElements(document).instances.get(choice)!;

		expect(observations).toEqual([['_trip_choice', '_trip_link']]);
		expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
			source: choice, attributeName: 'selectable', attributeValue: '[1]',
		}));
		expect(instance.selectablePresent).toBe(true);
		expect(instance.attributes.get('selectable')?.resolved).toBeNull();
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
		const initial = initializeElements(document).instances.get(first)!;
		const hide = initial.attributes.get('hide')!;
		const resolved = hide.resolved;
		expect(hide.resolvedValue).toBe('(3)');
		expect(document.querySelector('template, wic-clipboard')).toBeNull();

		// Repeated preparation must ignore later edits to already published attributes.
		first.setAttribute('hide', 'edited');
		const repeated = initializeElements(first);
		expect(repeated.instances.size).toBe(0);
		expect(repeated.providedElements.size).toBe(0);

		const later = document.createElement('my-choice');
		later.setAttribute('hide', "copy('rules', 'expression-cost')");
		later.setAttribute('lock', "copy('defaults-choice', 'lock')");
		const fragment = document.createDocumentFragment();
		fragment.append(later);
		const result = initializeElements(fragment);

		expect(Array.from(result.instances.keys())).toEqual([later]);
		expect(result.instances.get(later)?.attributes.get('hide')?.resolvedValue).toBe('(3)');
		expect(result.instances.get(later)?.attributes.get('lock')?.resolvedValue).toBe('(2)');
		expect(initial.attributes.get('hide')).toBe(hide);
		expect(hide.resolved).toBe(resolved);
		expect(first.getAttribute('hide')).toBe('edited');
		expect(errorSpy).not.toHaveBeenCalled();
	});
});
