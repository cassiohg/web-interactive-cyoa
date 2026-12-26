import { describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import { diagnostics } from '../src/diagnostics.ts';
import { readTemplateArguments, prepareTemplateArguments, substituteTemplateArguments } from '../src/template-arguments.ts';

describe('readTemplateArguments', () => {
	test('keeps literal fields and reports each rejected entry without losing earlier valid values', async () => {
		const window = new Window();
		const element = window.document.createElement('my-choice') as unknown as Element;
		const errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
		try {
			expect(readTemplateArguments(element, 'arguments')).toBeUndefined();
			for (const empty of ['', ' ;  ;\t;']) {
				element.setAttribute('arguments', empty);
				element.setAttribute('with', empty);
				expect(readTemplateArguments(element, 'arguments')).toBeUndefined();
				expect(readTemplateArguments(element, 'with')).toBeUndefined();
			}
			element.setAttribute('arguments', String.raw` ; Name; name: 3; Name: 4; 'a:;': ' C:\temp;\' '; value: x:y; ;`);
			expect([...readTemplateArguments(element, 'arguments')!]).toEqual([
				['Name', '4'], ['name', '3'], ['a:;', " C:\\temp;' "], ['value', 'x:y'],
			]);
			element.setAttribute('with', "x: prior; x: 'bad' tail; : 5; '': 1; missing; y:; 'bad' tail: 1; z: 'open");
			expect([...readTemplateArguments(element, 'with')!]).toEqual([['x', 'prior'], ['y', '']]);
			expect(errors.mock.calls.map(([error]) => error.offendingPart)).toEqual([
				"x: 'bad' tail", ': 5', "'': 1", 'missing', "'bad' tail: 1", "z: 'open",
			]);
		} finally {
			errors.mockRestore();
			await window.happyDOM.close();
		}
	});
});

describe('prepareTemplateArguments', () => {
	test('keeps distinct capitalizations', () => {
		const matcher = prepareTemplateArguments(['name', 'Name', 'names']);
		expect(matcher.source.split('|').sort()).toEqual(['Name', 'name', 'names']);
		expect('Name, name, names, NAME'.match(matcher)).toEqual(['Name', 'name', 'names']);
	});
});

describe('substituteTemplateArguments', () => {
	test('uses the leftmost match and the longest literal string starting there', () => {
		const matcher = prepareTemplateArguments(['a', 'ab', 'bcde', 'a.b', '[x]', 'a+b', '(c)|d']);
		const values = new Map([
			['a', '1'], ['ab', '2'], ['bcde', '3'], ['a.b', '4'], ['[x]', '5'], ['a+b', '6'], ['(c)|d', '7'],
		]);
		expect(substituteTemplateArguments('abcde a.b [x] a+b (c)|d axb', matcher, values)).toBe('2cde 4 5 6 7 1xb');
	});

	test('looks up names exactly and leaves inserted text literal across repeated passes', () => {
		const matcher = prepareTemplateArguments(['Name', 'name', 'names', 'other']);
		const value = "$& $1 $' $` $$ names";
		const values = new Map([['name', value], ['names', 'name']]);
		expect(substituteTemplateArguments('Name|name|names|other|NAME', matcher, values))
			.toBe(`|${value}|name||NAME`);
		expect(substituteTemplateArguments('Name: names', matcher)).toBe(': ');
		expect(substituteTemplateArguments('name', matcher, new Map([['name', 'John']]))).toBe('John');
	});
});
