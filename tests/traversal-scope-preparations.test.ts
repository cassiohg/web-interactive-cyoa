import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import { diagnostics, type ConfigurationDiagnostic } from '../src/diagnostics.ts';
import { allocateId } from '../src/id-allocator.ts';
import { createTemplateNestingGuard } from '../src/template-nesting.ts';
import { createTestPreparation } from './fixtures/element-preparation.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import { nextIdNumber } from './fixtures/id-sequence.ts';

describe('scope preparation during traversal', () => {
	let window: Window;
	let document: Document;
	let prepare: ReturnType<typeof createTestPreparation>;
	let warnings: ConfigurationDiagnostic[];
	let errors: ConfigurationDiagnostic[];
	let errorSpy: Mock<typeof diagnostics.error>;
	let warnSpy: Mock<typeof diagnostics.warn>;

	beforeEach(() => {
		// Isolate scope elements and diagnostic output for each test.
		window = new Window();
		// Bridge Happy DOM's declarations to the browser DOM types at the fixture boundary.
		document = window.document as unknown as Document;
		warnings = [];
		errors = [];
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(diagnostic => { errors.push(diagnostic); });
		warnSpy = spyOn(diagnostics, 'warn').mockImplementation(diagnostic => { warnings.push(diagnostic); });
		prepare = createTestPreparation(
			new Map(), createTemplateNestingGuard(), true,
		);
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		warnSpy.mockRestore();
		// Release each isolated window even when an assertion fails.
		await window.happyDOM.close();
	});

	test('leaves an element without scope unchanged and consumes no automatic ID', () => {
		const next = nextIdNumber(document);
		// An unrelated element must not acquire an ID or advance the shared allocator.
		const element = document.createElement('section');
		element.setAttribute('class', 'ordinary');
		const original = element.outerHTML;
		prepare(element);
		expect(element.outerHTML).toBe(original);
		expect(allocateId(document.createElement('p'))).toBe(`p_${next}`);
		expect(warnings).toEqual([]);
		expect(errors).toEqual([]);
	});

	test('recognizes a bare scope and assigns a missing ID without a warning', () => {
		const next = nextIdNumber(document);
		// Presence with an empty value establishes a scope and leaves the authored setting available.
		const element = document.createElement('section');
		element.setAttribute('scope', '');
		prepare(element);
		expect(element.id).toBe(`section_${next}`);
		expect(element.getAttribute('scope')).toBe('');
		expect(warnings).toEqual([]);
		expect(errors).toEqual([]);
	});

	test.each(['authored-id', '', '@child'])('preserves authored ID %j without advancing allocation', id => {
		const next = nextIdNumber(document);
		// Scope handling preserves even empty or dynamic authored IDs for later processing.
		const element = document.createElement('section');
		element.id = id;
		element.setAttribute('scope', '');
		prepare(element);
		expect(element.id).toBe(id);
		expect(element.getAttribute('id')).toBe(id);
		expect(allocateId(document.createElement('p'))).toBe(`p_${next}`);
	});

	test.each(['ignored-name', 'false', ' \t '])('warns about ignored scope value %j after assigning an ID', value => {
		const next = nextIdNumber(document);
		// Non-empty values do not disable or name the scope; warnings retain their exact authored text.
		const element = document.createElement('section');
		element.setAttribute('scope', value);
		prepare(element);
		expect(element.id).toBe(`section_${next}`);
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

describe('scope propagation across expansion and later preparation', () => {
	let window: Window;
	let document: Document;
	let errors: ConfigurationDiagnostic[];
	let errorSpy: Mock<typeof diagnostics.error>;
	let warnSpy: Mock<typeof diagnostics.warn>;
	let guard: ReturnType<typeof createTemplateNestingGuard>;

	beforeEach(() => {
		// Use actual preparation services in an isolated document for each integration case.
		window = new Window();
		// Happy DOM's declarations differ from lib.dom; bridge only at the fixture boundary.
		document = window.document as unknown as Document;
		errors = [];
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(diagnostic => { errors.push(diagnostic); });
		warnSpy = spyOn(diagnostics, 'warn').mockImplementation(() => {});
		guard = createTemplateNestingGuard();
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		warnSpy.mockRestore();
		// Release the isolated DOM even when an assertion fails.
		await window.happyDOM.close();
	});

	test('shares scope allocation with instances and distinguishes empty IDs from missing scope depth', () => {
		const next = nextIdNumber(document);
		// Scope creation shares allocation with expansion, and an empty ID still occupies a scope level.
		document.body.innerHTML = `
			<template id="my-choice" selected="@tokens += 1"></template>
			<section scope>
				<my-choice></my-choice>
			</section>
			<aside id="" scope>
				<wic-counter expression="@tokens + @@missing"></wic-counter>
			</aside>
		`;
		const templates = discoverTemplates(document);
		const result = createTestPreparation(templates, guard, false)(document);
		const section = document.querySelector('section')!;
		const choice = document.querySelector('my-choice')!;
		const emptyScope = document.querySelector('aside')!;
		const counter = document.querySelector('wic-counter')!;

		// The empty authored ID consumes no number and still supplies the nearest scope.
		expect(section.id).toBe(`section_${next}`);
		expect(choice.id).toBe(`my-choice_${next + 1}`);
		expect(choice.hasAttribute('selected')).toBe(false);
		expect(result.instances.get(choice)?.attributes.get('selected')?.resolvedValue).toBe(`section_${next}__tokens += 1`);
		expect(emptyScope.id).toBe('');
		expect(counter.hasAttribute('expression')).toBe(false);
		expect(result.providedElements.get(counter)?.get('expression')?.resolvedValue).toBe('__tokens + __missing');
		expect(section.hasAttribute('scope')).toBe(false);
		expect(emptyScope.hasAttribute('scope')).toBe(false);
		expect(errors).toHaveLength(1);
		expect(errors[0]?.source).toBe(counter);
		expect(errors[0]?.offendingPart).toBe('@@');
		expect(errors[0]?.details).toEqual({ requestedDepth: 2, availableDepth: 1 });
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
		const templates = discoverTemplates(document);
		const prepare = createTestPreparation(templates, guard, false);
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
		expect(later.hasAttribute('selected')).toBe(false);
		expect(later.hasAttribute('exclusive')).toBe(false);
		expect(result.instances.get(later)?.attributes.get('selected')?.resolvedValue).toBe('saved_week__tokens += 1');
		expect(result.instances.get(later)?.attributes.get('exclusive')?.resolvedValue).toBe('second_year__group');
		expect(Array.from(result.instances.keys())).toEqual([later]);
		expect(result.instances.get(later)!.template).toBe(templates.get('my-choice')!);
		expect(result.instances.has(original) || result.providedElements.has(original)).toBe(false);
		expect(result.providedElements.size).toBe(0);
		expect(original.outerHTML).toBe(originalMarkup);
		expect(original.firstElementChild).toBe(paragraph);
		expect(Array.from(initial.instances.keys())).toContain(original);
		expect(initial.instances.get(original)!.selectedPresent).toBe(true);
		expect(errors).toEqual([]);
	});
});
