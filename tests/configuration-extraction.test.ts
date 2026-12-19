import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import type { CapturedAttribute, CapturedAttributes, ConfigurationKind } from '../src/configuration-data.ts';
import { extractConfigurationAttribute } from '../src/configuration-extraction.ts';
import { diagnostics, type ConfigurationDiagnostic } from '../src/diagnostics.ts';

describe('configuration extraction', () => {
	let window: Window;
	let document: Document;
	let source: Element;
	let errors: ConfigurationDiagnostic[];
	let errorSpy: Mock<typeof diagnostics.error>;

	beforeEach(() => {
		// Each case owns its DOM and diagnostic collection, including direct stored-attribute fixtures.
		window = new Window();
		document = window.document as unknown as Document;
		source = document.createElement('my-choice');
		document.body.append(source);
		errors = [];
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(diagnostic => { errors.push(diagnostic); });
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		// Release the fixture's DOM even when an assertion fails.
		await window.happyDOM.close();
	});

	/** Extracts one stored attribute without requiring its value to exist in the live DOM. */
	function extract(kind: ConfigurationKind, value: string, name = 'configuration', originalValue = value) {
		const attribute: CapturedAttribute = { kind, originalValue, resolvedValue: value };
		extractConfigurationAttribute(source, name, attribute);
		return attribute;
	}

	test('trims scalar expressions while retaining their complete captured values and record identity', () => {
		const attribute: CapturedAttribute = {
			kind: 'expression', originalValue: '  @gold + (unknown ? 2 : 3)  ',
			resolvedValue: '  _trip_gold + (unknown ? 2 : 3)  ',
		};
		const attributes: CapturedAttributes = new Map([['selectable', attribute]]);

		// Extraction adds source text in place; the caller's record remains the owner of both captured strings.
		for (const [name, attribute] of attributes) {
			extractConfigurationAttribute(source, name, attribute);
		}
		expect(attributes.get('selectable')).toBe(attribute);
		expect(attribute).toEqual({
			kind: 'expression', originalValue: '  @gold + (unknown ? 2 : 3)  ',
			resolvedValue: '  _trip_gold + (unknown ? 2 : 3)  ',
			extracted: { expressionText: '_trip_gold + (unknown ? 2 : 3)' },
		});
		expect(errors).toEqual([]);
	});

	test('distinguishes empty values from nonconfiguration controls', () => {
		const attributes: CapturedAttributes = new Map([
			['id', { kind: undefined, originalValue: 'choice', resolvedValue: 'choice' }],
			['limit', { kind: undefined, originalValue: '4', resolvedValue: '4' }],
			['empty-expression', { kind: 'expression', originalValue: '', resolvedValue: '' }],
			['expression', { kind: 'expression', originalValue: ' \t ', resolvedValue: ' \t ' }],
			['contributions', { kind: 'contributions', originalValue: '', resolvedValue: '' }],
			['exclusive', { kind: 'groups', originalValue: ' ; ; ', resolvedValue: ' ; ; ' }],
			['colors', { kind: 'colors', originalValue: '  ', resolvedValue: '  ' }],
		]);

		for (const [name, attribute] of attributes) {
			extractConfigurationAttribute(source, name, attribute);
		}
		for (const name of ['id', 'limit']) {
			expect(attributes.get(name)).not.toHaveProperty('extracted');
		}
		expect(attributes.get('empty-expression')?.extracted).toEqual({ expressionText: '' });
		expect(attributes.get('expression')?.extracted).toEqual({ expressionText: '' });
		expect(attributes.get('contributions')?.extracted).toEqual({ items: [] });
		expect(attributes.get('exclusive')?.extracted).toEqual({ items: [] });
		expect(attributes.get('colors')?.extracted).toEqual({ items: [] });
		expect(errors).toEqual([]);
	});

	test.each([
		{ kind: 'contributions', name: 'contributions', invalid: 'missing; gold +=' },
		{ kind: 'groups', name: 'exclusive', invalid: ': true; group:' },
		{ kind: 'colors', name: 'colors', invalid: 'missing; dark:' },
		{ kind: 'tallies', name: 'tallies', invalid: ': 1; recent:' },
	] as const)('accepts empty $name lists and reports each malformed item', fixture => {
		for (const value of ['', ' \t ', '; ;\n']) {
			expect(extract(fixture.kind, value, fixture.name).extracted).toEqual({ items: [] });
		}
		expect(errors).toEqual([]);

		expect(extract(fixture.kind, fixture.invalid, fixture.name).extracted).toEqual({ items: [] });
		expect(errors.map(error => error.offendingPart)).toEqual(fixture.invalid.split('; '));
	});

	test('extracts bare tallies and explicit sizes without treating a conditional colon as a separator', () => {
		const attribute = extract('tallies', 'hits; recent: ready ? 2 : 4; hits: 1; : 2; empty: ; after: 3', 'tallies');
		expect(attribute.extracted).toEqual({ items: [
			{ kind: 'entry', labelText: 'hits', expressionText: null },
			{ kind: 'entry', labelText: 'recent', expressionText: 'ready ? 2 : 4' },
			{ kind: 'entry', labelText: 'hits', expressionText: '1' },
			{ kind: 'entry', labelText: 'after', expressionText: '3' },
		] });
		expect(errors.map(error => error.offendingPart)).toEqual([': 2', 'empty:']);
	});

	test('discards tally items containing failed copies and preserves independently valid neighbors', () => {
		const attribute: CapturedAttribute = { kind: 'tallies', originalValue: 'saved', resolvedValue: 'saved' };
		extractConfigurationAttribute(source, 'tallies', attribute, [
			'first; broken: ', '; middle: 2; alsoBroken', '; last: 1',
		]);
		expect(attribute.extracted).toEqual({ items: [
			{ kind: 'entry', labelText: 'first', expressionText: null },
			{ kind: 'entry', labelText: 'middle', expressionText: '2' },
			{ kind: 'entry', labelText: 'last', expressionText: '1' },
		] });
		expect(errors).toEqual([]);
	});

	test('extracts complete link labels as exact trimmed text without parsing separators inside each item', () => {
		const attribute = extract('link', String.raw` attack; Attack; team red; key: value; score += 3;
			"quoted;label"; "bad\xZZ"; "{rules:link}"; 'escaped\'quote'; attack `, 'link');
		expect(attribute.extracted).toEqual({ items: [
			{ kind: 'entry', labelText: 'attack', expressionText: null },
			{ kind: 'entry', labelText: 'Attack', expressionText: null },
			{ kind: 'entry', labelText: 'team red', expressionText: null },
			{ kind: 'entry', labelText: 'key: value', expressionText: null },
			{ kind: 'entry', labelText: 'score += 3', expressionText: null },
			{ kind: 'entry', labelText: '"quoted;label"', expressionText: null },
			{ kind: 'entry', labelText: String.raw`"bad\xZZ"`, expressionText: null },
			{ kind: 'entry', labelText: '"{rules:link}"', expressionText: null },
			{ kind: 'entry', labelText: String.raw`'escaped\'quote'`, expressionText: null },
			{ kind: 'entry', labelText: 'attack', expressionText: null },
		] });
		expect(errors).toEqual([]);
	});

	test('ignores empty link segments and isolates items interrupted by failed copies', () => {
		for (const value of ['', ' \t ', '; ;\n']) {
			expect(extract('link', value, 'link').extracted).toEqual({ items: [] });
		}
		const attribute: CapturedAttribute = { kind: 'link', originalValue: 'saved', resolvedValue: 'saved' };
		extractConfigurationAttribute(source, 'link', attribute, [
			' first ; partial', 'tail; middle; broken ', '; last ',
		]);
		expect(attribute.extracted).toEqual({ items: [
			{ kind: 'entry', labelText: 'first', expressionText: null },
			{ kind: 'entry', labelText: 'middle', expressionText: null },
			{ kind: 'entry', labelText: 'last', expressionText: null },
		] });
		expect(errors).toEqual([]);
	});

	test('extracts contribution pairs without parsing expressions or applying duplicate precedence', () => {
		const attribute = extract('contributions', ` ; gold += 2 ; gold += tired ? 2 : 4;
			copy += unknown; weight += {rules:expression-weight}; broken-name += ( ; `);

		// Syntax and identifier validity belong to later validation, while source order and duplicates survive here.
		expect(attribute.extracted).toEqual({ items: [
			{ kind: 'entry', labelText: 'gold', expressionText: '2' },
			{ kind: 'entry', labelText: 'gold', expressionText: 'tired ? 2 : 4' },
			{ kind: 'entry', labelText: 'copy', expressionText: 'unknown' },
			{
				kind: 'entry', labelText: 'weight',
				expressionText: '{rules:expression-weight}',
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

	test('preserves quoted and unquoted group labels after copying', () => {
		const attribute = extract('groups', String.raw` hand; tool: ready ? true : false; hand;
			'group:;name'; "escaped\";:": unknown; ''; "  ": false;
			"{source:exclusive}"; copy; 'copy': true `);

		expect(attribute.extracted).toEqual({ items: [
			{ kind: 'entry', labelText: 'hand', expressionText: null },
			{ kind: 'entry', labelText: 'tool', expressionText: 'ready ? true : false' },
			{ kind: 'entry', labelText: 'hand', expressionText: null },
			{ kind: 'entry', labelText: "'group:;name'", expressionText: null },
			{ kind: 'entry', labelText: String.raw`"escaped\";:"`, expressionText: 'unknown' },
			{ kind: 'entry', labelText: "''", expressionText: null },
			{ kind: 'entry', labelText: '"  "', expressionText: 'false' },
			{ kind: 'entry', labelText: '"{source:exclusive}"', expressionText: null },
			{ kind: 'entry', labelText: 'copy', expressionText: null },
			{ kind: 'entry', labelText: "'copy'", expressionText: 'true' },
		] });
		expect(errors).toEqual([]);
	});

	test('uses the first unquoted color colon and retains quoted names for later decoding', () => {
		const attribute = extract('colors', String.raw`
			"tone:;\"bright" : ready ? 'red;blue' : "dark:light";
			'it\'s;blue': gold > 0; "path\\": true; '{source:colors}': true; selected: true`);

		// Quoting preserves the copy address as a literal color label, and reserved labels await semantic validation.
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
			{ kind: 'entry', labelText: "'{source:colors}'", expressionText: 'true' },
			{ kind: 'entry', labelText: 'selected', expressionText: 'true' },
		] });
		expect(errors).toEqual([]);
	});

	test('skips marked entries before checking pairs, including a label or a tail with bad syntax', () => {
		const attribute: CapturedAttribute = { kind: 'colors', originalValue: 'rules', resolvedValue: 'rules' };
		extractConfigurationAttribute(source, 'colors', attribute, [
			'first: true; invalid', ': ; "a;b": 1; ', '', 'missing; last: false; "unfinished', 'still failed',
		]);
		expect(attribute.extracted).toEqual({ items: [
			{ kind: 'entry', labelText: 'first', expressionText: 'true' },
			{ kind: 'entry', labelText: '"a;b"', expressionText: '1' },
			{ kind: 'entry', labelText: 'last', expressionText: 'false' },
		] });
		expect(errors).toEqual([]);
	});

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
		{
			kind: 'tallies', valid: 'hits', invalid: [': 1', 'recent:'],
			entry: { kind: 'entry', labelText: 'hits', expressionText: null },
		},
	] as const)(
		'isolates malformed $kind items and reports their captured attribute context', ({ kind, valid, invalid, entry }) => {
			const resolved = [valid, ...invalid, valid].join('; ');
			const original = `authored @value for ${kind}`;
			const attribute = extract(kind, resolved, 'contributions-rules', original);

			// Only malformed items disappear; each error retains the actual source and the complete original attribute.
			expect(attribute.kind).toBe(kind);
			expect(attribute.extracted).toEqual({ items: [entry, entry] });
			expect(errors).toHaveLength(invalid.length);
			expect(errors.map(error => error.offendingPart)).toEqual([...invalid]);
			for (const error of errors) {
				expect(error.source).toBe(source);
				expect(error.attributeName).toBe('contributions-rules');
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
		{
			kind: 'tallies', valid: 'hits', tail: `recent: 'unterminated; fake: 2`,
			entry: { kind: 'entry', labelText: 'hits', expressionText: null },
		},
		{
			kind: 'link', valid: 'attack', tail: `team 'unterminated; fake`,
			entry: { kind: 'entry', labelText: 'attack', expressionText: null },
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
		source.setAttribute('contributions', 'gold += 99');
		const attribute: CapturedAttribute = {
			kind: 'contributions', originalValue: '@gold += 2', resolvedValue: '_trip_gold += 2',
		};
		const attributes: CapturedAttributes = new Map([['contributions', attribute]]);
		source.removeAttribute('contributions');
		source.remove();

		for (const [name, attribute] of attributes) {
			extractConfigurationAttribute(source, name, attribute);
		}
		expect(attribute.extracted).toEqual({ items: [
			{ kind: 'entry', labelText: '_trip_gold', expressionText: '2' },
		] });
		expect(attribute.originalValue).toBe('@gold += 2');
		expect(attribute.resolvedValue).toBe('_trip_gold += 2');
		expect(source.isConnected).toBe(false);
		expect(errors).toEqual([]);
	});
});
