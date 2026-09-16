import { expect, test } from 'bun:test';
import { parse } from './helpers';

test('all action names, negations, ancestor targets, and IDs containing colons', () => {
	for (const action of ['selected', 'hidden', 'locked', 'inherit']) {
		for (const prefix of ['', '!']) {
			for (const target of ['#choice', '#choice:1', ...(action === 'inherit' ? ['wic-day', 'WIC-DAY'] : [])]) {
				const expression = `${prefix}${action}:${target}`;
				expect<unknown>(parse(expression)).toBe(expression);
			}
		}
	}
});

test('all six inequalities accept finite numbers and other counter labels', () => {
	for (const operator of ['lt', 'gt', 'lte', 'gte', 'eq', 'neq']) {
		for (const operand of [-2.5, 0, 10, 'capacity', '']) {
			const query = { gold: [operator, operand] };
			expect<unknown>(parse(query)).toEqual(query);
		}
		expect(parse({ gold: [operator, 'gold'] })).toBeUndefined();
	}
});

test('multiple comparisons and prototype-like counter labels survive', () => {
	const query = JSON.parse('{"__proto__":["lt",1],"constructor":["eq","limit"],"a.b[0]":["gte",2]}');
	const result = parse(query)!;
	expect(result).toEqual(query);
	expect(Object.prototype.hasOwnProperty.call(result, '__proto__')).toBe(true);
	expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
});

test('invalid actions, primitives, and empty comparisons are omitted', () => {
	for (const value of [null, undefined, true, false, 0, {}, '', 'choice', 'inherit', 'xor:#x',
		'!!selected:#x', 'selected:x', 'selected:', 'selected:#', 'inherit:', 'inherit:#', 'forceSelected:#x']) {
		expect(parse(value)).toBeUndefined();
	}
});

test('bad comparison entries are skipped without discarding good entries', () => {
	for (const invalid of ['lt', [], ['lt'], ['lt', 1, 2], ['bad', 1], ['LT', 1], ['lt', null],
		['lt', true], ['lt', []], ['lt', {}], ['lt', NaN], ['lt', Infinity], ['lt', -Infinity],
		['lt', 'inherit'], ['lt', 'gold']]) {
		expect(parse({ gold: invalid, wood: ['gte', 1] })).toEqual({ wood: ['gte', 1] });
		expect(parse({ gold: invalid })).toBeUndefined();
	}
	expect(parse({ inherit: ['eq', 1], wood: ['lt', 2] })).toEqual({ wood: ['lt', 2] });
});
