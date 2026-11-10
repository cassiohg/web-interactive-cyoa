import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import type { CapturedAttribute, CapturedAttributes, ConfigurationKind } from '../src/configuration-data.ts';
import { extractConfigurationAttribute } from '../src/configuration-extraction.ts';
import { diagnostics, type ConfigurationDiagnostic } from '../src/diagnostics.ts';
import { createIdAllocator } from '../src/id-allocator.ts';
import { createPreparation } from '../src/template-expansion.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import { createTemplateNestingGuard } from '../src/template-nesting.ts';

describe('configuration extraction', () => {
	let window: Window;
	let document: Document;
	let source: Element;
	let errors: ConfigurationDiagnostic[];
	let errorSpy: Mock<typeof diagnostics.error>;
	let warnSpy: Mock<typeof diagnostics.warn>;

	beforeEach(() => {
		// Each case owns its DOM and diagnostic collection, including direct stored-attribute fixtures.
		window = new Window();
		document = window.document as unknown as Document;
		source = document.createElement('my-choice');
		document.body.append(source);
		errors = [];
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(diagnostic => { errors.push(diagnostic); });
		warnSpy = spyOn(diagnostics, 'warn').mockImplementation(() => {});
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		warnSpy.mockRestore();
		// Release the fixture's DOM even when an assertion fails.
		await window.happyDOM.close();
	});

	/** Extracts one stored attribute without requiring its value to exist in the live DOM. */
	function extract(kind: ConfigurationKind, value: string, name = 'configuration', originalValue = value) {
		const attribute: CapturedAttribute = { kind, originalValue, resolvedValue: value };
		extractConfigurationAttribute(source, name, attribute);
		return attribute;
	}

	/** Prepares markup with the production discovery, substitution, capture, and extraction services. */
	function prepareMarkup(markup: string) {
		document.body.innerHTML = markup;
		const templates = discoverTemplates(document);
		const allocateId = createIdAllocator(document);
		const guard = createTemplateNestingGuard();
		return createPreparation(templates, allocateId, guard, false)(document);
	}

	test('trims scalar expressions while retaining their complete captured values and record identity', () => {
		const attribute: CapturedAttribute = {
			kind: 'expression', originalValue: '  @gold + (unknown ? 2 : 3)  ',
			resolvedValue: '  trip__gold + (unknown ? 2 : 3)  ',
		};
		const attributes: CapturedAttributes = new Map([['selectable', attribute]]);

		// Extraction adds source text in place; the caller's record remains the owner of both captured strings.
		for (const [name, attribute] of attributes) {
			extractConfigurationAttribute(source, name, attribute);
		}
		expect(attributes.get('selectable')).toBe(attribute);
		expect(attribute).toEqual({
			kind: 'expression', originalValue: '  @gold + (unknown ? 2 : 3)  ',
			resolvedValue: '  trip__gold + (unknown ? 2 : 3)  ',
			extracted: { expressionText: 'trip__gold + (unknown ? 2 : 3)' },
		});
		expect(errors).toEqual([]);
	});

	test('distinguishes absent configuration, empty values, and nonconfiguration controls', () => {
		const attributes: CapturedAttributes = new Map([
			['id', { kind: undefined, originalValue: 'choice', resolvedValue: 'choice' }],
			['limit', { kind: undefined, originalValue: '4', resolvedValue: '4' }],
			['empty-expression', { kind: 'expression', originalValue: '', resolvedValue: '' }],
			['expression', { kind: 'expression', originalValue: ' \t ', resolvedValue: ' \t ' }],
			['selected', { kind: 'contributions', originalValue: '', resolvedValue: '' }],
			['exclusive', { kind: 'groups', originalValue: ' ; ; ', resolvedValue: ' ; ; ' }],
			['colors', { kind: 'colors', originalValue: '  ', resolvedValue: '  ' }],
		]);

		for (const [name, attribute] of attributes) {
			extractConfigurationAttribute(source, name, attribute);
		}
		for (const name of ['id', 'limit']) {
			expect(attributes.get(name)).not.toHaveProperty('extracted');
		}
		for (const name of ['missing', 'missing-list']) expect(attributes.has(name)).toBe(false);
		expect(attributes.get('empty-expression')?.extracted).toEqual({ expressionText: '' });
		expect(attributes.get('expression')?.extracted).toEqual({ expressionText: '' });
		expect(attributes.get('selected')?.extracted).toEqual({ items: [] });
		expect(attributes.get('exclusive')?.extracted).toEqual({ items: [] });
		expect(attributes.get('colors')?.extracted).toEqual({ items: [] });
		expect(errors.map(error => error.attributeName)).toEqual(['selected', 'exclusive', 'colors']);
	});

	test.each([
		{ kind: 'contributions', name: 'selected', invalid: 'missing; gold +=', label: 'selected' },
		{ kind: 'groups', name: 'exclusive', invalid: ': true; group:', label: 'mutual exclusion group' },
		{ kind: 'colors', name: 'colors', invalid: 'missing; dark:', label: 'colors' },
	] as const)('reports authored-empty $name lists without adding empty errors for malformed items', fixture => {
		for (const value of ['', ' \t ', '; ;\n']) {
			errors.length = 0;
			const original = `authored @${fixture.name}`;
			const attribute = extract(fixture.kind, value, fixture.name, original);

			expect(attribute.extracted).toEqual({ items: [] });
			expect(errors).toHaveLength(1);
			expect(errors[0]!.source).toBe(source);
			expect(errors[0]!.attributeName).toBe(fixture.name);
			expect(errors[0]!.attributeValue).toBe(original);
			expect(errors[0]!.offendingPart).toBe(value);
			expect(errors[0]!.reason).toBe(`The ${fixture.label} list is empty.`);
		}

		// Item rejection can leave no surviving items, but the authored value was not an empty list.
		errors.length = 0;
		expect(extract(fixture.kind, fixture.invalid).extracted).toEqual({ items: [] });
		expect(errors).toHaveLength(2);
		expect(errors.every(error => error.reason !== `The ${fixture.label} list is empty.`)).toBe(true);
	});

	test('extracts contribution pairs without parsing expressions or applying duplicate precedence', () => {
		const attribute = extract('contributions', ` ; gold += 2 ; gold += tired ? 2 : 4;
			copy += unknown; weight += copy('rules', 'expression-weight'); broken-name += ( ; `);

		// Syntax and identifier validity belong to later validation, while source order and duplicates survive here.
		expect(attribute.extracted).toEqual({ items: [
			{ kind: 'entry', labelText: 'gold', expressionText: '2' },
			{ kind: 'entry', labelText: 'gold', expressionText: 'tired ? 2 : 4' },
			{ kind: 'entry', labelText: 'copy', expressionText: 'unknown' },
			{
				kind: 'entry', labelText: 'weight',
				expressionText: "copy('rules', 'expression-weight')",
			},
			{ kind: 'entry', labelText: 'broken-name', expressionText: '(' },
		] });
		expect(errors).toEqual([]);
	});

	test('preserves quoted separators and escaped spelling in contribution labels and expressions', () => {
		const value = String.raw`"gold;+=\"coin" += ready ? ";" : '+='; 'wood\';+=' += 3`;
		const attribute = extract('contributions', value);

		expect(attribute.extracted).toEqual({ items: [
			{
				kind: 'entry',
				labelText: String.raw`"gold;+=\"coin"`, expressionText: `ready ? ";" : '+='`,
			},
			{
				kind: 'entry',
				labelText: String.raw`'wood\';+='`, expressionText: '3',
			},
		] });
		expect(errors).toEqual([]);
	});

	test('extracts quoted and unquoted groups without confusing quoted names with standalone copies', () => {
		const attribute = extract('groups', String.raw` hand; tool: ready ? true : false; hand;
			'group:;name'; "escaped\";:": unknown; ''; "  ": false;
			"copy('source', 'exclusive')"; copy('source', 'exclusive'); 'copy': true `);

		expect(attribute.extracted).toEqual({ items: [
			{ kind: 'entry', labelText: 'hand', expressionText: null },
			{ kind: 'entry', labelText: 'tool', expressionText: 'ready ? true : false' },
			{ kind: 'entry', labelText: 'hand', expressionText: null },
			{ kind: 'entry', labelText: "'group:;name'", expressionText: null },
			{ kind: 'entry', labelText: String.raw`"escaped\";:"`, expressionText: 'unknown' },
			{ kind: 'entry', labelText: "''", expressionText: null },
			{ kind: 'entry', labelText: '"  "', expressionText: 'false' },
			{ kind: 'entry', labelText: `"copy('source', 'exclusive')"`, expressionText: null },
			{ kind: 'copy', expressionText: "copy('source', 'exclusive')" },
			{ kind: 'entry', labelText: "'copy'", expressionText: 'true' },
		] });
		expect(errors).toEqual([]);
	});

	test('uses the first unquoted color colon and retains quoted names for later decoding', () => {
		const attribute = extract('colors', String.raw`
			"tone:;\"bright" : ready ? 'red;blue' : "dark:light";
			'it\'s;blue': gold > 0; "path\\": true; copy(name): true; selected: true`);

		// A copy-like color label remains a local pair, and reserved color labels await semantic validation.
		expect(attribute.extracted).toEqual({ items: [
			{
				kind: 'entry',
				labelText: String.raw`"tone:;\"bright"`, expressionText: `ready ? 'red;blue' : "dark:light"`,
			},
			{
				kind: 'entry',
				labelText: String.raw`'it\'s;blue'`, expressionText: 'gold > 0',
			},
			{ kind: 'entry', labelText: String.raw`"path\\"`, expressionText: 'true' },
			{ kind: 'entry', labelText: 'copy(name)', expressionText: 'true' },
			{ kind: 'entry', labelText: 'selected', expressionText: 'true' },
		] });
		expect(errors).toEqual([]);
	});

	test.each(['contributions', 'groups', 'colors'] as const)(
		'retains standalone %s copies without validating their arguments or resolving targets', kind => {
			const value = `copy('missing', 'attribute'); (( copy(dynamic) )); copy(); copy('a', 'b', 'c');
				copy('rules;)', 'colors-look'); copy(flag ? 'a' : 'b', 'selected')`;
			const attribute = extract(kind, value);

			// Extraction distinguishes standalone calls from local pairs without imposing later copy contracts.
			expect(attribute.kind).toBe(kind);
			expect(attribute.extracted).toEqual({ items: [
				{ kind: 'copy', expressionText: "copy('missing', 'attribute')" },
				{ kind: 'copy', expressionText: '(( copy(dynamic) ))' },
				{ kind: 'copy', expressionText: 'copy()' },
				{ kind: 'copy', expressionText: "copy('a', 'b', 'c')" },
				{ kind: 'copy', expressionText: "copy('rules;)', 'colors-look')" },
				{ kind: 'copy', expressionText: "copy(flag ? 'a' : 'b', 'selected')" },
			] });
			expect(errors).toEqual([]);
		},
	);

	test.each([
		{
			kind: 'contributions', valid: 'gold += 2', invalid: ['missing', '+= 3', 'wood +='],
			entry: { kind: 'entry', labelText: 'gold', expressionText: '2' },
		},
		{
			kind: 'groups', valid: 'hand', invalid: [': true', 'tool :'],
			entry: { kind: 'entry', labelText: 'hand', expressionText: null },
		},
		{
			kind: 'colors', valid: 'bright: true', invalid: ['missing', ': true', 'dark:'],
			entry: { kind: 'entry', labelText: 'bright', expressionText: 'true' },
		},
	] as const)(
		'isolates malformed $kind items and reports their captured attribute context', ({ kind, valid, invalid, entry }) => {
			const resolved = [valid, ...invalid, valid].join('; ');
			const original = `authored @value for ${kind}`;
			const attribute = extract(kind, resolved, 'selected-rules', original);

			// Only malformed items disappear; each error retains the actual source and the complete original attribute.
			expect(attribute.kind).toBe(kind);
			expect(attribute.extracted).toEqual({ items: [entry, entry] });
			expect(errors).toHaveLength(invalid.length);
			expect(errors.map(error => error.offendingPart)).toEqual([...invalid]);
			for (const error of errors) {
				expect(error.source).toBe(source);
				expect(error.attributeName).toBe('selected-rules');
				expect(error.attributeValue).toBe(original);
				expect(error.reason.length).toBeGreaterThan(0);
			}
		},
	);

	test.each([
		{
			kind: 'contributions', valid: 'gold += 2', tail: `wood += 'unterminated; fake += 3`,
			entry: { kind: 'entry', labelText: 'gold', expressionText: '2' },
		},
		{
			kind: 'groups', valid: 'hand', tail: `tool: "unterminated; fake: true`,
			entry: { kind: 'entry', labelText: 'hand', expressionText: null },
		},
		{
			kind: 'colors', valid: 'bright: true', tail: `'unterminated; fake: true`,
			entry: { kind: 'entry', labelText: 'bright', expressionText: 'true' },
		},
	] as const)(
		'discards one unterminated $kind tail while preserving completed items', ({ kind, valid, tail, entry }) => {
			const value = `${valid}; ${tail}`;
			const attribute = extract(kind, value, 'rules');

			expect(attribute.kind).toBe(kind);
			expect(attribute.extracted).toEqual({ items: [entry] });
			expect(errors).toHaveLength(1);
			expect(errors[0]).toMatchObject({ source, attributeName: 'rules', attributeValue: value, offendingPart: tail });
		},
	);

	test('reads captured strings even after the owner is edited and detached', () => {
		source.setAttribute('selected', 'gold += 99');
		const attribute: CapturedAttribute = {
			kind: 'contributions', originalValue: '@gold += 2', resolvedValue: 'trip__gold += 2',
		};
		const attributes: CapturedAttributes = new Map([['selected', attribute]]);
		source.removeAttribute('selected');
		source.remove();

		for (const [name, attribute] of attributes) {
			extractConfigurationAttribute(source, name, attribute);
		}
		expect(attribute.extracted).toEqual({ items: [
			{ kind: 'entry', labelText: 'trip__gold', expressionText: '2' },
		] });
		expect(attribute.originalValue).toBe('@gold += 2');
		expect(attribute.resolvedValue).toBe('trip__gold += 2');
		expect(source.isConnected).toBe(false);
		expect(errors).toEqual([]);
	});

	test('validates reusable defaults before traversal and resolves captured values afterward', () => {
		let descendantVisited = false;
		warnSpy.mockImplementation(() => {
			descendantVisited = true;
			// The template's malformed item has already been reported, while receiver validation is pending.
			expect(errors).toHaveLength(1);
			document.querySelector('my-choice')!.setAttribute('selected', 'gold += 99');
		});
		const prepared = prepareMarkup(`
			<template id="my-choice" selected="@gold += 2; broken" selectable="@ready">
				<section scope="ignored"></section>
			</template>
			<section id="trip-a" scope>
				<my-choice id="@rope" colors="bright: @gold > 0; broken"></my-choice>
				<wic-clipboard id="rules" exclusive-gear="@hand" colors-look="bright: @gold > 0"></wic-clipboard>
				<wic-counter expression="@gold"></wic-counter>
			</section>
		`);
		const choice = document.querySelector('my-choice')!;
		const instance = prepared.instances.get(choice)!;
		const clipboard = Array.from(prepared.providedElements.keys()).find(owner => owner.localName === 'wic-clipboard')!;
		const counter = document.querySelector('wic-counter')!;

		expect(descendantVisited).toBe(true);
		expect(instance.attributes.get('selected')).toMatchObject({
			kind: 'contributions', originalValue: '@gold += 2', resolvedValue: 'trip_a__gold += 2',
			definition: { kind: 'contributions', items: [{ kind: 'entry', labelText: '@gold', expressionText: '2' }] },
			resolved: { kind: 'contributions', items: [
				{ kind: 'entry', labelText: 'trip_a__gold', label: 'trip_a__gold', expressionText: '2' },
			] },
		});
		expect(instance.attributes.get('selectable')?.resolved).toEqual({
			kind: 'expression', expressionText: 'trip_a__ready',
		});
		expect(instance.attributes.get('colors')).toMatchObject({
			originalValue: 'bright: @gold > 0; broken',
			resolvedValue: 'bright: trip_a__gold > 0',
		});
		expect(prepared.providedElements.get(clipboard)?.get('exclusive-gear')?.definition).toMatchObject({
			kind: 'groups', items: [{ kind: 'entry', labelText: '@hand', expressionText: null }],
		});
		expect(prepared.providedElements.get(clipboard)?.get('colors-look')?.definition).toMatchObject({
			kind: 'colors', items: [{ kind: 'entry', labelText: 'bright', expressionText: '@gold > 0' }],
		});
		expect(prepared.providedElements.get(counter)?.get('expression')?.resolved).toEqual({
			kind: 'expression', expressionText: 'trip_a__gold',
		});
		expect(choice.hasAttribute('selected')).toBe(false);
		expect(errors).toHaveLength(2);
		expect(errors[0]).toMatchObject({
			source: instance.template.element,
			attributeName: 'selected', attributeValue: '@gold += 2; broken', offendingPart: 'broken',
		});
		expect(errors[1]).toMatchObject({
			source: choice, attributeName: 'colors', attributeValue: 'bright: @gold > 0; broken', offendingPart: 'broken',
		});
	});
});
