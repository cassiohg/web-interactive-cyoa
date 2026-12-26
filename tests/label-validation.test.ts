import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import type { CapturedAttribute, ExtractedListEntry } from '../src/configuration-data.ts';
import { diagnostics } from '../src/diagnostics.ts';
import { parseListLabel, readListLabel, readQuotedString } from '../src/label-validation.ts';

describe('readQuotedString', () => {
	test.each([
		[String.raw`"tone:;\"bright"`, 'tone:;"bright'],
		[String.raw`'it\'s;blue'`, "it's;blue"],
		[String.raw`"path\\"`, 'path\\'],
		[String.raw`"C:\temp\\"`, 'C:\\temp\\'],
		[String.raw`'\'\":;\\\''`, "'\":;\\'"],
		["''", ''], ['"  spaced  "', '  spaced  '],
	])('decodes %j as %j', (text, decoded) => {
		expect(readQuotedString(text)).toBe(decoded);
	});

	test.each([
		String.raw`\b\f\n\r\t\v\0`, String.raw`\x41\u0042\u{1F600}\141\8\9\q`, String.raw`\xZZ\u12\u{110000}\{\}`,
		'a\\\nb', 'a\\\r\nb', 'a\nb',
	])('preserves literal text %j', value => {
		expect(readQuotedString(`"${value}"`)).toBe(value);
	});

	test.each([
		'unquoted', '"a" trailing', '"unterminated', "'unterminated", '"trailing\\', String.raw`"escaped\"`,
	])('rejects incomplete or malformed string %j', text => {
		expect(() => readQuotedString(text)).toThrow(SyntaxError);
	});
});

describe('readListLabel', () => {
	test.each(['contributions', 'groups', 'tallies'] as const)('accepts directly written identifiers for %s', kind => {
		for (const name of [
			'café', '𐐀name', '$value', '_value', 'a\u200Cb', 'a\u200Db', 'class', 'null', 'this',
			'constructor', 'toString', '__proto__', 'copy',
		]) {
			expect(readListLabel(kind, name)).toEqual({ label: name });
		}
	});

	test.each(['contributions', 'groups', 'tallies'] as const)('rejects invalid identifiers for %s', kind => {
		for (const name of [
			'bad-name', '0name', 'with space', 'true', 'false', '😀', '\u0301name',
			String.raw`\u0067old`, String.raw`\u{10400}name`, String.raw`a\u0030`,
		]) {
			expect(readListLabel(kind, name)).toEqual({ reason: 'Invalid WIC identifier label.' });
		}
	});

	test.each(['selected', 'selectable', 'locked', 'forceSelected', 'frozen', 'hidden', 'round', 'ceil', 'floor'])(
		'reserves the function name %s in counter labels', name => {
			expect(readListLabel('contributions', name)).toEqual({
				reason: `Counter label "${name}" is reserved for a WIC function.`,
			});
			expect(readListLabel('tallies', name)).toHaveProperty('reason', expect.any(String));
			expect(readListLabel('groups', name)).toEqual({ label: name });
		},
	);

	test.each(['groups', 'colors'] as const)('decodes quoted labels for %s and reports malformed ones', kind => {
		expect(readListLabel(kind, String.raw`"tone:;\x20é"`)).toEqual({ label: String.raw`tone:;\x20é` });
		expect(readListLabel(kind, "''")).toEqual({ label: '' });
		expect(readListLabel(kind, '"unfinished')).toEqual({
			reason: kind === 'groups' ? 'Invalid quoted group label.' : 'Invalid quoted color label.',
		});
	});

	test('applies each list format’s rules to quoted and unquoted labels', () => {
		expect(readListLabel('contributions', '"gold"')).toEqual({ reason: 'Invalid WIC identifier label.' });
		expect(readListLabel('tallies', '"hits"')).toEqual({ reason: 'Invalid WIC identifier label.' });
		expect(readListLabel('groups', '"true"')).toEqual({ label: 'true' });
		for (const name of ['Selected', 'hidden', 'copy(name)', 'has space', 'true', String.raw`unquoted\name`]) {
			expect(readListLabel('colors', name)).toEqual({ label: name });
		}
		expect(readListLabel('colors', 'bad:name')).toEqual({ reason: 'Invalid quoted color label.' });
	});

	test('keeps exact link label text after trimming without decoding or identifier restrictions', () => {
		for (const label of [
			'Attack', 'attack', 'team red', 'team  red', 'score += 3', 'key: value', 'round', 'true',
			'"quoted;label"', String.raw`"bad\xZZ"`, String.raw`'escaped\'quote'`, '😀', '__proto__',
		]) {
			expect(readListLabel('link', `  ${label}  `)).toEqual({ label });
		}
	});

	test.each(['selected', 'unselectable', 'locked', 'forceSelected', 'frozen'])(
		'rejects reserved color %s in authored or quoted spelling', name => {
			for (const spelling of [name, `"${name}"`]) {
				expect(readListLabel('colors', spelling)).toEqual({
					reason: `Color label "${name}" is reserved for an instance state.`,
				});
			}
		},
	);

	test.each(['error', '"error"'])('rejects the reserved configuration error color %s', spelling => {
		expect(readListLabel('colors', spelling)).toEqual({
			reason: 'Color label "error" is reserved for blocking configuration errors.',
		});
	});
});

describe('parseListLabel', () => {
	let window: Window;
	let source: Element;
	let errorSpy: Mock<typeof diagnostics.error>;

	beforeEach(() => {
		window = new Window();
		source = (window.document as unknown as Document).createElement('my-choice');
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(() => {});
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		await window.happyDOM.close();
	});

	test('stores a decoded label on the same item and accepts a previously validated empty label', () => {
		const attribute: CapturedAttribute = { kind: 'groups', originalValue: '""', resolvedValue: '""' };
		const item: ExtractedListEntry = { kind: 'entry', labelText: '""', expressionText: null };
		expect(parseListLabel('groups', item, source, 'exclusive', attribute)).toBe(true);
		expect(item).toEqual({ kind: 'entry', labelText: '""', label: '', expressionText: null });

		const validated = { ...item, labelText: 'invalid-label' };
		expect(parseListLabel('groups', validated, source, 'exclusive', attribute)).toBe(true);
		expect(validated.label).toBe('');
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test.each([
		{ kind: 'contributions', name: 'contributions', expression: '1', part: 'bad-label += 1' },
		{ kind: 'groups', name: 'exclusive', expression: '1', part: 'bad-label : 1' },
		{ kind: 'groups', name: 'exclusive', expression: null, part: 'bad-label' },
		{ kind: 'tallies', name: 'tallies', expression: '1', part: 'bad-label : 1' },
		{ kind: 'tallies', name: 'tallies', expression: null, part: 'bad-label' },
	] as const)('reports the rejected part $part in its original attribute', ({ kind, name, expression, part }) => {
		const attribute: CapturedAttribute = { kind, originalValue: 'authored @value', resolvedValue: part };
		const item: ExtractedListEntry = { kind: 'entry', labelText: 'bad-label', expressionText: expression };
		expect(parseListLabel(kind, item, source, name, attribute)).toBe(false);
		expect(item).not.toHaveProperty('label');
		expect(errorSpy.mock.calls).toEqual([[{
			source, attributeName: name, attributeValue: attribute.originalValue,
			offendingPart: part, reason: 'Invalid WIC identifier label.',
		}]]);
	});
});
