import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import type { ConfigurationKind } from '../src/configuration-data.ts';
import { readConfigurationDefinition } from '../src/configuration-reading.ts';
import { diagnostics, type ConfigurationDiagnostic } from '../src/diagnostics.ts';

describe('reusable configuration definitions', () => {
	let window: Window;
	let source: Element;
	let errors: ConfigurationDiagnostic[];
	let errorSpy: Mock<typeof diagnostics.error>;

	beforeEach(() => {
		window = new Window();
		source = (window.document as unknown as Document).createElement('wic-clipboard');
		errors = [];
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(diagnostic => { errors.push(diagnostic); });
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		await window.happyDOM.close();
	});

	function read(value: string, kind: ConfigurationKind = 'expression', name = 'configuration') {
		return readConfigurationDefinition(source, name, kind, value);
	}

	test('keeps expression parts, nested calls and operator spacing without substituting parameters', () => {
		const firstCopy = "copy\u00a0('@@gate', 'expression-@cost')";
		const secondCopy = 'copy("rules", "expression-price")';
		const text = `round(2 * ${firstCopy}, @precision)  ||  (enabled ? ${secondCopy} : @discount)`;
		expect(read(`  ${text}   `)).toEqual({
			kind: 'expression', text, parts: { segments: [
				'round(2 * ',
				{ id: '@@gate', attribute: 'expression-@cost', text: firstCopy },
				', @precision)  ||  (enabled ? ',
				{ id: 'rules', attribute: 'expression-price', text: secondCopy },
				' : @discount)',
			] },
		});
		expect(errors).toEqual([]);
	});

	test('preserves copy-like text inside escaped strings and identifiers', () => {
		const text = String.raw`selected("text\"copy('other', hide)") || copycat || @copy || 'copy("other", hide)'`;
		expect(read(text)).toEqual({ kind: 'expression', text, parts: { segments: [text] } });
		expect(errors).toEqual([]);
	});

	test('saves a source-check tree only for unchanged, copy-free expressions', () => {
		const text = "'@quoted'";
		expect(read(text)).toMatchObject({
			kind: 'expression', text,
			parts: { segments: [text], checked: { type: 'Literal', value: '@quoted' } },
		});
		expect(read('@unquoted')).toEqual({
			kind: 'expression', text: '@unquoted', parts: { segments: ['@unquoted'] },
		});
		expect(errors).toEqual([]);
	});

	test('decodes quoted copy addresses while preserving authored text', () => {
		const text = String.raw`copy('r\u0075les', "expression-\u0040(\x2c;)")`;
		expect(read(text)).toEqual({
			kind: 'expression', text,
			parts: { segments: [{ id: 'rules', attribute: 'expression-@(,;)', text }] },
		});
		expect(errors).toEqual([]);
	});

	test('reads punctuation inside a quoted HTML name as literal name characters', () => {
		const text = "copy('rules', 'expression-cost.+:@gold')";
		expect(read(text)).toEqual({
			kind: 'expression', text, parts: { segments: [{ id: 'rules', attribute: 'expression-cost.+:@gold', text }] },
		});
		expect(errors).toEqual([]);
	});

	test('preserves a single trailing comma after the last argument of an expression call', () => {
		const copy = "copy('rules', 'expression-price', )";
		const text = `round(${copy}, ) + floor(3, 1,) + ceil(1,)`;
		expect(read(text)).toEqual({
			kind: 'expression', text,
			parts: { segments: [
				'round(',
				{ id: 'rules', attribute: 'expression-price', text: copy },
				', ) + floor(3, 1,) + ceil(1,)',
			] },
		});
		expect(errors).toEqual([]);
	});

	test.each([true, false])('rejects a bare copy attribute with source syntax checking set to %s', checkSyntax => {
		const text = "copy('rules', expression-cost)";
		expect(readConfigurationDefinition(source, 'expression-test', 'expression', text, checkSyntax)).toBeNull();
		expect(readConfigurationDefinition(source, 'contributions', 'contributions', text, checkSyntax)).toMatchObject({
			items: [],
		});
		expect(errors.map(error => error.offendingPart)).toEqual([text, text]);
	});

	test.each([
		"copy(target, 'hide')",
		"copy(@target, 'hide')",
		"copy('a' + suffix, 'hide')",
		"copy('a', 'hide' + suffix)",
		"copy('a', hide + suffix)",
		"copy('a', floor(1))",
		"copy('a', 'hide', 'extra')",
		"copy('a', 'hide',,)",
		"copy('a', hide;extra)",
		"copy('a', hide=extra)",
		"copy('a', 'bad name')",
		String.raw`copy('a', 'bad\u002fattribute')`,
		String.raw`copy('a', 'bad\u0000attribute')`,
		String.raw`copy('a', 'bad\uFFFFattribute')`,
		String.raw`copy('a', 'bad\u{110000}')`,
		String.raw`copy('\xZ1', 'hide')`,
		"copy('a', '')",
		"copy('a', )",
		"copy('a',,)",
		"copy('a', 'hide'",
	])('rejects an invalid literal copy address: %s', text => {
		const original = `  3 + ${text}  `;
		expect(read(original)).toBeNull();
		expect(errors).toEqual([expect.objectContaining({
			source, attributeName: 'configuration', attributeValue: original, offendingPart: `3 + ${text}`,
		})]);
	});

	test.each([
		"copy('rules', 'hide') +",
		"copy('rules', 'hide') [0]",
		"copy('rules', 'hide')(2)",
		"copy('rules', 'hide') copy('other', 'hide')",
		"object.copy('rules', 'hide')",
		"copy?.('rules', 'hide')",
		"(copy)('rules', 'hide')",
		"copy('rules', 'hide') + (copy)('other', 'hide')",
		"@local ?? copy('rules', 'hide')",
		"2 << copy('rules', 'hide')",
		"1; copy('rules', 'hide')",
		"(copy('rules', 'hide'),)",
		"copy('rules', 'hide'),",
		"round(copy('rules', 'hide'), 2, 3)",
		"unknown(copy('rules', 'hide'))",
		"@ready ? true : [copy('rules', 'hide')]",
		String.raw`"bad\u00XX" == copy('rules', 'hide')`,
	])('checks expression syntax around copy operands: %s', text => {
		expect(read(text)).toBeNull();
		expect(errors).toHaveLength(1);
	});

	test('isolates malformed contributions and retains accepted duplicate labels in authored order', () => {
		const listCopy = "copy('rules', 'contributions-@list', )";
		const value = `  @score += copy('rules', 'expression-value') * 2; (( ${listCopy} ));` +
			" invalid-label += 3; copy(dynamic, 'contributions'); copy('rules', 'contributions',,); @score += unsupported(1);" +
			" @score += @@base; other += 'unfinished ; lost += 1";
		expect(read(value, 'contributions', 'contributions')).toEqual({
			kind: 'contributions',
			text: `@score += copy('rules', 'expression-value') * 2; (( ${listCopy} )); @score += @@base`,
			items: [
				{
					kind: 'entry', labelText: '@score', expressionText: "copy('rules', 'expression-value') * 2",
					expression: { segments: [
						{ id: 'rules', attribute: 'expression-value', text: "copy('rules', 'expression-value')" }, ' * 2',
					] },
				},
				{
					kind: 'copy',
					reference: { id: 'rules', attribute: 'contributions-@list', text: listCopy },
				},
				{ kind: 'entry', labelText: '@score', expressionText: '@@base', expression: { segments: ['@@base'] } },
			],
		});
		expect(errors).toHaveLength(5);
		expect(new Set(errors.map(error => error.offendingPart))).toEqual(new Set([
			'invalid-label += 3', "copy(dynamic, 'contributions')", "copy('rules', 'contributions',,)", '@score += unsupported(1)',
			"other += 'unfinished ; lost += 1",
		]));
		expect(errors.every(error => error.source === source && error.attributeValue === value &&
			error.attributeName === 'contributions')).toBe(true);
	});

	test('keeps optional group conditions and quoted group/color names in their source spelling', () => {
		const groups = String.raw`@hand; "\u0068and;:@tool": @enabled; bad-group; ''`;
		expect(read(groups, 'groups')).toEqual({
			kind: 'groups', text: String.raw`@hand; "\u0068and;:@tool": @enabled; ''`,
			items: [
				{ kind: 'entry', labelText: '@hand', expressionText: null, expression: null },
				{ kind: 'entry', labelText: String.raw`"\u0068and;:@tool"`, expressionText: '@enabled',
					expression: { segments: ['@enabled'] } },
				{ kind: 'entry', labelText: "''", expressionText: null, expression: null },
			],
		});
		const colors = String.raw`"@blue;:\x2d": true; selected: false; @selected: false`;
		expect(read(colors, 'colors')).toMatchObject({
			kind: 'colors', text: String.raw`"@blue;:\x2d": true; @selected: false`,
		});
		expect(errors.map(error => error.offendingPart)).toEqual(['bad-group', 'selected: false']);
	});

	test('accepts empty definitions and diagnoses malformed expressions and list items', () => {
		expect(read('  ', 'expression', 'selectable')).toEqual({ kind: 'expression', text: '', parts: null });
		expect(read('  ', 'expression', 'expression-empty')).toEqual({ kind: 'expression', text: '', parts: null });
		expect(read(' ; ; ', 'groups')).toEqual({ kind: 'groups', text: '', items: [] });
		expect(errors).toEqual([]);

		expect(read('[1]')).toBeNull();
		expect(read('round += 3; bad +=', 'contributions')).toEqual({ kind: 'contributions', text: '', items: [] });
		expect(errors.map(error => error.offendingPart).sort()).toEqual(['[1]', 'bad +=', 'round += 3']);
	});
});
