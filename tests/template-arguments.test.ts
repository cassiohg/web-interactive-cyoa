import { describe, expect, test } from 'bun:test';
import { prepareTemplateArguments, substituteTemplateArguments } from '../src/template-arguments.ts';

describe('prepareTemplateArguments', () => {
	test.each([null, '', ' ;  ;\t;'])('skips an empty declaration %j', declaration => {
		expect(prepareTemplateArguments(declaration)).toBeUndefined();
	});

	test('trims entries, removes exact duplicates and keeps distinct capitalizations', () => {
		const matcher = prepareTemplateArguments(' name ; ; Name; name; names ;Name ')!;
		expect(matcher.source.split('|').sort()).toEqual(['Name', 'name', 'names']);
		expect('Name, name, names, NAME'.match(matcher)).toEqual(['Name', 'name', 'names']);
	});
});

describe('substituteTemplateArguments', () => {
	test('uses the leftmost match and the longest literal string starting there', () => {
		const matcher = prepareTemplateArguments('a; ab; bcde; a.b; [x]; a+b; (c)|d')!;
		const values = new Map([
			['a', '1'], ['ab', '2'], ['bcde', '3'], ['a.b', '4'], ['[x]', '5'], ['a+b', '6'], ['(c)|d', '7'],
		]);
		expect(substituteTemplateArguments('abcde a.b [x] a+b (c)|d axb', matcher, values)).toBe('2cde 4 5 6 7 1xb');
	});

	test('looks up names without case distinctions and leaves inserted text literal across repeated passes', () => {
		const matcher = prepareTemplateArguments('Name;name;names;other')!;
		const value = "$& $1 $' $` $$ names";
		const values = new Map([['name', value], ['names', 'name']]);
		expect(substituteTemplateArguments('Name|name|names|other|NAME', matcher, values))
			.toBe(`${value}|${value}|name||NAME`);
		expect(substituteTemplateArguments('Name: names', matcher)).toBe(': ');
		expect(substituteTemplateArguments('name', matcher, new Map([['name', 'John']]))).toBe('John');
	});
});
