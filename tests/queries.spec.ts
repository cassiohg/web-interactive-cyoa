import { expect, test } from '@playwright/test';
import { parseQuery, parseQueryValue } from '../src/queries';

test.describe('Query parsing', { tag: '@queries' }, () => {
	/**
	 * Verifies instance-reference strings in `docs/design/logic-configuration.md#query-parsing` without resolving their
	 * selected state.
	 * @returns Nothing.
	 */
	test('parses JSON strings as instance references', () => {
		for (const reference of ['rope', 'choice with spaces', '', 'inherit']) {
			expect(parseQuery(JSON.stringify(reference))).toBe(reference);
		}
	});

	/**
	 * Verifies shared parsing of decoded logic fields in `docs/design/logic-configuration.md#query-parsing`.
	 * @returns Nothing.
	 */
	test('parses decoded selectable, hideable, and lockable values', () => {
		const logic = {
			selectable: ['and', 'rope', { gold: ['lte', 10] }],
			hideable: ['not', 'tent'],
			lockable: { weight: ['gte', 'capacity'] },
		};

		// Each field has the same query grammar regardless of the behavior that will eventually consume it.
		for (const value of Object.values(logic)) {
			expect(parseQueryValue(value)).toEqual(value);
			expect(parseQuery(JSON.stringify(value))).toEqual(value);
		}
	});

	/**
	 * Verifies recursive Boolean arrays in `docs/design/logic-configuration.md#query-parsing` without evaluating their
	 * operators.
	 * @returns Nothing.
	 */
	test('preserves Boolean operators, nested expressions, and empty operand lists', () => {
		for (const operator of ['and', 'or', '!and', 'and!', '!or', 'or!']) {
			const query = [operator, 'rope', ['not', 'tent'], { gold: ['lt', 10] }];
			expect(parseQueryValue(query)).toEqual(query);
			expect(parseQueryValue([operator])).toEqual([operator]);
		}
	});

	/**
	 * Verifies the first-operand rule for not in `docs/design/logic-configuration.md#query-parsing`.
	 * @returns Nothing.
	 */
	test('parses only the first not operand and discards later operands', () => {
		expect(parseQuery('["not",["or","rope","tent"],false,{"invalid":null}]'))
			.toEqual(['not', ['or', 'rope', 'tent']]);
		expect(parseQueryValue(['not'])).toBeInstanceOf(Error);
		expect(parseQueryValue(['not', false, 'rope'])).toBeInstanceOf(Error);
	});

	/**
	 * Verifies comparison tuples and numeric or label operands in `docs/design/logic-configuration.md#query-parsing`.
	 * @returns Nothing.
	 */
	test('parses each comparison operator with numeric and label operands', () => {
		for (const operator of ['lt', 'gt', 'lte', 'gte', 'eq', 'neq']) {
			for (const operand of [-2.5, 0, 10, 'capacity', '']) {
				const query = { gold: [operator, operand] };
				expect(parseQuery(JSON.stringify(query))).toEqual(query);
			}
		}
	});

	/**
	 * Verifies comparison-map preservation in `docs/design/logic-configuration.md#query-parsing` without choosing combination
	 * semantics.
	 * @returns Nothing.
	 */
	test('preserves multiple labels, empty maps, and prototype-like label names', () => {
		const source = '{"__proto__":["lte",1],"constructor":["gt",0],"toString":["eq","limit"],"": ["neq",2]}';
		const decoded: unknown = JSON.parse(source);

		// These names are ordinary labels, so they must remain own entries instead of altering the result's prototype.
		for (const result of [parseQuery(source), parseQueryValue(decoded)]) {
			expect(result).toEqual(decoded);
			expect(Object.prototype.hasOwnProperty.call(result, '__proto__')).toBe(true);
			expect(Object.keys(result)).toEqual(['__proto__', 'constructor', 'toString', '']);
			expect(Array.isArray(Object.getPrototypeOf(result))).toBe(false);
		}
		expect(parseQuery('{}')).toEqual({});
	});

	/**
	 * Verifies recoverable JSON and unsupported-value errors in `docs/design/logic-configuration.md#query-parsing`.
	 * @returns Nothing.
	 */
	test('returns errors for malformed JSON and unsupported query primitives', () => {
		for (const source of ['', 'rope', '{', '["and",]', 'undefined', 'null', 'true', 'false', '0']) {
			expect(parseQuery(source)).toBeInstanceOf(Error);
		}
		for (const value of [undefined, null, true, false, 0]) {
			expect(parseQueryValue(value)).toBeInstanceOf(Error);
		}
	});

	/**
	 * Verifies operation-array rejection in `docs/design/logic-configuration.md#query-parsing`.
	 * @returns Nothing.
	 */
	test('returns errors for invalid Boolean operators and nested operands', () => {
		for (const query of [[], ['xor', 'rope'], [true, 'rope'], ['and', false], ['or', ['not']], ['and', {}, 3]]) {
			expect(parseQueryValue(query)).toBeInstanceOf(Error);
		}
	});

	/**
	 * Verifies exact comparison tuples and usable operands in `docs/design/logic-configuration.md#query-parsing`.
	 * @returns Nothing.
	 */
	test('returns errors for invalid comparison tuples and non-finite numbers', () => {
		const comparisons = [
			'lt', [], ['lt'], ['lt', 1, 2], ['unknown', 1], ['LT', 1],
			['lt', null], ['lt', true], ['lt', []], ['lt', {}],
			['lt', Number.NaN], ['lt', Number.POSITIVE_INFINITY], ['lt', Number.NEGATIVE_INFINITY],
		];

		for (const comparison of comparisons) {
			expect(parseQueryValue({ gold: comparison })).toBeInstanceOf(Error);
		}
		expect(parseQuery('{"gold":["lt",1e400]}')).toBeInstanceOf(Error);
	});
});
