import { setTemplateMarkup, templateElements } from './fixtures/template-markup.ts';
import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import { diagnostics, type ConfigurationDiagnostic } from '../src/diagnostics.ts';
import { discoverTemplates } from '../src/template-discovery.ts';

describe('discoverTemplates', () => {
	let window: Window;
	let document: Document;
	let errors: ConfigurationDiagnostic[];
	let errorSpy: Mock<typeof diagnostics.error>;

	beforeEach(() => {
		// Give each discovery an isolated document and capture detector-supplied diagnostic context.
		window = new Window();
		// Happy DOM's declarations differ from lib.dom; bridge only at the fixture boundary.
		document = window.document as unknown as Document;
		errors = [];
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(diagnostic => { errors.push(diagnostic); });
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		// Release the isolated DOM even when an assertion fails.
		await window.happyDOM.close();
	});

	test('rejects with without an inheritance reference and excludes expansion settings from defaults', () => {
		document.body.innerHTML = `
			<template id="base-item" with="X: ignored" arguments="X: default" keep-content></template>
			<template id="my-item" inherit="base-item" with="X: passed"></template>
		`;
		const templates = discoverTemplates(document);
		const item = templates.get('my-item')!;
		expect(errors.map(error => [error.source, error.attributeName])).toEqual([[item.baseTemplate!.element, 'with']]);
		expect(item.baseTemplate!.assignments).toBeUndefined();
		expect(item.assignments?.get('X')).toBe('passed');
		expect(item.keepContent).toBe(true);
		expect([...item.attributes.keys()]).toEqual(['id']);
		expect([...item.baseTemplate!.attributes.keys()]).toEqual(['id']);
	});

	test('returns an empty lookup when no declarations exist', () => {
		// Ordinary page content supplies no reusable definitions.
		document.body.innerHTML = '<section><my-choice>Authored content</my-choice></section>';
		const templates = discoverTemplates(document);

		// Absence of declarations is harmless and does not change the page.
		expect(templates.size).toBe(0);
		expect(errors).toEqual([]);
		expect(document.querySelector('my-choice')?.textContent).toBe('Authored content');
	});

	test('finds document descendants in ordinary and replacement markup', () => {
		setTemplateMarkup(document.body, `
			<outer-choice>Authored content</outer-choice>
			<section hidden>
				<template id="outer-choice"><inner-choice></inner-choice></template>
			</section>
			<r! for="unused">
				<div>
					<template id="inner-choice"><p>Inner definition</p></template>
				</div>
			</r!>
			<inner-choice></inner-choice>
		`);
		const originalMarkup = document.body.innerHTML;
		const templates = discoverTemplates(document);

		// Both definitions are available without expanding invocations or consuming replacement content.
		expect(new Set(templates.keys())).toEqual(new Set(['outer-choice', 'inner-choice']));
		expect(templates.get('outer-choice')?.cloneContent().querySelector('inner-choice')).not.toBeNull();
		expect(templates.get('inner-choice')?.cloneContent().querySelector('p')?.textContent).toBe('Inner definition');
		expect(document.body.innerHTML).toBe(originalMarkup);
		expect(errors).toEqual([]);
	});

	test('excludes declarations inside native template content, including idless containers', () => {
		// Native template boundaries hide definitions even when an enclosing template is itself discoverable.
		document.body.innerHTML = `
			<template id="visible-choice">
				<template id="nested-choice"><p>Nested definition</p></template>
				<template><template id="deeper-choice"></template></template>
				<template id="wic-hidden"></template>
			</template>
			<template><template id="hidden-choice"></template></template>
		`;
		const templates = discoverTemplates(document);

		// Only the document-visible definition is saved; hidden declarations are not read or validated.
		expect(new Set(templates.keys())).toEqual(new Set(['visible-choice']));
		expect(errors).toEqual([]);
	});

	test('keeps the saved lookup fixed when copied declarations and later definitions enter the document', () => {
		// Save an outer definition before its nested declaration is exposed to document selectors.
		document.body.innerHTML = `
			<template id="outer-choice">
				<template id="nested-choice"><p>Nested</p></template>
			</template>
		`;
		const templates = discoverTemplates(document);
		document.body.append(templates.get('outer-choice')!.cloneContent());
		const later = document.createElement('template');
		later.id = 'later-choice';
		document.body.append(later);

		// Becoming document-visible does not enroll a declaration in the already saved lookup.
		expect(document.querySelector('template[id="nested-choice"]')).not.toBeNull();
		expect(document.querySelector('template[id="later-choice"]')).toBe(later);
		expect(new Set(templates.keys())).toEqual(new Set(['outer-choice']));
		expect(errors).toEqual([]);
	});

	test('matches browser-normalized instance names while preserving the authored ID', () => {
		// HTML instance names normalize ASCII case, while the declaration ID retains its authored spelling.
		document.body.innerHTML = `
			<template id="MiXeD-Choice"><p>Saved</p></template>
			<MiXeD-Choice></MiXeD-Choice>
		`;
		const instance = document.querySelector('mixed-choice')!;
		const templates = discoverTemplates(document);
		const saved = templates.get(instance.localName)!;

		// Matching uses the normalized name; saved ID and attributes keep the original value.
		expect(instance.localName).toBe('mixed-choice');
		expect(new Set(templates.keys())).toEqual(new Set(['mixed-choice']));
		expect(saved.id).toBe('MiXeD-Choice');
		expect(saved.attributes.get('id')).toBe('MiXeD-Choice');
		expect(errors).toEqual([]);
	});

	test('resolves forward inheritance against exact saved IDs', () => {
		document.body.innerHTML = `
			<template id="final-choice" inherit="Middle-Choice"></template>
			<template id="Middle-Choice" inherit="Base-Choice"></template>
			<template id="Base-Choice"><p>Saved content</p></template>
		`;
		const templates = discoverTemplates(document);

		expect(new Set(templates.keys())).toEqual(new Set(['final-choice', 'middle-choice', 'base-choice']));
		expect(templates.get('middle-choice')?.id).toBe('Middle-Choice');
		expect(errors).toEqual([]);
	});

	test.each([false, true])('keeps all winning configuration strings intact through inheritance (keep=%j)', keep => {
		document.body.innerHTML = `
			<template id="shop-choice" inherit="base-choice" arguments="stock" class="stock"></template>
			<template id="base-choice" arguments=" price ; items ; params " title="price" $ unwrap
				selectable="  gold >= price  " hide="stock" lock="{params}" freeze
				contributions="  items; invalid; wood += 1 " colors="ready: true; bad"></template>
		`;
		const templates = discoverTemplates(document, keep);
		const base = templates.get('base-choice')!;
		const shop = templates.get('shop-choice')!;

		// Only declaration-local maps supply defaults. Copy lookup has a separate effective record for each ID.
		expect(shop.baseTemplate).toBe(base);
		expect(shop.unwrap).toBe(true);
		expect(shop.attributes.has('title')).toBe(false);
		expect(shop.attributes.has('arguments')).toBe(false);
		expect(shop.indexAttributes).toBeUndefined();
		expect(base.indexAttributes?.get('$')?.ownerElement).toBeNull();
		expect(shop.configurations.get('hide')?.originalValue).toBe('stock');
		expect(base.configurations.get('freeze')?.originalValue).toBe('');
		expect(base.attributes.get('colors')).toBe('ready: true; bad');
		expect(errors).toEqual([]);

		for (const [name, text] of [
			['selectable', '  gold >= price  '], ['lock', '{params}'], ['contributions', '  items; invalid; wood += 1 '],
		] as const) {
			const attribute = base.configurations.get(name)!;
			expect(attribute).toMatchObject({ originalValue: text, resolvedValue: text });
			expect(base.attributes.get(name)).toBe(text);
			expect(shop.configurations.get(name)).toEqual(attribute);
			expect(shop.configurations.get(name)).not.toBe(attribute);
			if (keep) expect(base.element.getAttribute(name)).toBe(text);
		}
		expect(base.element.isConnected).toBe(keep);
	});

	test.each(['inherit', 'inherit=""', 'inherit="  "'])('accepts %s without a base template', inherit => {
		document.body.innerHTML = `<template id="standalone-choice" ${inherit}><p>Saved content</p></template>`;
		const saved = discoverTemplates(document).get('standalone-choice');

		expect(saved?.cloneContent().querySelector('p')?.textContent).toBe('Saved content');
		expect(errors).toEqual([]);
	});

	test('discards invalid inheritance chains and reports their declarations', () => {
		document.body.innerHTML = `
			<template id="missing-branch" inherit="missing-choice"></template>
			<template id="missing-choice" inherit="unknown-choice"></template>
			<template id="wrong-case" inherit="valid-choice"></template>
			<template id="cyclic-branch" inherit="cyclic-first"></template>
			<template id="cyclic-first" inherit="cyclic-second"></template>
			<template id="cyclic-second" inherit="cyclic-first"></template>
			<template id="Valid-Choice"><p>Saved content</p></template>
		`;
		const missing = document.getElementById('missing-choice')!;
		const wrongCase = document.getElementById('wrong-case')!;
		const cycle = new Map<Element, string>([
			[document.getElementById('cyclic-first')!, 'cyclic-second'],
			[document.getElementById('cyclic-second')!, 'cyclic-first'],
		]);
		const templates = discoverTemplates(document);

		expect(Array.from(templates.keys())).toEqual(['valid-choice']);
		const inheritanceErrors = errors.filter(error => error.attributeName === 'inherit');
		expect(inheritanceErrors.some(error => error.source === missing && error.attributeValue === 'unknown-choice')).toBe(true);
		expect(inheritanceErrors.some(error => error.source === wrongCase && error.attributeValue === 'valid-choice')).toBe(true);
		expect(inheritanceErrors.some(error => cycle.has(error.source) &&
			error.attributeValue === cycle.get(error.source))).toBe(true);
	});

	test.each(['wic-show', 'WIC-Custom'])('reserves WIC names and retains diagnostic context for %s', id => {
		// Keep an unrelated valid definition beside the declaration using a reserved name.
		document.body.innerHTML = `
			<template id="${id}"></template>
			<template id="my-choice"><p>Valid</p></template>
		`;
		const declaration = document.querySelector('template')!;
		const templates = discoverTemplates(document);
		declaration.id = 'changed-choice';
		declaration.remove();

		// Reserved names are unavailable without invalidating other definitions or losing the original source.
		expect(new Set(templates.keys())).toEqual(new Set(['my-choice']));
		expect(errors).toHaveLength(1);
		expect(errors[0]?.source).toBe(declaration);
		expect(errors[0]?.attributeName).toBe('id');
		expect(errors[0]?.attributeValue).toBe(id);
		expect(errors[0]?.reason).toContain('wic-');
	});

	test('preserves saved attributes and content after declaration mutation and removal', () => {
		// Save authored values, including empty attribute presence, dynamic parameters, and unexpanded markup.
		setTemplateMarkup(document.body, `
			<template id="gear-choice" contributions="@gold += -2" selectable class="default" data-note="  authored  ">
				<p>Original <b>content</b></p>
				<p? for="title">Default title</p?>
				<inner-choice></inner-choice>
			</template>
		`);
		const declaration = document.querySelector('template')!;
		const templates = discoverTemplates(document);
		const saved = templates.get('gear-choice')!;

		// Replace or remove every relevant authored surface after the initial read.
		declaration.id = 'changed-choice';
		declaration.setAttribute('contributions', 'different += 99');
		declaration.removeAttribute('selectable');
		declaration.setAttribute('class', 'changed');
		declaration.removeAttribute('data-note');
		declaration.setAttribute('data-later', 'not saved');
		declaration.innerHTML = '<p>Changed content</p>';
		declaration.remove();

		// Later consumers still receive the original values, independently of the removed declaration.
		expect(saved.element).toBe(declaration);
		expect(saved.id).toBe('gear-choice');
		expect(saved.attributes.get('id')).toBe('gear-choice');
		expect(saved.attributes.get('contributions')).toBe('@gold += -2');
		expect(saved.attributes.has('selectable')).toBe(true);
		expect(saved.attributes.get('selectable')).toBe('');
		expect(saved.attributes.get('class')).toBe('default');
		expect(saved.attributes.get('data-note')).toBe('  authored  ');
		expect(saved.attributes.has('data-later')).toBe(false);
		const content = saved.cloneContent();
		expect(content.querySelector('p')?.textContent).toBe('Original content');
		expect(templateElements(content, 'p?').find(element => element.getAttribute('for') === 'title')?.textContent)
			.toBe('Default title');
		expect(content.querySelector('inner-choice')).not.toBeNull();
		expect(templates.has('changed-choice')).toBe(false);
		expect(errors).toEqual([]);
	});

	test.each([true, false])('saves even incomplete defaults verbatim with retention %j', keep => {
		document.body.innerHTML = `
			<template id="gear-choice" selectable="(" contributions=" gold += 2; invalid expression "></template>
		`;
		const declaration = document.querySelector('template')!;
		const saved = discoverTemplates(document, keep).get('gear-choice')!;

		expect(saved.element).toBe(declaration);
		for (const [name, value] of [
			['selectable', '('], ['contributions', ' gold += 2; invalid expression '],
		] as const) {
			expect(saved.attributes.get(name)).toBe(value);
			expect(saved.configurations.get(name)).toMatchObject({ originalValue: value, resolvedValue: value });
			expect(declaration.getAttribute(name)).toBe(value);
		}
		expect(declaration.isConnected).toBe(keep);
		expect(errors).toEqual([]);
	});

	test('returns independent deep content copies, including nested native template content', () => {
		// Saved content includes ordinary descendants and an inert nested template that must also be copied deeply.
		setTemplateMarkup(document.body, `
			<template id="my-choice">
				<article class="original">
					<p? for="title"><b>Original</b></p?>
				</article>
				<template id="nested-only"><i>Nested original</i></template>
			</template>
		`);
		const declaration = document.querySelector('template')!;
		const saved = discoverTemplates(document).get('my-choice')!;
		const first = saved.cloneContent();
		const second = saved.cloneContent();

		// Change one copy's structure, attributes, descendant text, and nested template content.
		first.querySelector('article')!.setAttribute('class', 'changed');
		first.querySelector('b')!.textContent = 'Changed';
		first.querySelector('template')!.content.querySelector('i')!.textContent = 'Nested changed';
		first.append(document.createElement('footer'));

		// Existing and future copies retain the saved content, as does the original declaration.
		expect(first).not.toBe(second);
		expect(first.querySelector('b')).not.toBe(second.querySelector('b'));
		for (const content of [second, saved.cloneContent(), declaration.content]) {
			expect(content.querySelector('article')?.getAttribute('class')).toBe('original');
			expect(templateElements(content, 'p?').find(element => element.getAttribute('for') === 'title')
				?.querySelector('b')?.textContent).toBe('Original');
			expect(content.querySelector('template')?.content.querySelector('i')?.textContent).toBe('Nested original');
			expect(content.querySelector('footer')).toBeNull();
		}
		expect(errors).toEqual([]);
	});
});
