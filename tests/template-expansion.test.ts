import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import { diagnostics, type ConfigurationDiagnostic } from '../src/diagnostics.ts';
import { createIdAllocator } from '../src/id-allocator.ts';
import { createPreparation, expandInstance } from '../src/template-expansion.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import { createTemplateNestingGuard } from '../src/template-nesting.ts';

describe('expandInstance', () => {
	let window: Window;
	let document: Document;
	let errorSpy: Mock<typeof diagnostics.error>;
	let warnSpy: Mock<typeof diagnostics.warn>;
	let allocateId: (element: Element) => string;

	beforeEach(() => {
		// Keep definitions, replacement nodes, and the shared ID sequence isolated between tests.
		window = new Window();
		// Happy DOM's declarations differ from lib.dom; bridge only at the fixture boundary.
		document = window.document as unknown as Document;
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(() => {});
		warnSpy = spyOn(diagnostics, 'warn').mockImplementation(() => {});
		allocateId = createIdAllocator(document);
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		warnSpy.mockRestore();
		// Release the isolated DOM even when an assertion fails.
		await window.happyDOM.close();
	});

	test('inherits ordinary and configuration defaults while preserving existing and empty overrides', () => {
		// Give the declaration defaults that exercise ordinary HTML and WIC configuration alike.
		document.body.innerHTML = `
			<template id="my-choice" class="default" title="Default" data-note="note"
				selectable="ready" selected="gold += 2" hidden>
				<p>Saved content</p>
			</template>
			<my-choice></my-choice>
			<my-choice class="authored" title="" data-note="" selectable="" selected="(" hidden=""></my-choice>
		`;
		const saved = discoverTemplates(document).get('my-choice')!;
		const [inherited, overridden] = Array.from(document.querySelectorAll('my-choice'));
		expandInstance(inherited!, saved, allocateId);
		expandInstance(overridden!, saved, allocateId);

		// Missing attributes inherit verbatim; presence alone prevents replacement or class merging.
		for (const [name, value] of saved.attributes) {
			if (name !== 'id') expect(inherited!.getAttribute(name)).toBe(value);
		}
		expect(overridden!.getAttribute('class')).toBe('authored');
		expect(overridden!.getAttribute('title')).toBe('');
		expect(overridden!.getAttribute('data-note')).toBe('');
		expect(overridden!.getAttribute('selectable')).toBe('');
		expect(overridden!.getAttribute('selected')).toBe('(');
		expect(overridden!.getAttribute('hidden')).toBe('');
		expect(inherited!.textContent?.trim()).toBe('Saved content');
	});

	test('uses shared automatic IDs across consumers and preserves authored IDs including empty ones', () => {
		// An occupied candidate and an ordinary element share the allocator with several instance types.
		document.body.innerHTML = `
			<template id="my-choice"></template>
			<template id="my-day"></template>
			<div id="my-choice_1"></div>
			<section></section>
			<my-choice></my-choice>
			<my-day></my-day>
			<my-choice id="authored"></my-choice>
			<my-choice id=""></my-choice>
		`;
		const templates = discoverTemplates(document);
		const [automatic, authored, empty] = Array.from(document.querySelectorAll('my-choice'));
		const day = document.querySelector('my-day')!;
		expandInstance(automatic!, templates.get('my-choice')!, allocateId);
		const sectionId = allocateId(document.querySelector('section')!);
		expandInstance(authored!, templates.get('my-choice')!, allocateId);
		expandInstance(empty!, templates.get('my-choice')!, allocateId);
		expandInstance(day, templates.get('my-day')!, allocateId);

		// Template declaration IDs never become instance IDs, and preserved values consume no new number.
		expect(automatic!.id).toBe('my-choice_2');
		expect(sectionId).toBe('section_3');
		expect(day.id).toBe('my-day_4');
		expect(authored!.id).toBe('authored');
		expect(empty!.hasAttribute('id')).toBe(true);
		expect(empty!.id).toBe('');
		expect(allocateId(automatic!)).toBe('my-choice_2');
	});

	test.each([
		{ defaults: '', attributes: '', selectable: false, selected: false },
		{ defaults: 'selectable="("', attributes: '', selectable: false, selected: false },
		{ defaults: 'selectable', attributes: '', selectable: true, selected: false },
		{ defaults: '', attributes: 'selected=""', selectable: false, selected: true },
		{ defaults: 'selected="invalid expression"', attributes: 'selectable=""', selectable: true, selected: true },
		{ defaults: 'selected="gold += 2; invalid expression"', attributes: 'selectable=""', selectable: true, selected: true },
	])('retains post-default presence for selectable=$selectable and selected=$selected', scenario => {
		// Discovery checks defaults before expansion records the resulting presence.
		document.body.innerHTML = `
			<template id="my-choice" ${scenario.defaults}></template>
			<my-choice ${scenario.attributes}></my-choice>
		`;
		const saved = discoverTemplates(document).get('my-choice')!;
		const instance = document.querySelector('my-choice')!;
		const record = expandInstance(instance, saved, allocateId);

		// Both removals and later additions leave the lifetime configuration presence unchanged.
		instance.removeAttribute('selectable');
		instance.removeAttribute('selected');
		expect(record.selectablePresent).toBe(scenario.selectable);
		expect(record.selectedPresent).toBe(scenario.selected);
		instance.setAttribute('selectable', 'later');
		instance.setAttribute('selected', 'later');
		expect(record.selectablePresent).toBe(scenario.selectable);
		expect(record.selectedPresent).toBe(scenario.selected);
		expect(record.template).toBe(saved);
	});

	test('uses only direct sources, takes the last duplicate, and distinguishes missing from empty for', () => {
		// Nested sources and a source without for must not compete with direct named or empty-name sources.
		document.body.innerHTML = `
			<template id="my-choice">
				<h2><placeholder for="title">Title default</placeholder></h2>
				<p><placeholder for="nested">Nested default</placeholder></p>
				<footer><placeholder for="">Empty default</placeholder></footer>
				<aside><placeholder for="empty-content">Content default</placeholder></aside>
			</template>
			<my-choice>
				<replacement for="title">First</replacement>
				<div><replacement for="nested">Not a direct source</replacement></div>
				<replacement for="title">Last</replacement>
				<div><replacement for="title">Nested last</replacement></div>
				<replacement for="">Empty name</replacement>
				<replacement for="empty-content"></replacement>
				<replacement>Missing name</replacement>
			</my-choice>
		`;
		const saved = discoverTemplates(document).get('my-choice')!;
		const instance = document.querySelector('my-choice')!;
		expandInstance(instance, saved, allocateId);

		// Source wrappers and unused authored content are replaced by resolved template content.
		expect(instance.querySelector('h2')?.textContent).toBe('Last');
		expect(instance.querySelector('p')?.textContent).toBe('Nested default');
		expect(instance.querySelector('footer')?.textContent).toBe('Empty name');
		expect(instance.querySelector('aside')?.textContent).toBe('');
		expect(instance.querySelector('replacement')).toBeNull();
		expect(instance.querySelector('placeholder')).toBeNull();
	});

	test('deep-copies one source independently into repeated placeholders with distinct defaults', () => {
		// The same saved definition supports both different defaults and a shared supplied source.
		document.body.innerHTML = `
			<template id="my-choice">
				<header>
					<placeholder for="title"><b>First default</b></placeholder>
				</header>
				<footer>
					<placeholder for="title"><i>Second default</i></placeholder>
				</footer>
			</template>
			<my-choice></my-choice>
			<my-choice>
				<replacement for="title">
					Before <span data-note="original"><b>Tent</b></span>
				</replacement>
			</my-choice>
		`;
		const saved = discoverTemplates(document).get('my-choice')!;
		const [defaults, supplied] = Array.from(document.querySelectorAll('my-choice'));
		const source = supplied!.querySelector('replacement')!;
		const sourceMarkup = source.innerHTML;
		expandInstance(defaults!, saved, allocateId);
		expandInstance(supplied!, saved, allocateId);
		const header = supplied!.querySelector('header')!;
		const footer = supplied!.querySelector('footer')!;

		// Source markup survives alongside template indentation; mutations stay local to each destination.
		expect(header.innerHTML).toContain(sourceMarkup);
		expect(footer.innerHTML).toContain(sourceMarkup);
		header.querySelector('span')!.setAttribute('data-note', 'changed');
		header.querySelector('b')!.textContent = 'Changed';
		expect(footer.querySelector('span')?.getAttribute('data-note')).toBe('original');
		expect(footer.querySelector('b')?.textContent).toBe('Tent');
		expect(source.querySelector('span')?.getAttribute('data-note')).toBe('original');
		expect(source.querySelector('b')?.textContent).toBe('Tent');
		expect(defaults!.querySelector('header')?.textContent?.trim()).toBe('First default');
		expect(defaults!.querySelector('footer')?.textContent?.trim()).toBe('Second default');
		expect(defaults!.querySelector('placeholder')).toBeNull();
	});

	test('preserves an ignored missing-for placeholder and its own content', () => {
		// Missing for is not equivalent to the valid empty name.
		document.body.innerHTML = `
			<template id="my-choice">
				<placeholder class="ignored"><b>Retained</b></placeholder>
			</template>
			<my-choice>
				<replacement for="">Empty source</replacement>
				<replacement>Missing source</replacement>
			</my-choice>
		`;
		const saved = discoverTemplates(document).get('my-choice')!;
		const instance = document.querySelector('my-choice')!;
		expandInstance(instance, saved, allocateId);

		// Ignoring the placeholder retains its wrapper rather than promoting or replacing its children.
		expect(instance.querySelector('placeholder')?.getAttribute('class')).toBe('ignored');
		expect(instance.querySelector('placeholder b')?.textContent).toBe('Retained');
	});

	test('resolves promoted original defaults and leaves discarded default branches absent', () => {
		// One outer default survives while another is replaced before its nested placeholder matters.
		document.body.innerHTML = `
			<template id="my-choice">
				<section>
					<placeholder for="outer">
						<b>Before</b>
						<placeholder for="inner">Inner default</placeholder>
					</placeholder>
				</section>
				<article>
					<placeholder for="discard">
						<discarded-choice></discarded-choice>
						<placeholder for="inner">Discarded default</placeholder>
					</placeholder>
				</article>
			</template>
			<my-choice>
				<replacement for="inner"><em>Promoted</em></replacement>
				<replacement for="discard"><strong>Replacement</strong></replacement>
			</my-choice>
		`;
		const saved = discoverTemplates(document).get('my-choice')!;
		const instance = document.querySelector('my-choice')!;
		expandInstance(instance, saved, allocateId);

		// Surviving original descendants resolve, while no discarded node reappears in the result.
		expect(instance.querySelector('section b')?.textContent).toBe('Before');
		expect(instance.querySelector('section em')?.textContent).toBe('Promoted');
		expect(instance.querySelector('article strong')?.textContent).toBe('Replacement');
		expect(instance.querySelector('article em')).toBeNull();
		expect(instance.querySelector('discarded-choice')).toBeNull();
		expect(instance.querySelector('placeholder')).toBeNull();
	});

	test.each([
		{ name: 'title', extra: '<replacement for="title">Tent</replacement>' },
		{ name: 'title', extra: '' },
		{ name: 'body', extra: '' },
	])('preserves supplied $name placeholders with extra sources = $extra', scenario => {
		// Supplied placeholder markup is content, including a placeholder matching its own source name.
		document.body.innerHTML = `
			<template id="my-choice">
				<main><placeholder for="body">Default body</placeholder></main>
			</template>
			<my-choice>
				<replacement for="body">
					<placeholder for="${scenario.name}"><b>Fallback title</b></placeholder>
				</replacement>
				${scenario.extra}
			</my-choice>
		`;
		const saved = discoverTemplates(document).get('my-choice')!;
		const instance = document.querySelector('my-choice')!;
		expandInstance(instance, saved, allocateId);
		const placeholder = instance.querySelector('main > placeholder')!;

		// Inserted placeholder survive even when a matching direct replacement could otherwise replace them.
		expect(placeholder.getAttribute('for')).toBe(scenario.name);
		expect(placeholder.querySelector('b')?.textContent).toBe('Fallback title');
		expect(instance.querySelectorAll('placeholder')).toHaveLength(1);
	});

	test('forwards parent content inside a nested replacement while keeping the nested instance unexpanded', () => {
		// Original placeholders inside a nested replacement still belong to the current parent scope.
		document.body.innerHTML = `
			<template id="my-day">
				<my-choice>
					<replacement for="title"><placeholder for="first-title">Rope</placeholder></replacement>
				</my-choice>
			</template>
			<template id="my-choice" selectable>
				<h2><placeholder for="title">Untitled</placeholder></h2>
			</template>
			<my-day>
				<replacement for="first-title"><b>Tent</b></replacement>
			</my-day>
		`;
		const templates = discoverTemplates(document);
		const instance = document.querySelector('my-day')!;
		expandInstance(instance, templates.get('my-day')!, allocateId);
		const nested = instance.querySelector('my-choice')!;

		// This helper prepares the next scope's source without applying its template or configuration.
		expect(nested.querySelector('replacement[for="title"] > b')?.textContent).toBe('Tent');
		expect(nested.querySelector('placeholder')).toBeNull();
		expect(nested.querySelector('h2')).toBeNull();
		expect(nested.hasAttribute('selectable')).toBe(false);
		expect(nested.hasAttribute('id')).toBe(false);
	});

	test('copies native template content without resolving its inert placeholders or nested instances', () => {
		// Both saved defaults and supplied content can carry native template boundaries.
		document.body.innerHTML = `
			<template id="my-choice">
				<template data-kind="default">
					<placeholder for="title"><b>Inert default</b></placeholder>
					<inner-choice></inner-choice>
				</template>
				<placeholder for="body">Default body</placeholder>
			</template>
			<my-choice>
				<replacement for="title">Tent</replacement>
				<replacement for="body">
					<template data-kind="supplied">
						<placeholder for="title">Inert supplied</placeholder>
					</template>
				</replacement>
			</my-choice>
		`;
		const saved = discoverTemplates(document).get('my-choice')!;
		const instance = document.querySelector('my-choice')!;
		const sourceTemplate = instance.querySelector('template')!;
		expandInstance(instance, saved, allocateId);
		const defaultTemplate = instance.querySelector<HTMLTemplateElement>('template[data-kind="default"]')!;
		const suppliedTemplate = instance.querySelector<HTMLTemplateElement>('template[data-kind="supplied"]')!;

		// Native template fragments keep their original wrappers and remain independent copies.
		expect(defaultTemplate.content.querySelector('placeholder b')?.textContent).toBe('Inert default');
		expect(defaultTemplate.content.querySelector('inner-choice')?.hasAttribute('id')).toBe(false);
		expect(suppliedTemplate.content.querySelector('placeholder')?.textContent).toBe('Inert supplied');
		suppliedTemplate.content.querySelector('placeholder')!.textContent = 'Changed';
		expect(sourceTemplate.content.querySelector('placeholder')?.textContent).toBe('Inert supplied');
		expect(instance.querySelector('placeholder')).toBeNull();
	});

	test('keeps saved attributes and unexpanded content reusable across separate instances', () => {
		// Save once, then remove the declaration so all expansions must use the retained definition.
		document.body.innerHTML = `
			<template id="my-choice" class="default">
				<h2>
					<placeholder for="title"><b>Default</b></placeholder>
				</h2>
			</template>
			<my-choice>
				<replacement for="title"><i>First</i></replacement>
			</my-choice>
			<my-choice>
				<replacement for="title"><i>Second</i></replacement>
			</my-choice>
			<my-choice></my-choice>
		`;
		const saved = discoverTemplates(document).get('my-choice')!;
		const originalAttributes = Array.from(saved.attributes);
		document.querySelector('template')!.remove();
		const [first, second, defaults] = Array.from(document.querySelectorAll('my-choice'));
		expandInstance(first!, saved, allocateId);
		first!.setAttribute('class', 'changed');
		first!.querySelector('i')!.textContent = 'Changed';
		expandInstance(second!, saved, allocateId);
		expandInstance(defaults!, saved, allocateId);

		// Later instances and future copies retain defaults and never inherit another instance's supplied content.
		expect(second!.getAttribute('class')).toBe('default');
		expect(second!.querySelector('i')?.textContent).toBe('Second');
		expect(defaults!.getAttribute('class')).toBe('default');
		expect(defaults!.querySelector('b')?.textContent).toBe('Default');
		expect(Array.from(saved.attributes)).toEqual(originalAttributes);
		expect(saved.cloneContent().querySelector('placeholder[for="title"] b')?.textContent).toBe('Default');
		expect(saved.cloneContent().querySelector('i')).toBeNull();
	});
});

describe('nested template expansion', () => {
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

	test('forwards content through multiple nested scopes with independent destination content', () => {
		// Each level resolves its own original placeholder before its nested instances read their sources.
		document.body.innerHTML = `
			<template id="my-day">
				<my-group>
					<replacement for="heading"><placeholder for="first-title">Rope</placeholder></replacement>
				</my-group>
			</template>
			<template id="my-group">
				<my-choice>
					<replacement for="title"><placeholder for="heading">Group default</placeholder></replacement>
				</my-choice>
				<my-choice>
					<replacement for="title"><placeholder for="heading">Other default</placeholder></replacement>
				</my-choice>
			</template>
			<template id="my-choice" selectable="true">
				<h2><placeholder for="title">Untitled</placeholder></h2>
			</template>
			<my-day>
				<replacement for="first-title"><b data-note="original">Tent</b></replacement>
			</my-day>
		`;
		const templates = discoverTemplates(document);
		const prepare = createPreparation(templates, allocateId, guard, false);
		const source = document.querySelector('my-day > replacement b')!;
		const records = prepare(document).instances;
		const choices = Array.from(document.querySelectorAll('my-choice'));

		// Records follow the surviving parent-before-child hierarchy and preserve inherited configuration presence.
		expect(Array.from(records.keys(), element => element.localName)).toEqual([
			'my-day', 'my-group', 'my-choice', 'my-choice',
		]);
		expect(Array.from(records.values()).slice(2).every(record => record.selectablePresent)).toBe(true);
		expect(choices.map(choice => choice.querySelector('h2 b')?.textContent)).toEqual(['Tent', 'Tent']);
		expect(document.querySelector('replacement, placeholder')).toBeNull();
		choices[0]!.querySelector('b')!.textContent = 'Changed';
		choices[0]!.querySelector('b')!.setAttribute('data-note', 'changed');
		expect(choices[1]!.querySelector('b')?.textContent).toBe('Tent');
		expect(choices[1]!.querySelector('b')?.getAttribute('data-note')).toBe('original');
		expect(source.textContent).toBe('Tent');
		expect(errors).toEqual([]);
	});

	test('expands instances introduced by supplied content after the parent discards its authored branches', () => {
		// A supplied instance survives, while a nested invocation in an unused source must disappear untouched.
		document.body.innerHTML = `
			<template id="my-panel">
				<main>
					<placeholder for="body"><discarded-choice></discarded-choice></placeholder>
				</main>
			</template>
			<template id="my-choice">
				<h2><placeholder for="title">Default</placeholder></h2>
			</template>
			<template id="discarded-choice"><discarded-choice></discarded-choice></template>
			<my-panel>
				<replacement for="body">
					<section>
						<my-choice>
							<replacement for="title"><b>Supplied</b></replacement>
						</my-choice>
					</section>
				</replacement>
				<replacement for="unused">
					<discarded-choice scope wic-dynamic="title" title="@untouched"></discarded-choice>
				</replacement>
			</my-panel>
		`;
		const templates = discoverTemplates(document);
		const prepare = createPreparation(templates, allocateId, guard, false);
		const discarded = document.querySelector('my-panel > replacement[for="unused"] > discarded-choice')!;
		const records = prepare(document).instances;

		// Only content reached after parent resolution receives records or IDs.
		expect(Array.from(records.keys(), element => element.localName)).toEqual(['my-panel', 'my-choice']);
		expect(document.querySelector('my-panel main my-choice h2 b')?.textContent).toBe('Supplied');
		expect(document.querySelector('discarded-choice')).toBeNull();
		expect(discarded.hasAttribute('id')).toBe(false);
		expect(discarded.getAttribute('scope')).toBe('');
		expect(discarded.getAttribute('wic-dynamic')).toBe('title');
		expect(discarded.getAttribute('title')).toBe('@untouched');
		expect(errors).toEqual([]);
	});

	test.each([false, true])('terminates same-template defaults with a forwarded replacement list = %j', supplied => {
		// The original default invokes the same template with a replacement that terminates its own default.
		document.body.innerHTML = `
			<template id="list-choice">
				<placeholder for="body">
					<list-choice>
						<replacement for="body">
							<placeholder for="rest"><b>Default end</b></placeholder>
						</replacement>
					</list-choice>
				</placeholder>
			</template>
			<list-choice></list-choice>
		`;
		const root = document.querySelector('list-choice')!;
		if (supplied) {
			root.innerHTML = `
				<replacement for="rest">
					<list-choice>
						<replacement for="body"><i>Forwarded end</i></replacement>
					</list-choice>
				</replacement>
			`;
		}
		const templates = discoverTemplates(document);
		const prepare = createPreparation(templates, allocateId, guard, false);
		const records = prepare(root).instances;

		// Forwarded replacements terminate the recursive default after the expected finite nesting.
		expect(records.size).toBe(supplied ? 3 : 2);
		expect(Array.from(records.keys()).every(element => element.localName === 'list-choice')).toBe(true);
		expect(root.querySelector(supplied ? 'i' : 'b')?.textContent).toBe(supplied ? 'Forwarded end' : 'Default end');
		expect(root.querySelector('placeholder, replacement')).toBeNull();
		expect(errors).toEqual([]);
	});
});
