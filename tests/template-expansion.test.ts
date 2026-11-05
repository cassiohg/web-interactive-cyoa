import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import type { ConfigurationDiagnostic, Diagnostics } from '../src/diagnostics.ts';
import { initializeDebugSettings } from '../src/debug-settings.ts';
import { createIdAllocator } from '../src/id-allocator.ts';
import { createTemplateNestingGuard, TEMPLATE_NESTING_LIMIT as limit } from '../src/template-nesting.ts';
import { expandInstance, createPreparation } from '../src/template-expansion.ts';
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

describe('createPreparation', () => {
	let window: Window;
	let document: Document;
	let errors: ConfigurationDiagnostic[];
	let diagnostics: Diagnostics;
	let allocateId: (element: Element) => string;
	let guard: ReturnType<typeof createTemplateNestingGuard>;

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
		guard = createTemplateNestingGuard(diagnostics);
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
			<template id="my-choice" selectable="true">
				<h2><placeholder for="title">Untitled</placeholder></h2>
			</template>
			<my-day>
				<replacement for="first-title"><b data-note="original">Tent</b></replacement>
			</my-day>
		`;
		const templates = discoverTemplates(document, diagnostics);
		const prepare = createPreparation(templates, allocateId, guard, diagnostics, false);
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
		const templates = discoverTemplates(document, diagnostics);
		const prepare = createPreparation(templates, allocateId, guard, diagnostics, false);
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

	test('ignores unused and discarded recursive definitions but limits nesting when the default survives', () => {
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
		const prepare = createPreparation(templates, allocateId, guard, diagnostics, false);
		const safeRecords = prepare(document).instances;
		expect(Array.from(safeRecords.keys(), element => element.localName)).toEqual(['branch-choice']);
		expect(document.querySelector('branch-choice p')?.textContent).toBe('Safe');
		expect(errors).toEqual([]);

		// The same saved definition reaches the limit when a later instance retains the recursive default.
		const later = document.createElement('branch-choice');
		const laterRecords = prepare(later).instances;
		expect(laterRecords.size).toBe(limit);
		expect(Array.from(laterRecords.keys())[0]!).toBe(later);
		expect(Array.from(laterRecords.keys())[limit - 1]!.querySelector('branch-choice')?.hasAttribute('id')).toBe(false);
		expect(errors[0]?.source).toBe(Array.from(laterRecords.keys())[limit - 1]!);
		expect(errors).toEqual([{
			source: Array.from(laterRecords.keys())[limit - 1]!,
			reason: 'Template nesting limit exceeded.',
			details: { templateId: 'branch-choice', limit },
		}]);
	});

	test('expands finite same-template nesting introduced by supplied content', () => {
		// Supplied content can nest another instance of the active template and still terminate normally.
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
		const prepare = createPreparation(templates, allocateId, guard, diagnostics, false);
		const records = prepare(document).instances;
		const parent = document.querySelector('my-choice')!;
		const nested = parent.querySelector('article > my-choice')!;

		// Both reached instances expand and register, consuming the nested replacement in its own scope.
		expect(Array.from(records.keys())).toEqual([parent, nested]);
		expect(nested.getAttribute('class')).toBe('authored');
		expect(nested.id).toBe('my-choice_2');
		expect(nested.querySelector('article > b')?.textContent).toBe('Nested source');
		expect(nested.querySelector('replacement')).toBeNull();
		expect(errors).toEqual([]);
	});

	test.each([limit, limit + 1])('enforces the limit on finite supplied nesting with %i instances', count => {
		// Build a finite chain whose authored IDs distinguish the diagnostic source from the refused instance.
		document.body.innerHTML = `
			<template id="MiXeD-Choice" selectable="true">
				<article><placeholder for="body">Default</placeholder></article>
			</template>
		`;
		const templates = discoverTemplates(document, diagnostics);
		const prepare = createPreparation(templates, allocateId, guard, diagnostics, false);
		const root = document.createElement('mixed-choice');
		root.id = 'finite-1';
		let deepest = root;
		for (let depth = 2; depth <= count; depth += 1) {
			const replacement = document.createElement('replacement');
			replacement.setAttribute('for', 'body');
			const instance = document.createElement('mixed-choice');
			instance.id = `finite-${depth}`;
			replacement.append(instance);
			deepest.append(replacement);
			deepest = instance;
		}
		deepest.innerHTML = '<replacement for="body"><b>Finite end</b></replacement>';
		const deepestMarkup = deepest.outerHTML;
		document.body.append(root);
		const records = prepare(root).instances;

		// The full allowance registers normally even when the next instance would have terminated the expansion.
		expect(records.size).toBe(limit);
		expect(Array.from(records.keys(), element => element.id)).toEqual(
			Array.from({ length: limit }, (_, index) => `finite-${index + 1}`),
		);
		expect(Array.from(records.values()).every(record => record.selectablePresent)).toBe(true);
		if (count === limit) {
			expect(root.querySelector(`#finite-${limit} article b`)?.textContent).toBe('Finite end');
			expect(root.querySelector('replacement')).toBeNull();
			expect(errors).toEqual([]);
		} else {
			const refused = root.querySelector(`#finite-${limit + 1}`)!;
			expect(refused.outerHTML).toBe(deepestMarkup);
			expect(refused.hasAttribute('selectable')).toBe(false);
			expect(errors[0]?.source).toBe(Array.from(records.keys())[limit - 1]!);
			expect(errors).toEqual([{
				source: Array.from(records.keys())[limit - 1]!,
				reason: 'Template nesting limit exceeded.',
				details: { templateId: 'MiXeD-Choice', limit },
			}]);
		}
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
		const templates = discoverTemplates(document, diagnostics);
		const prepare = createPreparation(templates, allocateId, guard, diagnostics, false);
		const records = prepare(root).instances;

		// Forwarded replacements terminate the recursive default after the expected finite nesting.
		expect(records.size).toBe(supplied ? 3 : 2);
		expect(Array.from(records.keys()).every(element => element.localName === 'list-choice')).toBe(true);
		expect(root.querySelector(supplied ? 'i' : 'b')?.textContent).toBe(supplied ? 'Forwarded end' : 'Default end');
		expect(root.querySelector('placeholder, replacement')).toBeNull();
		expect(errors).toEqual([]);
	});

	test('limits recursive replacement growth without requiring repeated identical content', () => {
		// Each level forwards the previous body beneath one more div, keeping fixture growth linear.
		document.body.innerHTML = `
			<template id="growing-choice">
				<growing-choice>
					<replacement for="body">
						<div>
							<placeholder for="body"><b>Seed</b></placeholder>
						</div>
					</replacement>
				</growing-choice>
			</template>
			<growing-choice></growing-choice>
		`;
		const templates = discoverTemplates(document, diagnostics);
		const prepare = createPreparation(templates, allocateId, guard, diagnostics, false);
		const records = prepare(document).instances;
		const refused = Array.from(records.keys())[limit - 1]!.querySelector('growing-choice')!;

		// Content growth does not evade the nesting bound or process the refused invocation's source.
		expect(records.size).toBe(limit);
		expect(refused.hasAttribute('id')).toBe(false);
		expect(refused.querySelectorAll('replacement > div')).toHaveLength(1);
		expect(refused.querySelectorAll('div')).toHaveLength(limit);
		expect(refused.querySelector('b')?.textContent).toBe('Seed');
		expect(errors[0]?.source).toBe(Array.from(records.keys())[limit - 1]!);
		expect(errors).toEqual([{
			source: Array.from(records.keys())[limit - 1]!,
			reason: 'Template nesting limit exceeded.',
			details: { templateId: 'growing-choice', limit },
		}]);
	});

	test('releases sibling counts while retaining the same-template ancestor in each branch allowance', () => {
		// Each finite branch could fill the allowance, but its active parent already consumes one slot.
		document.body.innerHTML = `
			<template id="branch-choice" selectable="true"><placeholder for="body">Default end</placeholder></template>
		`;
		const templates = discoverTemplates(document, diagnostics);
		const prepare = createPreparation(templates, allocateId, guard, diagnostics, false);
		const root = document.createElement('branch-choice');
		root.id = 'parent';
		const replacement = document.createElement('replacement');
		replacement.setAttribute('for', 'body');
		root.append(replacement);
		for (const name of ['left', 'right']) {
			const section = document.createElement('section');
			replacement.append(section);
			let container: Element = section;
			for (let depth = 1; depth <= limit; depth += 1) {
				const child = document.createElement('branch-choice');
				child.id = `${name}-${depth}`;
				container.append(child);
				const body = document.createElement('replacement');
				body.setAttribute('for', 'body');
				child.append(body);
				container = body;
			}
			container.innerHTML = '<b>Branch end</b>';
		}
		const records = prepare(root).instances;

		// Each branch gets the remaining slots and reports its own latest active instance rather than a stale sibling.
		expect(Array.from(records.keys(), element => element.id)).toEqual([
			'parent',
			...Array.from({ length: limit - 1 }, (_, index) => `left-${index + 1}`),
			...Array.from({ length: limit - 1 }, (_, index) => `right-${index + 1}`),
		]);
		for (const name of ['left', 'right']) {
			const refused = root.querySelector(`#${name}-${limit}`)!;
			expect(refused.hasAttribute('selectable')).toBe(false);
			expect(refused.querySelector('replacement b')?.textContent).toBe('Branch end');
		}
		for (const [index, name] of ['left', 'right'].entries()) {
			expect(errors[index]?.source).toBe(root.querySelector(`#${name}-${limit - 1}`)!);
		}
		expect(errors).toEqual(['left', 'right'].map(name => ({
			source: root.querySelector(`#${name}-${limit - 1}`)!,
			reason: 'Template nesting limit exceeded.',
			details: { templateId: 'branch-choice', limit },
		})));
	});

	test('retains the full direct recursive allowance per path and allows later independent attempts', () => {
		// The refused invocation includes authored content and a valid descendant that must remain untouched.
		document.body.innerHTML = `
			<template id="loop-choice" selectable="true">
				<p>Started</p>
				<loop-choice selected="points += 1">
					<b>Repeated authored content</b>
					<leaf-choice></leaf-choice>
				</loop-choice>
			</template>
			<template id="leaf-choice" selectable="true"><p>Leaf</p></template>
			<loop-choice></loop-choice>
			<loop-choice></loop-choice>
			<leaf-choice></leaf-choice>
		`;
		const templates = discoverTemplates(document, diagnostics);
		const prepare = createPreparation(templates, allocateId, guard, diagnostics, false);
		const records = prepare(document).instances;
		const roots = Array.from(document.body.children).filter(element => element.localName === 'loop-choice');

		// Completed siblings release their allowance; each fills it with started records before refusing its next child.
		expect(records.size).toBe(2 * limit + 1);
		expect(Array.from(records.keys()).filter(element => element.localName === 'loop-choice'))
			.toHaveLength(2 * limit);
		for (const root of roots) {
			const started = Array.from(records).filter(([element]) => element === root || root.contains(element));
			expect(started).toHaveLength(limit);
			expect(started.every(([element, record]) => record.selectablePresent && element.hasAttribute('id'))).toBe(true);
			expect(started.every(([element]) => element.firstElementChild?.textContent === 'Started')).toBe(true);
			const repeated = started[limit - 1]![0].querySelector('loop-choice')!;
			expect(root.querySelector('p')?.textContent).toBe('Started');
			expect(root.hasAttribute('selectable')).toBe(true);
			expect(repeated.hasAttribute('id')).toBe(false);
			expect(repeated.hasAttribute('selectable')).toBe(false);
			expect(repeated.getAttribute('selected')).toBe('points += 1');
			expect(repeated.querySelector('b')?.textContent).toBe('Repeated authored content');
			expect(repeated.querySelector('leaf-choice')?.hasAttribute('id')).toBe(false);
		}
		expect(Array.from(records.keys())[2 * limit]!.querySelector('p')?.textContent).toBe('Leaf');
		expect(Array.from(records.keys())[2 * limit]!.id).toBe(`leaf-choice_${2 * limit + 1}`);
		expect(errors[0]?.source).toBe(Array.from(records.keys())[limit - 1]!);
		expect(errors[1]?.source).toBe(Array.from(records.keys())[2 * limit - 1]!);
		const diagnosticSources = [
			Array.from(records.keys())[limit - 1]!, Array.from(records.keys())[2 * limit - 1]!,
		];
		expect(errors).toEqual(diagnosticSources.map(source => ({
			source,
			reason: 'Template nesting limit exceeded.',
			details: { templateId: 'loop-choice', limit },
		})));

		// Reusing the guard for another subtree is independent of earlier recursive attempts.
		const later = document.createElement('loop-choice');
		const laterRecords = prepare(later).instances;
		expect(laterRecords.size).toBe(limit);
		expect(Array.from(laterRecords.keys())[0]!).toBe(later);
		expect(later.querySelector('p')?.textContent).toBe('Started');
		expect(errors).toHaveLength(3);
		expect(errors[2]!.source).toBe(Array.from(laterRecords.keys())[limit - 1]!);
		expect(errors[2]!.details).toEqual({ templateId: 'loop-choice', limit });
	});

	test('shares the nesting allowance across the caller and alternating templates', () => {
		// The caller and every A or B invocation consume one slot on the same active expansion path.
		document.body.innerHTML = `
			<template id="my-caller">
				<header>Caller</header>
				<choice-a></choice-a>
			</template>
			<template id="choice-a" selectable="true">
				<h2>A</h2>
				<choice-b class="authored"><b>Unexpanded</b></choice-b>
			</template>
			<template id="choice-b" selected="points += 1">
				<h3>B</h3>
				<choice-a class="authored"><b>Unexpanded</b></choice-a>
			</template>
			<my-caller></my-caller>
		`;
		const templates = discoverTemplates(document, diagnostics);
		const prepare = createPreparation(templates, allocateId, guard, diagnostics, false);
		const records = prepare(document).instances;
		const aRecords = Array.from(records.keys()).filter(element => element.localName === 'choice-a');
		const bRecords = Array.from(records.keys()).filter(element => element.localName === 'choice-b');
		const last = Array.from(records.keys())[limit - 1]!;
		const refusedTag = limit % 2 === 0 ? 'choice-b' : 'choice-a';
		const repeated = last.querySelector(refusedTag)!;

		// The combined allowance retains all started ancestors and attributes refusal to its last active instance.
		expect(records.size).toBe(limit);
		expect(aRecords).toHaveLength(Math.ceil((limit - 1) / 2));
		expect(bRecords).toHaveLength(Math.floor((limit - 1) / 2));
		expect(document.querySelector('my-caller header')?.textContent).toBe('Caller');
		expect(document.querySelector('my-caller choice-a h2')?.textContent).toBe('A');
		expect(document.querySelector('my-caller choice-b h3')?.textContent).toBe('B');
		expect(Array.from(records.values())[1]!.selectablePresent).toBe(true);
		expect(Array.from(records.values())[2]!.selectedPresent).toBe(true);
		expect(repeated.hasAttribute('id')).toBe(false);
		expect(repeated.getAttribute('class')).toBe('authored');
		expect(repeated.hasAttribute('selectable')).toBe(false);
		expect(repeated.hasAttribute('selected')).toBe(false);
		expect(repeated.children).toHaveLength(1);
		expect(repeated.querySelector('b')?.textContent).toBe('Unexpanded');
		expect(errors[0]?.source).toBe(last);
		expect(errors).toEqual([{
			source: last,
			reason: 'Template nesting limit exceeded.',
			details: { templateId: refusedTag, limit },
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
		const prepare = createPreparation(templates, allocateId, guard, diagnostics, false);
		const records = prepare(document).instances;
		const panels = Array.from(document.querySelectorAll('my-panel'));
		const firstTemplate = panels[0]!.querySelector('template')!;
		const secondTemplate = panels[1]!.querySelector('template')!;

		// Copied declarations and recursion within their native fragments neither initialize nor report.
		expect(Array.from(records.keys())).toEqual(panels);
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
			<template id="my-choice" selectable="true"><p>Saved content</p></template>
			<my-choice></my-choice>
		`;
		const templates = discoverTemplates(document, diagnostics);
		const prepare = createPreparation(templates, allocateId, guard, diagnostics, false);
		const originalRecords = prepare(document).instances;
		const original = Array.from(originalRecords.keys())[0]!;
		original.querySelector('p')!.textContent = 'Player content';
		const originalParagraph = original.querySelector('p')!;
		const originalAttributes = Array.from(original.attributes, attribute => [attribute.name, attribute.value]);
		const declaration = document.querySelector('template')!;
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
			expect(element.getAttribute('selectable')).toBe('true');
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
			const templates = discoverTemplates(document, diagnostics);
			const prepare = createPreparation(templates, allocateId, guard, diagnostics, settings.keepConfigurations);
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

			// Preparation removes only directives that it processes and retains other configuration for later stages.
			for (const element of [section, choice, counter, unknown]) {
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
			expect(choice.getAttribute('selected')).toBe('year__tokens += 1');
			expect(counter.getAttribute('expression')).toBe('year__tokens');
			expect(result.instances.get(choice)!.template).toBe(templates.get('my-choice')!);
			expect(result.instances.get(choice)!.selectedPresent).toBe(true);
			expect(Array.from(result.providedElements.keys())).toEqual([counter]);
			expect(Array.from(result.instances.keys())).toEqual([choice]);
			expect(Array.from(result.instances.get(choice)!.attributes.keys())).toEqual(['id', 'selected']);
			expect(result.instances.get(choice)?.attributes.get('id')).toMatchObject({
				kind: undefined, originalValue: '@choice', resolvedValue: 'year__choice',
			});
			expect(result.instances.get(choice)?.attributes.get('selected')).toMatchObject({
				kind: 'contributions', originalValue: '@tokens += 1', resolvedValue: 'year__tokens += 1',
			});
			expect(result.instances.get(choice)?.attributes.has('selectable')).toBe(false);
			expect(result.providedElements.get(counter)?.get('id')).toMatchObject({
				kind: undefined, originalValue: '@display', resolvedValue: 'year__display',
			});
			expect(result.providedElements.get(counter)?.get('expression')).toMatchObject({
				kind: 'expression', originalValue: '@tokens', resolvedValue: 'year__tokens',
			});
			expect(templates.get('my-choice')!.attributes.get('scope')).toBe('');
			expect(templates.get('my-choice')!.attributes.get('wic-dynamic')).toBe('title');
			expect(templates.get('my-choice')!.cloneContent().querySelector('a')!.getAttribute('wic-dynamic')).toBe('href');

			// Later subtree preparation follows the same saved flag and the cached ancestor identity.
			section.id = 'edited';
			const later = document.createElement('my-choice');
			later.id = '@later';
			section.append(later);
			prepare(later);
			const laterLink = later.querySelector('a')!;
			expect(later.id).toBe('year__later');
			expect(later.hasAttribute('scope')).toBe(keepConfigurations);
			expect(later.getAttribute('selected')).toBe('year__tokens += 1');
			expect(later.getAttribute('wic-dynamic')).toBe('title');
			expect(laterLink.getAttribute('href')).toBe('#year__later__tokens');
			expect(laterLink.getAttribute('wic-dynamic')).toBe(keepConfigurations ? 'href' : null);
			expect(settings.keepConfigurations).toBe(keepConfigurations);
			expect(errors).toEqual([]);
		});
	}

	test('resolves expanded defaults and replacements using each instance ancestor scope', () => {
		// Defaults and supplied content join the traversal before their dynamic values are resolved.
		document.body.innerHTML = `
			<template id="my-week" scope selected="@tokens += 1">
				<wic-counter expression="@tokens"></wic-counter>
				<placeholder for="link"><a href="#@default">Default</a></placeholder>
			</template>
			<section id="year-a" scope>
				<my-week id="@week">
					<replacement for="link">
						<a id="@link" href="#@tokens" title="@untouched" wic-dynamic="id;href">Supplied</a>
						<a id="@plain" href="#@plain">Plain</a>
					</replacement>
				</my-week>
			</section>
		`;
		const templates = discoverTemplates(document, diagnostics);
		const result = createPreparation(templates, allocateId, guard, diagnostics, false)(document);
		const week = document.querySelector('my-week')!;
		const counter = week.querySelector('wic-counter')!;
		const [link, plain] = Array.from(week.querySelectorAll('a'));

		// The instance excludes its own scope, while descendants use its already resolved ID.
		expect(week.id).toBe('year_a__week');
		expect(week.getAttribute('selected')).toBe('year_a__tokens += 1');
		expect(counter.getAttribute('expression')).toBe('year_a__week__tokens');
		expect(link!.id).toBe('year_a__week__link');
		expect(link!.getAttribute('href')).toBe('#year_a__week__tokens');
		expect(link!.getAttribute('title')).toBe('@untouched');
		expect(plain!.id).toBe('@plain');
		expect(plain!.getAttribute('href')).toBe('#@plain');
		expect(Array.from(result.instances.keys())).toContain(week);
		expect(result.instances.get(week)!.selectedPresent).toBe(true);
		expect(result.instances.get(week)?.attributes.get('id')).toMatchObject({
			kind: undefined, originalValue: '@week', resolvedValue: 'year_a__week',
		});
		expect(result.instances.get(week)?.attributes.get('selected')).toMatchObject({
			kind: 'contributions', originalValue: '@tokens += 1', resolvedValue: 'year_a__tokens += 1',
		});
		expect(result.providedElements.get(counter)?.get('expression')).toMatchObject({
			kind: 'expression', originalValue: '@tokens', resolvedValue: 'year_a__week__tokens',
		});
		expect(result.instances.has(link!) || result.providedElements.has(link!)).toBe(false);
		expect(result.instances.has(plain!) || result.providedElements.has(plain!)).toBe(false);
		for (const element of [document.querySelector('section')!, week]) {
			expect(element.hasAttribute('scope')).toBe(false);
		}
		expect(link!.hasAttribute('wic-dynamic')).toBe(false);
		expect(templates.get('my-week')!.attributes.get('scope')).toBe('');
		expect(templates.get('my-week')!.attributes.get('selected')).toBe('@tokens += 1');
		expect(errors).toEqual([]);
	});

	test('shares scope allocation with instances and distinguishes empty IDs from missing scope depth', () => {
		// Keep ignored scope values and missing-depth errors observable without replacing shared services.
		const warnings: ConfigurationDiagnostic[] = [];
		diagnostics.warn = diagnostic => { warnings.push(diagnostic); };
		document.body.innerHTML = `
			<template id="my-choice" selected="@tokens += 1"></template>
			<section scope=" ignored ">
				<my-choice></my-choice>
			</section>
			<aside id="" scope>
				<wic-counter expression="@tokens + @@missing"></wic-counter>
			</aside>
		`;
		const templates = discoverTemplates(document, diagnostics);
		const result = createPreparation(templates, allocateId, guard, diagnostics, false)(document);
		const section = document.querySelector('section')!;
		const choice = document.querySelector('my-choice')!;
		const emptyScope = document.querySelector('aside')!;
		const counter = document.querySelector('wic-counter')!;

		// The empty authored ID consumes no number and still supplies the nearest scope.
		expect(section.id).toBe('section_1');
		expect(choice.id).toBe('my-choice_2');
		expect(choice.getAttribute('selected')).toBe('section_1__tokens += 1');
		expect(emptyScope.id).toBe('');
		expect(counter.getAttribute('expression')).toBe('__tokens + __missing');
		expect(result.providedElements.get(counter)?.get('expression')).toMatchObject({
			kind: 'expression', originalValue: '@tokens + @@missing', resolvedValue: '__tokens + __missing',
		});
		expect(section.hasAttribute('scope')).toBe(false);
		expect(emptyScope.hasAttribute('scope')).toBe(false);
		expect(warnings[0]?.source).toBe(section);
		expect(warnings).toEqual([{
			source: section,
			attributeName: 'scope',
			attributeValue: ' ignored ',
			reason: 'The scope attribute ignores its value.',
		}]);
		expect(errors[0]?.source).toBe(counter);
		expect(errors).toEqual([{
			source: counter,
			attributeName: 'expression',
			attributeValue: '@tokens + @@missing',
			reason: 'Dynamic parameter scope depth exceeds the available ancestor scopes.',
			offendingPart: '@@',
			details: { requestedDepth: 2, availableDepth: 1 },
		}]);
	});

	test('captures every provided type and substitutes only supported dynamic configuration values', () => {
		// Preparation collects plain configurations and removes processed ordinary directives immediately.
		document.body.innerHTML = `
			<section id="bag-a" scope>
				<wic-counter expression="tokens"></wic-counter>
				<wic-clipboard></wic-clipboard>
				<wic-cloner location="#target" template="my-choice" limit="@limit" mode="@mode"></wic-cloner>
				<wic-cloner-remover for="plain" order="@order"></wic-cloner-remover>
				<wic-summary selector="my-choice"></wic-summary>
				<wic-reset></wic-reset>
				<wic-counter id="@display" expression="@tokens" colors="rich: @tokens > 0"></wic-counter>
				<wic-clipboard expression-test="@tokens" selected-test="@tokens += 1"></wic-clipboard>
				<a href="#plain" wic-dynamic="href">Plain directive</a>
				<span wic-dynamic></span>
				<wic-debug id="@debug" scope wic-dynamic="id" keep-configurations="@keep"></wic-debug>
				<wic-unknown id="@unknown" scope wic-dynamic="id" expression="@tokens"></wic-unknown>
				<template id="my-choice"><wic-reset></wic-reset></template>
			</section>
		`;
		const templates = discoverTemplates(document, diagnostics);
		const result = createPreparation(templates, allocateId, guard, diagnostics, false)(document);
		const section = document.querySelector('section')!;
		const provided = Array.from(section.children).slice(0, 8);
		const counter = provided[6]!;
		const clipboard = provided[7]!;

		// Capture includes plain configuration values; enum, limit, and order text remains unsubstituted.
		expect(Array.from(result.providedElements.keys())).toEqual(provided);
		expect(result.instances.size).toBe(0);
		expect(counter.id).toBe('bag_a__display');
		expect(counter.getAttribute('expression')).toBe('bag_a__tokens');
		expect(counter.getAttribute('colors')).toBe('rich: bag_a__tokens > 0');
		expect(clipboard.getAttribute('expression-test')).toBe('bag_a__tokens');
		expect(clipboard.getAttribute('selected-test')).toBe('bag_a__tokens += 1');
		expect(result.providedElements.get(counter)?.get('id')).toMatchObject({
			kind: undefined, originalValue: '@display', resolvedValue: 'bag_a__display',
		});
		expect(result.providedElements.get(counter)?.get('expression')).toMatchObject({
			kind: 'expression', originalValue: '@tokens', resolvedValue: 'bag_a__tokens',
		});
		expect(result.providedElements.get(counter)?.get('colors')).toMatchObject({
			kind: 'colors', originalValue: 'rich: @tokens > 0', resolvedValue: 'rich: bag_a__tokens > 0',
		});
		expect(result.providedElements.get(clipboard)?.get('expression-test')).toMatchObject({
			kind: 'expression', originalValue: '@tokens', resolvedValue: 'bag_a__tokens',
		});
		expect(result.providedElements.get(clipboard)?.get('selected-test')).toMatchObject({
			kind: 'contributions', originalValue: '@tokens += 1', resolvedValue: 'bag_a__tokens += 1',
		});
		const expectedNames = [
			['expression'],
			[],
			['location', 'template', 'limit', 'mode'],
			['for', 'order'],
			['selector'],
			[],
		];
		provided.slice(0, 6).forEach((element, index) => {
			const attributes = result.providedElements.get(element)!;
			expect(Array.from(attributes.keys()).sort()).toEqual([...expectedNames[index]!].sort());
			for (const [name, attribute] of attributes) {
				const expectedValue = element.getAttribute(name)!;
				expect(attribute.originalValue).toBe(expectedValue);
				expect(attribute.resolvedValue).toBe(expectedValue);
			}
		});
		expect(provided[2]!.getAttribute('limit')).toBe('@limit');
		expect(provided[2]!.getAttribute('mode')).toBe('@mode');
		expect(provided[3]!.getAttribute('order')).toBe('@order');
		for (const element of section.querySelectorAll('wic-debug, wic-unknown')) {
			expect(element.id).toBe(element.localName === 'wic-debug' ? '@debug' : '@unknown');
			expect(element.hasAttribute('scope')).toBe(false);
			expect(element.getAttribute('wic-dynamic')).toBe('id');
			expect(result.instances.has(element) || result.providedElements.has(element)).toBe(false);
		}
		expect(document.querySelector('wic-debug')!.getAttribute('keep-configurations')).toBe('@keep');
		expect(section.hasAttribute('scope')).toBe(false);
		for (const element of section.querySelectorAll('a, span')) {
			expect(element.hasAttribute('wic-dynamic')).toBe(false);
		}
		expect(errors).toEqual([]);
	});

	test('leaves native template contents inert and excludes provided elements in discarded defaults', () => {
		// Only surviving replacement content participates in preparation.
		document.body.innerHTML = `
			<template id="my-panel">
				<template scope wic-dynamic="id">
					<wic-counter id="@inert" expression="@tokens" scope wic-dynamic="id"></wic-counter>
					<a href="#@inert" wic-dynamic="href">Inert</a>
				</template>
				<placeholder for="body">
					<wic-counter expression="@@discarded" scope wic-dynamic="id"></wic-counter>
				</placeholder>
			</template>
			<my-panel>
				<replacement for="body"><wic-reset></wic-reset></replacement>
			</my-panel>
		`;
		const templates = discoverTemplates(document, diagnostics);
		const saved = templates.get('my-panel')!;
		const result = createPreparation(templates, allocateId, guard, diagnostics, false)(document);
		const panel = document.querySelector('my-panel')!;
		const inertTemplate = panel.querySelector('template')!;
		const inertCounter = inertTemplate.content.querySelector('wic-counter')!;
		const reset = panel.querySelector('wic-reset')!;

		// Native content keeps its authored attributes and never enters any preparation collection.
		expect(Array.from(result.providedElements.keys())).toEqual([reset]);
		expect(inertTemplate.hasAttribute('id')).toBe(false);
		expect(inertTemplate.getAttribute('scope')).toBe('');
		expect(inertTemplate.getAttribute('wic-dynamic')).toBe('id');
		expect(inertCounter.id).toBe('@inert');
		expect(inertCounter.getAttribute('expression')).toBe('@tokens');
		expect(inertCounter.getAttribute('scope')).toBe('');
		expect(inertCounter.getAttribute('wic-dynamic')).toBe('id');
		expect(inertTemplate.content.querySelector('a')!.getAttribute('wic-dynamic')).toBe('href');
		const discarded = saved.cloneContent().querySelector('placeholder > wic-counter')!;
		expect(discarded.getAttribute('scope')).toBe('');
		expect(discarded.getAttribute('wic-dynamic')).toBe('id');
		expect(result.providedElements.get(inertCounter)).toBeUndefined();
		expect(panel.querySelector('wic-counter')).toBeNull();
		expect(errors).toEqual([]);
	});

	test('refuses nested invocations before processing their scope, dynamic values or provided descendants', () => {
		// A short internal allowance isolates refusal ordering without another hundred-level fixture.
		document.body.innerHTML = `
			<template id="my-parent">
				<child-choice scope selected="@tokens += 1">
					<wic-counter expression="@tokens"></wic-counter>
					<a href="#@tokens" wic-dynamic="href">Untouched</a>
				</child-choice>
			</template>
			<template id="Child-Choice" selectable="true"><p>Expanded</p></template>
			<my-parent></my-parent>
		`;
		const templates = discoverTemplates(document, diagnostics);
		const shortGuard = createTemplateNestingGuard(diagnostics, 1);
		const result = createPreparation(templates, allocateId, shortGuard, diagnostics, false)(document);
		const parent = document.querySelector('my-parent')!;
		const refused = parent.querySelector('child-choice')!;
		const counter = refused.querySelector('wic-counter')!;
		const link = refused.querySelector('a')!;

		// Refusal reports the last active source and saved declaration ID, leaving the refused subtree unregistered.
		expect(Array.from(result.instances.keys())).toEqual([parent]);
		expect(result.providedElements.size).toBe(0);
		expect(refused.hasAttribute('id')).toBe(false);
		expect(refused.hasAttribute('selectable')).toBe(false);
		expect(refused.getAttribute('scope')).toBe('');
		expect(refused.getAttribute('selected')).toBe('@tokens += 1');
		expect(counter.getAttribute('expression')).toBe('@tokens');
		expect(link.getAttribute('href')).toBe('#@tokens');
		expect(link.getAttribute('wic-dynamic')).toBe('href');
		for (const element of [refused, counter, link]) {
			expect(result.instances.has(element) || result.providedElements.has(element)).toBe(false);
		}
		expect(errors[0]?.source).toBe(parent);
		expect(errors).toEqual([{
			source: parent,
			reason: 'Template nesting limit exceeded.',
			details: { templateId: 'Child-Choice', limit: 1 },
		}]);
	});

	test('prepares later subtrees using saved scope IDs along their current ancestor chain', () => {
		// Preparation saves scope identities before removing their attributes and before external DOM edits.
		document.body.innerHTML = `
			<template id="my-choice" selected="@tokens += 1" exclusive="@@group"><p>Saved</p></template>
			<section id="first-year" scope>
				<article id="saved-week" scope><my-choice id="@original"></my-choice></article>
			</section>
			<aside id="second-year" scope></aside>
		`;
		const templates = discoverTemplates(document, diagnostics);
		const prepare = createPreparation(templates, allocateId, guard, diagnostics, false);
		const scopes = Array.from(document.querySelectorAll('[scope]'));
		const initial = prepare(document);
		const original = document.querySelector('my-choice')!;
		const paragraph = original.querySelector('p')!;
		const originalMarkup = original.outerHTML;
		const inner = document.querySelector('article')!;
		const destination = document.querySelector('aside')!;
		for (const scope of scopes) {
			expect(scope.hasAttribute('scope')).toBe(false);
			scope.id = `edited-${scope.localName}`;
		}
		destination.append(inner);
		const later = document.createElement('my-choice');
		later.id = '@later';
		inner.append(later);
		const result = prepare(later);

		// New values use retained identities but the moved scope's actual outer ancestor.
		expect(later.id).toBe('saved_week__later');
		expect(later.getAttribute('selected')).toBe('saved_week__tokens += 1');
		expect(later.getAttribute('exclusive')).toBe('second_year__group');
		expect(Array.from(result.instances.keys())).toEqual([later]);
		expect(result.instances.get(later)!.template).toBe(templates.get('my-choice')!);
		expect(result.instances.get(later)?.attributes.get('id')).toMatchObject({
			kind: undefined, originalValue: '@later', resolvedValue: 'saved_week__later',
		});
		expect(result.instances.get(later)?.attributes.get('selected')).toMatchObject({
			kind: 'contributions', originalValue: '@tokens += 1', resolvedValue: 'saved_week__tokens += 1',
		});
		expect(result.instances.get(later)?.attributes.get('exclusive')).toMatchObject({
			kind: 'groups', originalValue: '@@group', resolvedValue: 'second_year__group',
		});
		expect(result.instances.has(original) || result.providedElements.has(original)).toBe(false);
		expect(result.providedElements.size).toBe(0);
		expect(original.outerHTML).toBe(originalMarkup);
		expect(original.firstElementChild).toBe(paragraph);
		expect(Array.from(initial.instances.keys())).toContain(original);
		expect(initial.instances.get(original)!.selectedPresent).toBe(true);
		expect(initial.instances.get(original)?.attributes.get('selected')).toMatchObject({
			kind: 'contributions', originalValue: '@tokens += 1', resolvedValue: 'saved_week__tokens += 1',
		});
		expect(errors).toEqual([]);
	});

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
		const templates = discoverTemplates(document, diagnostics);
		const prepare = createPreparation(templates, allocateId, guard, diagnostics, false);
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
		expect(choice.getAttribute('selected')).toBe('tokens += 1');
		expect(counter.id).toBe('literal@year__display');
		expect(counter.getAttribute('expression')).toBe('tokens');
		expect(link.getAttribute('href')).toBe('#literal@year__choice');
		expect(Array.from(initial.instances.keys())).toEqual([choice]);
		expect(initial.instances.get(choice)!.selectedPresent).toBe(true);
		expect(initial.instances.get(choice)?.attributes.get('id')).toMatchObject({
			kind: undefined, originalValue: '@choice', resolvedValue: 'literal@year__choice',
		});
		expect(errors).toEqual([]);
	});

	test('unwinds the active chain after a nested expansion throws so a later operation can use the same guard', () => {
		// Inject a controlled content-copy failure without changing any production service or saved declaration.
		document.body.innerHTML = `
			<template id="my-panel">
				<p>Parent started</p>
				<my-choice></my-choice>
			</template>
			<template id="my-choice">
				<placeholder for="body"><h2>Recovered</h2></placeholder>
			</template>
		`;
		const templates = new Map(discoverTemplates(document, diagnostics));
		const prepare = createPreparation(templates, allocateId, guard, diagnostics, false);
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
		expect(() => prepare(failed).instances).toThrow('Controlled content failure');
		expect(failed.querySelector('p')?.textContent).toBe('Parent started');

		// The test disables the controlled failure and calls the same preparation function on a new my-panel element.
		// The preparation function must expand the new my-panel and nested my-choice instances using the saved definitions.
		// The nesting guard must restore its active count and source element after the earlier exception, so the failed
		// attempt cannot consume the new expansion's nesting allowance or remain the source of its diagnostics.
		fail = false;
		const later = document.createElement('my-panel');
		const records = prepare(later).instances;
		expect(Array.from(records.keys(), element => element.localName)).toEqual(['my-panel', 'my-choice']);
		expect(later.querySelector('my-choice h2')?.textContent).toBe('Recovered');

		// A full finite allowance remains available after the failure and successful retry.
		const chain = document.createElement('my-choice');
		let deepest = chain;
		for (let depth = 2; depth <= limit; depth += 1) {
			const source = document.createElement('replacement');
			source.setAttribute('for', 'body');
			const child = document.createElement('my-choice');
			source.append(child);
			deepest.append(source);
			deepest = child;
		}
		const chainRecords = prepare(chain).instances;
		expect(chainRecords.size).toBe(limit);
		expect(Array.from(chainRecords.keys())[limit - 1]!.querySelector('h2')?.textContent).toBe('Recovered');
		expect(errors).toEqual([]);
	});
});

describe('scope preparation during traversal', () => {
	let window: Window;
	let document: Document;
	let allocateId: ReturnType<typeof createIdAllocator>;
	let prepare: ReturnType<typeof createPreparation>;
	let warnings: ConfigurationDiagnostic[];
	let errors: ConfigurationDiagnostic[];
	let diagnostics: Diagnostics;

	beforeEach(() => {
		// Isolate scope elements, shared allocation state and diagnostic output for each test.
		window = new Window();
		// Bridge Happy DOM's declarations to the browser DOM types at the fixture boundary.
		document = window.document as unknown as Document;
		allocateId = createIdAllocator(document);
		warnings = [];
		errors = [];
		diagnostics = {
			error: diagnostic => { errors.push(diagnostic); },
			warn: diagnostic => { warnings.push(diagnostic); },
			stateChange: () => {},
		};
		prepare = createPreparation(
			new Map(), allocateId, createTemplateNestingGuard(diagnostics), diagnostics, true,
		);
	});

	afterEach(async () => {
		// Release each isolated window even when an assertion fails.
		await window.happyDOM.close();
	});

	test('leaves an element without scope unchanged and consumes no automatic ID', () => {
		// An unrelated element must not acquire an ID or advance the shared allocator.
		const element = document.createElement('section');
		element.setAttribute('class', 'ordinary');
		const original = element.outerHTML;
		prepare(element);
		expect(element.outerHTML).toBe(original);
		expect(allocateId(document.createElement('p'))).toBe('p_1');
		expect(warnings).toEqual([]);
		expect(errors).toEqual([]);
	});

	test('recognizes a bare scope and assigns a missing ID without a warning', () => {
		// Presence with an empty value establishes a scope and leaves the authored setting available.
		const element = document.createElement('section');
		element.setAttribute('scope', '');
		prepare(element);
		expect(element.id).toBe('section_1');
		expect(element.getAttribute('scope')).toBe('');
		expect(warnings).toEqual([]);
		expect(errors).toEqual([]);
	});

	test('uses the same ID sequence as other consumers and scope element types', () => {
		// A preceding instance allocation and two scope elements all share the supplied service.
		expect(allocateId(document.createElement('my-choice'))).toBe('my-choice_1');
		const section = document.createElement('section');
		const aside = document.createElement('aside');
		section.setAttribute('scope', '');
		aside.setAttribute('scope', '');
		prepare(section);
		expect(section.id).toBe('section_2');
		prepare(aside);
		expect(aside.id).toBe('aside_3');
	});

	test('preserves an assigned scope ID on repeated preparation without consuming another number', () => {
		// Rechecking the same element retains its identity for later callers.
		const element = document.createElement('section');
		element.setAttribute('scope', '');
		prepare(element);
		expect(element.id).toBe('section_1');
		prepare(element);
		expect(element.id).toBe('section_1');
		expect(allocateId(document.createElement('p'))).toBe('p_2');
	});

	test.each(['authored-id', '', '@child'])('preserves authored ID %j without advancing allocation', id => {
		// Scope handling preserves even empty or dynamic authored IDs for later processing.
		const element = document.createElement('section');
		element.id = id;
		element.setAttribute('scope', '');
		prepare(element);
		expect(element.id).toBe(id);
		expect(element.getAttribute('id')).toBe(id);
		expect(allocateId(document.createElement('p'))).toBe('p_1');
	});

	test.each(['ignored-name', 'false', ' \t '])('warns about ignored scope value %j after assigning an ID', value => {
		// Non-empty values do not disable or name the scope; warnings retain their exact authored text.
		const element = document.createElement('section');
		element.setAttribute('scope', value);
		prepare(element);
		expect(element.id).toBe('section_1');
		expect(element.getAttribute('scope')).toBe(value);
		expect(warnings).toEqual([{
			source: element,
			attributeName: 'scope',
			attributeValue: value,
			reason: expect.stringContaining('ignores its value'),
		}]);
		expect(warnings[0]?.source).toBe(element);
		expect(errors).toEqual([]);
	});

	test('reports the source element without replacing its authored empty ID', () => {
		// Reporting retains the scope element itself and leaves the authored empty ID untouched.
		const element = document.createElement('article');
		element.id = '';
		element.setAttribute('scope', 'ignored-name');
		prepare(element);
		expect(element.id).toBe('');
		expect(element.getAttribute('id')).toBe('');
		expect(warnings).toEqual([{
			source: element,
			attributeName: 'scope',
			attributeValue: 'ignored-name',
			reason: expect.stringContaining('ignores its value'),
		}]);
		expect(warnings[0]?.source).toBe(element);
	});
});
