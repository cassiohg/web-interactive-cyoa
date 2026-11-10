import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import { diagnostics, type ConfigurationDiagnostic } from '../src/diagnostics.ts';
import { initializeDebugSettings } from '../src/debug-settings.ts';
import { createIdAllocator } from '../src/id-allocator.ts';
import { createTemplateNestingGuard } from '../src/template-nesting.ts';
import { createPreparation } from '../src/template-expansion.ts';
import { discoverTemplates } from '../src/template-discovery.ts';

describe('createPreparation', () => {
	let window: Window;
	let document: Document;
	let errors: ConfigurationDiagnostic[];
	let errorSpy: Mock<typeof diagnostics.error>;
	let warnSpy: Mock<typeof diagnostics.warn>;
	let allocateId: (element: Element) => string;
	let guard: ReturnType<typeof createTemplateNestingGuard>;

	beforeEach(() => {
		// Share runtime services within each isolated document, including later subtree preparation.
		window = new Window();
		// Happy DOM's declarations differ from lib.dom; bridge only at the fixture boundary.
		document = window.document as unknown as Document;
		errors = [];
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(diagnostic => { errors.push(diagnostic); });
		warnSpy = spyOn(diagnostics, 'warn').mockImplementation(() => {});
		allocateId = createIdAllocator(document);
		guard = createTemplateNestingGuard();
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		warnSpy.mockRestore();
		// Release the isolated DOM even when an assertion fails.
		await window.happyDOM.close();
	});

	test('prepares element and fragment subtrees with saved services without revisiting earlier instances', () => {
		// Start with document traversal, then change and remove the original declaration.
		document.body.innerHTML = `
			<template id="my-choice" selectable="true"><p>Saved content</p></template>
			<my-choice></my-choice>
		`;
		const templates = discoverTemplates(document);
		const prepare = createPreparation(templates, allocateId, guard, false);
		const originalRecords = prepare(document).instances;
		const original = Array.from(originalRecords.keys())[0]!;
		original.querySelector('p')!.textContent = 'Player content';
		const originalParagraph = original.querySelector('p')!;
		const originalAttributes = Array.from(original.attributes, attribute => [attribute.name, attribute.value]);
		const declaration = templates.get('my-choice')!.element;
		expect(declaration.isConnected).toBe(false);
		declaration.setAttribute('selectable', 'changed');
		declaration.innerHTML = '<p>Changed definition</p>';
		declaration.remove();

		// A later root can reuse its completed DOM ancestor's template; only active calls consume the allowance.
		const later = document.createElement('my-choice');
		original.append(later);
		const laterRecords = prepare(later).instances;
		// Fragment traversal also reaches instances inside ordinary containers.
		const fragment = document.createDocumentFragment();
		const container = document.createElement('section');
		container.innerHTML = '<my-choice></my-choice>';
		fragment.append(container, document.createElement('my-choice'));
		const fragmentRecords = prepare(fragment).instances;

		// Each operation returns only its own records and continues the same ID sequence from unchanged saved defaults.
		expect(Array.from(laterRecords.keys())).toEqual([later]);
		expect(Array.from(fragmentRecords.keys())).toEqual(Array.from(fragment.querySelectorAll('my-choice')));
		const allElements = [
			Array.from(originalRecords.keys())[0]!, ...laterRecords.keys(), ...fragmentRecords.keys(),
		];
		expect(allElements.map(element => element.id)).toEqual([
			'my-choice_1', 'my-choice_2', 'my-choice_3', 'my-choice_4',
		]);
		for (const [element, record] of [...laterRecords, ...fragmentRecords]) {
			expect(element.querySelector('p')?.textContent).toBe('Saved content');
			expect(element.hasAttribute('selectable')).toBe(false);
			expect(record.attributes.get('selectable')?.resolvedValue).toBe('true');
			expect(record.template).toBe(templates.get('my-choice')!);
		}
		expect(original.firstElementChild).toBe(originalParagraph);
		expect(originalParagraph.textContent).toBe('Player content');
		expect(Array.from(original.attributes, attribute => [attribute.name, attribute.value])).toEqual(originalAttributes);
		expect(errors).toEqual([]);
	});

	for (const keepConfigurations of [false, true]) {
		test(`uses saved keep-configurations=${keepConfigurations} for initial and later directive processing`, () => {
			// The initial debug element supplies the setting before preparation captures it for all later operations.
			document.body.innerHTML = `
				<wic-debug${keepConfigurations ? ' keep-configurations=" t "' : ''}></wic-debug>
				<template id="my-choice" scope selected="@tokens += 1" wic-dynamic="title" title="@untouched">
					<a href="#@tokens" wic-dynamic="href">Nested</a>
					<wic-debug id="@debug" scope wic-dynamic="id" keep-configurations="@keep"></wic-debug>
				</template>
				<section id="year" scope>
					<my-choice id="@choice"></my-choice>
					<wic-counter id="@display" scope expression="@tokens" wic-dynamic="title" title="@untouched">
					</wic-counter>
					<wic-unknown id="unknown" scope wic-dynamic="title" title="@untouched"></wic-unknown>
					<a href="#@tokens" wic-dynamic="href">Dynamic</a>
					<a href="#plain" wic-dynamic="href">Plain</a>
					<span wic-dynamic="missing"></span>
					<span wic-dynamic></span>
				</section>
			`;
			const settings = initializeDebugSettings(document);
			const templates = discoverTemplates(document);
			const prepare = createPreparation(templates, allocateId, guard, settings.keepConfigurations);
			const section = document.querySelector('section')!;
			const ordinary = Array.from(section.querySelectorAll('a, span'));
			const directives = ordinary.map(element => element.getAttribute('wic-dynamic'));

			// Later debug DOM edits request the opposite setting but cannot change the operation's saved flag.
			if (keepConfigurations) document.querySelector('wic-debug')!.remove();
			else document.body.insertAdjacentHTML('afterbegin', '<wic-debug keep-configurations></wic-debug>');
			const result = prepare(document);
			const choice = section.querySelector('my-choice')!;
			const counter = section.querySelector('wic-counter')!;
			const unknown = section.querySelector('wic-unknown')!;
			const nestedLink = choice.querySelector('a')!;
			const copiedDebug = choice.querySelector('wic-debug')!;

			// Preparation applies the saved flag to processed directives and configurations.
			for (const element of [section, choice, counter, unknown, copiedDebug]) {
				expect(element.hasAttribute('scope')).toBe(keepConfigurations);
			}
			ordinary.forEach((element, index) => {
				expect(element.getAttribute('wic-dynamic')).toBe(keepConfigurations ? directives[index]! : null);
			});
			expect(nestedLink.getAttribute('wic-dynamic')).toBe(keepConfigurations ? 'href' : null);
			expect(choice.id).toBe('year__choice');
			expect(nestedLink.getAttribute('href')).toBe('#year__choice__tokens');
			expect(ordinary[0]!.getAttribute('href')).toBe('#year__tokens');
			expect(ordinary[1]!.getAttribute('href')).toBe('#plain');
			for (const element of [choice, counter, unknown]) {
				expect(element.getAttribute('wic-dynamic')).toBe('title');
				expect(element.getAttribute('title')).toBe('@untouched');
			}
			expect(choice.getAttribute('selected')).toBe(keepConfigurations ? 'year__tokens += 1' : null);
			expect(counter.getAttribute('expression')).toBe(keepConfigurations ? 'year__tokens' : null);
			expect(result.providedElements.get(counter)?.get('expression')?.resolvedValue).toBe('year__tokens');
			expect(copiedDebug.id).toBe('@debug');
			expect(copiedDebug.getAttribute('wic-dynamic')).toBe('id');
			expect(copiedDebug.getAttribute('keep-configurations')).toBe('@keep');
			expect(result.instances.has(copiedDebug) || result.providedElements.has(copiedDebug)).toBe(false);
			expect(result.instances.get(choice)!.template).toBe(templates.get('my-choice')!);
			expect(result.instances.get(choice)!.selectedPresent).toBe(true);
			expect(Array.from(result.providedElements.keys())).toEqual([counter]);
			expect(Array.from(result.instances.keys())).toEqual([choice]);
			expect(new Set(result.instances.get(choice)!.attributes.keys())).toEqual(new Set(['id', 'selected']));
			expect(result.instances.get(choice)?.attributes.has('selectable')).toBe(false);
			expect(result.instances.get(choice)?.attributes.get('selected')?.resolvedValue).toBe('year__tokens += 1');
			expect(templates.get('my-choice')!.attributes.get('scope')).toBe('');
			expect(templates.get('my-choice')!.attributes.get('wic-dynamic')).toBe('title');
			expect(templates.get('my-choice')!.cloneContent().querySelector('a')!.getAttribute('wic-dynamic')).toBe('href');

			// Later subtree preparation follows the same saved flag and the cached ancestor identity.
			section.id = 'edited';
			const later = document.createElement('my-choice');
			later.id = '@later';
			section.append(later);
			const laterResult = prepare(later);
			const laterLink = later.querySelector('a')!;
			const laterDebug = later.querySelector('wic-debug')!;
			expect(later.id).toBe('year__later');
			expect(later.hasAttribute('scope')).toBe(keepConfigurations);
			expect(laterDebug.hasAttribute('scope')).toBe(keepConfigurations);
			expect(later.getAttribute('selected')).toBe(keepConfigurations ? 'year__tokens += 1' : null);
			expect(laterResult.instances.get(later)?.attributes.get('selected')?.resolvedValue).toBe('year__tokens += 1');
			expect(later.getAttribute('wic-dynamic')).toBe('title');
			expect(laterLink.getAttribute('href')).toBe('#year__later__tokens');
			expect(laterLink.getAttribute('wic-dynamic')).toBe(keepConfigurations ? 'href' : null);
			expect(settings.keepConfigurations).toBe(keepConfigurations);
			expect(errors).toEqual([]);
		});
	}

	test('returns no new records when a prepared root is repeated and preserves inserted literal at signs', () => {
		// A scope ID containing @ makes accidental repeated substitution observable.
		document.body.innerHTML = `
			<template id="my-choice" selected="tokens += 1"><p>Saved</p></template>
			<section id="literal@year" scope>
				<my-choice id="@choice"></my-choice>
				<wic-counter id="@display" expression="tokens"></wic-counter>
				<a href="#@choice" wic-dynamic="href">Link</a>
			</section>
		`;
		const templates = discoverTemplates(document);
		const prepare = createPreparation(templates, allocateId, guard, false);
		const initial = prepare(document);
		const root = document.querySelector('section')!;
		const choice = root.querySelector('my-choice')!;
		const paragraph = choice.querySelector('p')!;
		const counter = root.querySelector('wic-counter')!;
		const link = root.querySelector('a')!;
		const markup = root.outerHTML;
		const repeated = prepare(root);

		// Previously returned metadata and live nodes retain their original identities and resolved configuration.
		expect(repeated.instances.size).toBe(0);
		expect(repeated.providedElements.size).toBe(0);
		for (const element of [root, choice, counter, link]) {
			expect(repeated.instances.has(element) || repeated.providedElements.has(element)).toBe(false);
		}
		expect(root.outerHTML).toBe(markup);
		expect(root.querySelector('my-choice')).toBe(choice);
		expect(choice.firstElementChild).toBe(paragraph);
		expect(choice.id).toBe('literal@year__choice');
		expect(choice.hasAttribute('selected')).toBe(false);
		expect(initial.instances.get(choice)?.attributes.get('selected')?.resolvedValue).toBe('tokens += 1');
		expect(counter.id).toBe('literal@year__display');
		expect(counter.hasAttribute('expression')).toBe(false);
		expect(initial.providedElements.get(counter)?.get('expression')?.resolvedValue).toBe('tokens');
		expect(link.getAttribute('href')).toBe('#literal@year__choice');
		expect(Array.from(initial.instances.keys())).toEqual([choice]);
		expect(initial.instances.get(choice)!.selectedPresent).toBe(true);
		expect(initial.instances.get(choice)?.attributes.get('id')).toMatchObject({
			kind: undefined, originalValue: '@choice', resolvedValue: 'literal@year__choice',
		});
		expect(errors).toEqual([]);
	});
});
