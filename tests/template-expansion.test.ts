import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import type { ConfigurationDiagnostic, Diagnostics } from '../src/diagnostics.ts';
import { createIdAllocator } from '../src/id-allocator.ts';
import { createTemplateCycleGuard } from '../src/template-cycles.ts';
import { expandInstance, expandInstances } from '../src/template-expansion.ts';
import { discoverTemplates } from '../src/template-discovery.ts';

describe('expandInstance', () => {
	let window: Window;
	let document: Document;
	let diagnostics: Diagnostics;
	let allocateId: (element: Element) => string;

	beforeEach(() => {
		// Keep definitions, replacement nodes, and the shared ID sequence isolated between tests.
		window = new Window();
		// Happy DOM's declarations differ from lib.dom; bridge only at the fixture boundary.
		document = window.document as unknown as Document;
		diagnostics = { error: () => {}, warn: () => {}, stateChange: () => {} };
		allocateId = createIdAllocator(document);
	});

	afterEach(async () => {
		// Release the isolated DOM even when an assertion fails.
		await window.happyDOM.close();
	});

	test('inherits ordinary and configuration defaults while preserving existing and empty overrides', () => {
		// Give the declaration defaults that exercise ordinary HTML and WIC configuration alike.
		document.body.innerHTML = `
			<template id="my-choice" class="default" title="Default" data-note="note"
				selectable="ready" selected="chosen" hidden>
				<p>Saved content</p>
			</template>
			<my-choice></my-choice>
			<my-choice class="authored" title="" data-note="" selectable="" selected="(" hidden=""></my-choice>
		`;
		const saved = discoverTemplates(document, diagnostics).get('my-choice')!;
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
		const templates = discoverTemplates(document, diagnostics);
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
		{ defaults: 'selectable="("', attributes: '', selectable: true, selected: false },
		{ defaults: '', attributes: 'selected=""', selectable: false, selected: true },
		{ defaults: 'selected="invalid expression"', attributes: 'selectable=""', selectable: true, selected: true },
	])('retains post-default presence for selectable=$selectable and selected=$selected', scenario => {
		// Include empty and invalid values without asking expansion to parse their expressions.
		document.body.innerHTML = `
			<template id="my-choice" ${scenario.defaults}></template>
			<my-choice ${scenario.attributes}></my-choice>
		`;
		const saved = discoverTemplates(document, diagnostics).get('my-choice')!;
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
		expect(record.element).toBe(instance);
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
		const saved = discoverTemplates(document, diagnostics).get('my-choice')!;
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
		const saved = discoverTemplates(document, diagnostics).get('my-choice')!;
		const [defaults, supplied] = Array.from(document.querySelectorAll('my-choice'));
		const source = supplied!.querySelector('replacement')!;
		const sourceText = source.textContent;
		expandInstance(defaults!, saved, allocateId);
		expandInstance(supplied!, saved, allocateId);
		const header = supplied!.querySelector('header')!;
		const footer = supplied!.querySelector('footer')!;

		// Mutating one destination leaves the other destination and detached source unchanged.
		expect(header.textContent).toBe(sourceText);
		expect(footer.textContent).toBe(sourceText);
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
		const saved = discoverTemplates(document, diagnostics).get('my-choice')!;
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
		const saved = discoverTemplates(document, diagnostics).get('my-choice')!;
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
		const saved = discoverTemplates(document, diagnostics).get('my-choice')!;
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
		const templates = discoverTemplates(document, diagnostics);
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
		const saved = discoverTemplates(document, diagnostics).get('my-choice')!;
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
		const saved = discoverTemplates(document, diagnostics).get('my-choice')!;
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

describe('nested instances', () => {
	let window: Window;
	let document: Document;
	let errors: ConfigurationDiagnostic[];
	let diagnostics: Diagnostics;
	let allocateId: (element: Element) => string;
	let guard: ReturnType<typeof createTemplateCycleGuard>;

	beforeEach(() => {
		// Share runtime services within each isolated document, including later subtree preparation.
		window = new Window();
		// Happy DOM's declarations differ from lib.dom; bridge only at the fixture boundary.
		document = window.document as unknown as Document;
		errors = [];
		diagnostics = {
			error: diagnostic => { errors.push(diagnostic); },
			warn: () => {},
			stateChange: () => {},
		};
		allocateId = createIdAllocator(document);
		guard = createTemplateCycleGuard(diagnostics);
	});

	afterEach(async () => {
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
			<template id="my-choice" selectable>
				<h2><placeholder for="title">Untitled</placeholder></h2>
			</template>
			<my-day>
				<replacement for="first-title"><b data-note="original">Tent</b></replacement>
			</my-day>
		`;
		const templates = discoverTemplates(document, diagnostics);
		const source = document.querySelector('my-day > replacement b')!;
		const records = expandInstances(document, templates, allocateId, guard);
		const choices = Array.from(document.querySelectorAll('my-choice'));

		// Records follow the surviving parent-before-child hierarchy and preserve inherited configuration presence.
		expect(records.map(record => record.element.localName)).toEqual(['my-day', 'my-group', 'my-choice', 'my-choice']);
		expect(records.slice(2).every(record => record.selectablePresent)).toBe(true);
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
				<replacement for="unused"><discarded-choice></discarded-choice></replacement>
			</my-panel>
		`;
		const templates = discoverTemplates(document, diagnostics);
		const discarded = document.querySelector('my-panel > replacement[for="unused"] > discarded-choice')!;
		const records = expandInstances(document, templates, allocateId, guard);

		// Only content reached after parent resolution receives records or IDs.
		expect(records.map(record => record.element.localName)).toEqual(['my-panel', 'my-choice']);
		expect(document.querySelector('my-panel main my-choice h2 b')?.textContent).toBe('Supplied');
		expect(document.querySelector('discarded-choice')).toBeNull();
		expect(discarded.hasAttribute('id')).toBe(false);
		expect(errors).toEqual([]);
	});

	test('ignores unused and discarded recursive definitions but reports recursion when the default survives', () => {
		// Neither saving a recursive definition nor discarding its invocation starts a recursive expansion.
		document.body.innerHTML = `
			<template id="unused-loop"><unused-loop></unused-loop></template>
			<template id="branch-choice">
				<placeholder for="body"><branch-choice></branch-choice></placeholder>
			</template>
			<branch-choice>
				<replacement for="body"><p>Safe</p></replacement>
			</branch-choice>
		`;
		const templates = discoverTemplates(document, diagnostics);
		const safeRecords = expandInstances(document, templates, allocateId, guard);
		expect(safeRecords.map(record => record.element.localName)).toEqual(['branch-choice']);
		expect(document.querySelector('branch-choice p')?.textContent).toBe('Safe');
		expect(errors).toEqual([]);

		// The same saved definition reports its cycle when a later instance retains the recursive default.
		const later = document.createElement('branch-choice');
		const laterRecords = expandInstances(later, templates, allocateId, guard);
		expect(laterRecords.map(record => record.element)).toEqual([later]);
		expect(later.querySelector('branch-choice')?.hasAttribute('id')).toBe(false);
		expect(errors).toEqual([{
			source: { elementId: 'branch-choice', elementTagName: 'template' },
			reason: 'Template expansion cycle detected.',
			details: { templateIds: ['branch-choice'] },
		}]);
	});

	test('detects recursion introduced by supplied content in an otherwise nonrecursive definition', () => {
		// The saved definition has no recursive invocation; expansion encounters one only after source insertion.
		document.body.innerHTML = `
			<template id="my-choice">
				<article>
					<placeholder for="body"><p>Default</p></placeholder>
				</article>
			</template>
			<my-choice>
				<replacement for="body">
					<my-choice class="authored">
						<replacement for="body"><b>Nested source</b></replacement>
					</my-choice>
				</replacement>
			</my-choice>
		`;
		const templates = discoverTemplates(document, diagnostics);
		const records = expandInstances(document, templates, allocateId, guard);
		const parent = document.querySelector('my-choice')!;
		const repeated = parent.querySelector('article > my-choice')!;

		// The active parent remains registered while the supplied repeated invocation retains its authored content.
		expect(records.map(record => record.element)).toEqual([parent]);
		expect(repeated.getAttribute('class')).toBe('authored');
		expect(repeated.hasAttribute('id')).toBe(false);
		expect(repeated.querySelector('replacement[for="body"] b')?.textContent).toBe('Nested source');
		expect(errors).toEqual([{
			source: { elementId: 'my-choice', elementTagName: 'template' },
			reason: 'Template expansion cycle detected.',
			details: { templateIds: ['my-choice'] },
		}]);
	});

	test('retains direct-cycle parents and allows siblings and later independent attempts', () => {
		// A repeated invocation includes authored content and a valid descendant that must remain untouched.
		document.body.innerHTML = `
			<template id="loop-choice" selectable>
				<p>Started</p>
				<loop-choice selected="">
					<b>Repeated authored content</b>
					<leaf-choice></leaf-choice>
				</loop-choice>
			</template>
			<template id="leaf-choice" selectable><p>Leaf</p></template>
			<loop-choice></loop-choice>
			<loop-choice></loop-choice>
			<leaf-choice></leaf-choice>
		`;
		const templates = discoverTemplates(document, diagnostics);
		const records = expandInstances(document, templates, allocateId, guard);
		const roots = Array.from(document.body.children).filter(element => element.localName === 'loop-choice');

		// Both siblings start independently, retaining their DOM and records while only repeated invocations are skipped.
		expect(records.map(record => record.element.localName)).toEqual(['loop-choice', 'loop-choice', 'leaf-choice']);
		for (const root of roots) {
			const repeated = root.querySelector('loop-choice')!;
			expect(root.querySelector('p')?.textContent).toBe('Started');
			expect(root.hasAttribute('selectable')).toBe(true);
			expect(repeated.hasAttribute('id')).toBe(false);
			expect(repeated.hasAttribute('selectable')).toBe(false);
			expect(repeated.getAttribute('selected')).toBe('');
			expect(repeated.querySelector('b')?.textContent).toBe('Repeated authored content');
			expect(repeated.querySelector('leaf-choice')?.hasAttribute('id')).toBe(false);
		}
		expect(records[2]!.element.querySelector('p')?.textContent).toBe('Leaf');
		expect(errors.map(error => error.details)).toEqual([
			{ templateIds: ['loop-choice'] }, { templateIds: ['loop-choice'] },
		]);

		// Reusing the guard for another subtree is independent of earlier recursive attempts.
		const later = document.createElement('loop-choice');
		const laterRecords = expandInstances(later, templates, allocateId, guard);
		expect(laterRecords.map(record => record.element)).toEqual([later]);
		expect(later.querySelector('p')?.textContent).toBe('Started');
		expect(errors).toHaveLength(3);
		expect(errors[2]!.details).toEqual({ templateIds: ['loop-choice'] });
	});

	test('reports only the multi-template cycle segment and retains all expansions already started', () => {
		// The unrelated caller leads into A -> B -> A, with an authored ID on the skipped invocation.
		document.body.innerHTML = `
			<template id="my-caller">
				<header>Caller</header>
				<choice-a></choice-a>
			</template>
			<template id="choice-a" selectable>
				<h2>A</h2>
				<choice-b></choice-b>
			</template>
			<template id="choice-b" selected>
				<h3>B</h3>
				<choice-a id="repeated" class="authored"><b>Unexpanded</b></choice-a>
			</template>
			<my-caller></my-caller>
		`;
		const templates = discoverTemplates(document, diagnostics);
		const records = expandInstances(document, templates, allocateId, guard);
		const repeated = document.getElementById('repeated')!;

		// Every started ancestor remains registered and expanded; the repeated invocation keeps its authored surfaces.
		expect(records.map(record => record.element.localName)).toEqual(['my-caller', 'choice-a', 'choice-b']);
		expect(records.map(record => record.element.id)).toEqual(['my-caller_1', 'choice-a_2', 'choice-b_3']);
		expect(document.querySelector('my-caller header')?.textContent).toBe('Caller');
		expect(document.querySelector('my-caller choice-a h2')?.textContent).toBe('A');
		expect(document.querySelector('my-caller choice-b h3')?.textContent).toBe('B');
		expect(records[1]!.selectablePresent).toBe(true);
		expect(records[2]!.selectedPresent).toBe(true);
		expect(repeated.id).toBe('repeated');
		expect(repeated.getAttribute('class')).toBe('authored');
		expect(repeated.hasAttribute('selectable')).toBe(false);
		expect(repeated.children).toHaveLength(1);
		expect(repeated.querySelector('b')?.textContent).toBe('Unexpanded');
		expect(errors).toEqual([{
			source: { elementId: 'choice-a', elementTagName: 'template' },
			reason: 'Template expansion cycle detected.',
			details: { templateIds: ['choice-a', 'choice-b'] },
		}]);
	});

	test('keeps native template content inert and does not discover copied nested declarations', () => {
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
		const templates = discoverTemplates(document, diagnostics);
		const records = expandInstances(document, templates, allocateId, guard);
		const panels = Array.from(document.querySelectorAll('my-panel'));
		const firstTemplate = panels[0]!.querySelector('template')!;
		const secondTemplate = panels[1]!.querySelector('template')!;

		// Copied declarations and recursion within their native fragments neither initialize nor report.
		expect(records.map(record => record.element)).toEqual(panels);
		expect(Array.from(templates.keys())).toEqual(['my-panel']);
		for (const panel of panels) {
			expect(panel.querySelector('late-choice')?.textContent).toBe('Authored late content');
			expect(panel.querySelector('late-choice')?.hasAttribute('id')).toBe(false);
			expect(panel.querySelector('template')!.content.querySelector('my-panel')?.hasAttribute('id')).toBe(false);
		}
		firstTemplate.content.querySelector('p')!.textContent = 'Changed';
		expect(secondTemplate.content.querySelector('p')?.textContent).toBe('Late definition');
		expect(errors).toEqual([]);
	});

	test('prepares element and fragment subtrees with saved services without revisiting earlier instances', () => {
		// Start with document traversal, then change and remove the original declaration.
		document.body.innerHTML = `
			<template id="my-choice" selectable><p>Saved content</p></template>
			<my-choice></my-choice>
		`;
		const templates = discoverTemplates(document, diagnostics);
		const originalRecords = expandInstances(document, templates, allocateId, guard);
		const original = originalRecords[0]!.element;
		original.querySelector('p')!.textContent = 'Player content';
		const originalParagraph = original.querySelector('p')!;
		const originalAttributes = Array.from(original.attributes, attribute => [attribute.name, attribute.value]);
		const declaration = document.querySelector('template')!;
		declaration.setAttribute('selectable', 'changed');
		declaration.innerHTML = '<p>Changed definition</p>';
		declaration.remove();

		// A later root can reuse its completed DOM ancestor's template; only active expansion calls cause cycles.
		const later = document.createElement('my-choice');
		original.append(later);
		const laterRecords = expandInstances(later, templates, allocateId, guard);
		// Fragment traversal also reaches instances inside ordinary containers.
		const fragment = document.createDocumentFragment();
		const container = document.createElement('section');
		container.innerHTML = '<my-choice></my-choice>';
		fragment.append(container, document.createElement('my-choice'));
		const fragmentRecords = expandInstances(fragment, templates, allocateId, guard);

		// Each operation returns only its own records and continues the same ID sequence from unchanged saved defaults.
		expect(laterRecords.map(record => record.element)).toEqual([later]);
		expect(fragmentRecords.map(record => record.element)).toEqual(Array.from(fragment.querySelectorAll('my-choice')));
		expect([originalRecords[0]!, ...laterRecords, ...fragmentRecords].map(record => record.element.id)).toEqual([
			'my-choice_1', 'my-choice_2', 'my-choice_3', 'my-choice_4',
		]);
		for (const record of [...laterRecords, ...fragmentRecords]) {
			expect(record.element.querySelector('p')?.textContent).toBe('Saved content');
			expect(record.element.getAttribute('selectable')).toBe('');
			expect(record.template).toBe(templates.get('my-choice')!);
		}
		expect(original.firstElementChild).toBe(originalParagraph);
		expect(originalParagraph.textContent).toBe('Player content');
		expect(Array.from(original.attributes, attribute => [attribute.name, attribute.value])).toEqual(originalAttributes);
		expect(errors).toEqual([]);
	});

	test('unwinds the active chain after a nested expansion throws so a later operation can use the same guard', () => {
		// Inject a controlled content-copy failure without changing any production service or saved declaration.
		document.body.innerHTML = `
			<template id="my-panel">
				<p>Parent started</p>
				<my-choice></my-choice>
			</template>
			<template id="my-choice"><h2>Recovered</h2></template>
		`;
		const templates = new Map(discoverTemplates(document, diagnostics));
		const saved = templates.get('my-choice')!;
		let fail = true;
		templates.set('my-choice', {
			...saved,
			cloneContent: () => {
				if (fail) throw new Error('Controlled content failure');
				return saved.cloneContent();
			},
		});
		const failed = document.createElement('my-panel');
		expect(() => expandInstances(failed, templates, allocateId, guard)).toThrow('Controlled content failure');
		expect(failed.querySelector('p')?.textContent).toBe('Parent started');

		// Retrying through a fresh subtree succeeds for both definitions rather than reporting a false cycle.
		fail = false;
		const later = document.createElement('my-panel');
		const records = expandInstances(later, templates, allocateId, guard);
		expect(records.map(record => record.element.localName)).toEqual(['my-panel', 'my-choice']);
		expect(later.querySelector('my-choice h2')?.textContent).toBe('Recovered');
		expect(errors).toEqual([]);
	});
});
