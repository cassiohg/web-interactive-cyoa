import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import type { ConfigurationDiagnostic, Diagnostics } from '../src/diagnostics.ts';
import { createIdAllocator } from '../src/id-allocator.ts';
import { createTemplateNestingGuard } from '../src/template-nesting.ts';
import { createPreparation } from '../src/template-expansion.ts';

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
