import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import type { CapturedAttribute, ConfigurationKind, ResolvedListEntry } from '../src/configuration-data.ts';
import { readConfiguration, serializeConfiguration } from '../src/configuration-reading.ts';
import { diagnostics, type ConfigurationDiagnostic } from '../src/diagnostics.ts';

describe('receiver configuration validation', () => {
	let window: Window;
	let source: Element;
	let errors: ConfigurationDiagnostic[];
	let errorSpy: Mock<typeof diagnostics.error>;

	beforeEach(() => {
		window = new Window();
		source = (window.document as unknown as Document).createElement('my-choice');
		errors = [];
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(diagnostic => { errors.push(diagnostic); });
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		await window.happyDOM.close();
	});

	function read(value: string | string[], kind: ConfigurationKind = 'expression', name = 'hide', element = source) {
		const attribute: CapturedAttribute = { kind, originalValue: 'saved', resolvedValue: 'saved' };
		readConfiguration(element, name, attribute, value);
		expect(attribute.originalValue).toBe('saved');
		return attribute;
	}

	test('distinguishes empty optional and required expressions from failed copies', () => {
		const optional = read('  ');
		expect(optional.resolved).toBeNull();
		expect(optional.rejected).toBeUndefined();
		expect(read(['', '']).rejected).toBe(true);
		expect(read(['1', ' + 2']).resolved).toBeNull();
		expect(errors).toEqual([]);

		const display = source.ownerDocument.createElement('wic-show');
		expect(read('', 'expression', 'expression', display).rejected).toBe(true);
		expect(errors).toHaveLength(1);
		expect(errors[0]?.source).toBe(display);
	});

	test('parses final expressions and reports the final invalid part with the saved attribute', () => {
		expect(read('  1 + 4  ').resolved).toMatchObject({
			kind: 'expression', expressionText: '1 + 4', expression: { type: 'BinaryExpression', operator: '+' },
		});
		expect(read('unknown(2)').rejected).toBe(true);
		expect(errors).toEqual([expect.objectContaining({
			source, attributeName: 'hide', attributeValue: 'saved', offendingPart: 'unknown(2)',
		})]);
	});

	test('keeps the last valid label after malformed, failed and invalid duplicates', () => {
		const result = read([
			'gold += 1; gold += 2; gold += ', '; bad; invalid-label += 2; gold += unknown(4); wood += 1',
		], 'contributions', 'contributions');
		expect(serializeConfiguration(result.resolved!)).toBe('gold += 2; wood += 1');
		expect(errors.map(error => error.offendingPart).sort()).toEqual(['bad', 'gold += unknown(4)', 'invalid-label += 2']);
		expect(errors.every(error => error.source === source && error.attributeValue === 'saved')).toBe(true);
	});

	test('decodes quoted labels, checks reserved names and preserves bare group conditions', () => {
		const groups = read('hand: false; "hand"; tool: true; bad-name', 'groups', 'exclusive');
		expect(serializeConfiguration(groups.resolved!)).toBe('"hand"; tool: true');
		const colors = read('selected: false; "blue;sky": true; error: 1', 'colors', 'colors');
		expect(serializeConfiguration(colors.resolved!)).toBe('"blue;sky": true');
		expect(errors.map(error => error.offendingPart)).toEqual(['bad-name', 'selected : false', 'error : 1']);
	});
});

describe('serializeConfiguration', () => {
	const one = { type: 'Literal', value: 1, raw: '1' } as const;
	const score: ResolvedListEntry = {
		kind: 'entry', label: 'score', labelText: 'score', expressionText: '1', expression: one,
	};

	test('uses accepted expression text and emits empty strings for null and empty lists', () => {
		expect(serializeConfiguration({ kind: 'expression', expressionText: '(1)', expression: one })).toBe('(1)');
		expect(serializeConfiguration(null)).toBe('');
		expect(serializeConfiguration({ kind: 'contributions', items: [] })).toBe('');
	});

	test('uses list separators, preserving quoted labels and omitted conditions', () => {
		const group: ResolvedListEntry = {
			kind: 'entry', label: 'kit', labelText: String.raw`"\u006bit"`, expressionText: null, expression: null,
		};
		const color = { ...score, label: 'warm-tone', labelText: "'warm-tone'" };
		expect(serializeConfiguration({ kind: 'contributions', items: [score, { ...score, label: 'gold', labelText: 'gold' }] }))
			.toBe('score += 1; gold += 1');
		expect(serializeConfiguration({ kind: 'groups', items: [group, score] })).toBe(String.raw`"\u006bit"; score: 1`);
		expect(serializeConfiguration({ kind: 'colors', items: [color] })).toBe("'warm-tone': 1");
	});
});
