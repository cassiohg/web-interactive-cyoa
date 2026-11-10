import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import { diagnostics, type ConfigurationDiagnostic } from '../src/diagnostics.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import { createIdAllocator } from '../src/id-allocator.ts';
import { createPreparation } from '../src/template-expansion.ts';
import { createTemplateNestingGuard } from '../src/template-nesting.ts';

describe('discoverTemplates', () => {
	let window: Window;
	let document: Document;
	let errors: ConfigurationDiagnostic[];
	let errorSpy: Mock<typeof diagnostics.error>;
	let warnSpy: Mock<typeof diagnostics.warn>;

	beforeEach(() => {
		// Give each discovery an isolated document and capture detector-supplied diagnostic context.
		window = new Window();
		// Happy DOM's declarations differ from lib.dom; bridge only at the fixture boundary.
		document = window.document as unknown as Document;
		errors = [];
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(diagnostic => { errors.push(diagnostic); });
		warnSpy = spyOn(diagnostics, 'warn').mockImplementation(() => {});
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		warnSpy.mockRestore();
		// Release the isolated DOM even when an assertion fails.
		await window.happyDOM.close();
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

	test.each([true, false])('finds document descendants with declarations before instances = %j', before => {
		// Put definitions in ordinary containers and unused replacement markup, independent of invocation order.
		const declarations = `
			<section hidden>
				<template id="outer-choice"><inner-choice></inner-choice></template>
			</section>
			<replacement for="unused">
				<div>
					<template id="inner-choice"><p>Inner definition</p></template>
				</div>
			</replacement>
		`;
		const instances = `
			<outer-choice>Authored content</outer-choice>
			<inner-choice></inner-choice>
		`;
		document.body.innerHTML = before ? declarations + instances : instances + declarations;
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

	test.each(['wic-counter', 'WIC-Custom'])('reserves WIC names and retains diagnostic context for %s', id => {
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

	test('preserves ID, raw attributes, and content after declaration mutation and removal', () => {
		// Save authored values, including empty attribute presence, dynamic parameters, and unexpanded markup.
		document.body.innerHTML = `
			<template id="gear-choice" selected="@gold += -2" selectable class="default" data-note="  authored  ">
				<p>Original <b>content</b></p>
				<placeholder for="title">Default title</placeholder>
				<inner-choice></inner-choice>
			</template>
		`;
		const declaration = document.querySelector('template')!;
		const templates = discoverTemplates(document);
		const saved = templates.get('gear-choice')!;

		// Replace or remove every relevant authored surface after the initial read.
		declaration.id = 'changed-choice';
		declaration.setAttribute('selected', 'different += 99');
		declaration.removeAttribute('selectable');
		declaration.setAttribute('class', 'changed');
		declaration.removeAttribute('data-note');
		declaration.setAttribute('data-later', 'not saved');
		declaration.innerHTML = '<p>Changed content</p>';
		declaration.remove();

		// Later consumers still receive the original values, independently of the removed declaration.
		expect(saved.id).toBe('gear-choice');
		expect(saved.attributes.get('id')).toBe('gear-choice');
		expect(saved.attributes.get('selected')).toBe('@gold += -2');
		expect(saved.attributes.has('selectable')).toBe(true);
		expect(saved.attributes.get('selectable')).toBe('');
		expect(saved.attributes.get('class')).toBe('default');
		expect(saved.attributes.get('data-note')).toBe('  authored  ');
		expect(saved.attributes.has('data-later')).toBe(false);
		const content = saved.cloneContent();
		expect(content.querySelector('p')?.textContent).toBe('Original content');
		expect(content.querySelector('placeholder[for="title"]')?.textContent).toBe('Default title');
		expect(content.querySelector('inner-choice')).not.toBeNull();
		expect(templates.has('changed-choice')).toBe(false);
		expect(errors).toEqual([]);
	});

	test('returns independent deep content copies, including nested native template content', () => {
		// Saved content includes ordinary descendants and an inert nested template that must also be copied deeply.
		document.body.innerHTML = `
			<template id="my-choice">
				<article class="original">
					<placeholder for="title"><b>Original</b></placeholder>
				</article>
				<template id="nested-only"><i>Nested original</i></template>
			</template>
		`;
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
			expect(content.querySelector('placeholder[for="title"] b')?.textContent).toBe('Original');
			expect(content.querySelector('template')?.content.querySelector('i')?.textContent).toBe('Nested original');
			expect(content.querySelector('footer')).toBeNull();
		}
		expect(errors).toEqual([]);
	});
});

describe('template discovery during expansion', () => {
	let window: Window;
	let document: Document;
	let errors: ConfigurationDiagnostic[];
	let errorSpy: Mock<typeof diagnostics.error>;
	let warnSpy: Mock<typeof diagnostics.warn>;
	let allocateId: (element: Element) => string;
	let guard: ReturnType<typeof createTemplateNestingGuard>;

	beforeEach(() => {
		// Use actual preparation services in an isolated document for each integration case.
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

	test('does not discover copied nested declarations during expansion', () => {
		// The nested definition becomes visible only after expansion and must never join the saved lookup.
		document.body.innerHTML = `
			<template id="my-panel">
				<template id="late-choice">
					<p>Late definition</p>
					<my-panel></my-panel>
				</template>
				<late-choice>Authored late content</late-choice>
			</template>
			<my-panel></my-panel>
			<my-panel></my-panel>
		`;
		const templates = discoverTemplates(document);
		const prepare = createPreparation(templates, allocateId, guard, false);
		const records = prepare(document).instances;
		const panels = Array.from(document.querySelectorAll('my-panel'));

		// Copied declarations and recursion within their native fragments neither initialize nor report.
		expect(Array.from(records.keys())).toEqual(panels);
		expect(Array.from(templates.keys())).toEqual(['my-panel']);
		for (const panel of panels) {
			expect(panel.querySelector('late-choice')?.textContent).toBe('Authored late content');
			expect(panel.querySelector('late-choice')?.hasAttribute('id')).toBe(false);
			expect(panel.querySelector('template')!.content.querySelector('my-panel')?.hasAttribute('id')).toBe(false);
		}
		expect(errors).toEqual([]);
	});
});
