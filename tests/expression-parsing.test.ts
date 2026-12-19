import { describe, expect, test } from 'bun:test';
import { parseConfigurationExpression } from '../src/expression-parsing.ts';

describe('configuration expression syntax', () => {
	test.each(['**', '^'])('parses %s with right associativity above multiplication', operator => {
		expect(parseConfigurationExpression(`2 * 3 ${operator} 4 ${operator} 5 + 6`)).toMatchObject({
			expression: {
				type: 'BinaryExpression', operator: '+', right: { type: 'Literal', value: 6 },
				left: {
					type: 'BinaryExpression', operator: '*', left: { type: 'Literal', value: 2 },
					right: {
						type: 'BinaryExpression', operator, left: { type: 'Literal', value: 3 },
						right: {
							type: 'BinaryExpression', operator,
							left: { type: 'Literal', value: 4 }, right: { type: 'Literal', value: 5 },
						},
					},
				},
			},
		});
	});

	test('combines logical aliases with ordinary logical operators at their respective precedence levels', () => {
		expect(parseConfigurationExpression('a | b || c & d && e')).toMatchObject({
			expression: {
				type: 'BinaryExpression', operator: '||',
				left: { type: 'BinaryExpression', operator: '||', left: { name: 'a' }, right: { name: 'b' } },
				right: {
					type: 'BinaryExpression', operator: '&&', right: { name: 'e' },
					left: { type: 'BinaryExpression', operator: '&&', left: { name: 'c' }, right: { name: 'd' } },
				},
			},
		});
	});

	test('preserves conditional, grouping, unary and comparison structure without folding literals', () => {
		expect(parseConfigurationExpression('!(gold + 2 >= 4) ? -3 : +5')).toMatchObject({
			expression: {
				type: 'ConditionalExpression',
				test: {
					type: 'UnaryExpression', operator: '!', argument: {
						type: 'BinaryExpression', operator: '>=',
						left: { type: 'BinaryExpression', operator: '+' }, right: { value: 4 },
					},
				},
				consequent: { type: 'UnaryExpression', operator: '-', argument: { value: 3 } },
				alternate: { type: 'UnaryExpression', operator: '+', argument: { value: 5 } },
			},
		});
	});

	test.each([
		['0', 0], ['1.25', 1.25], ['true', true], ['false', false], ['"text;:+=value"', 'text;:+=value'],
		["'escaped\\'text'", "escaped'text"], [String.raw`"\x41\u0042\u{1F600}\141++"`, 'AB😀a++'],
	])('decodes the literal %s while retaining its spelling', (raw, value) => {
		expect(parseConfigurationExpression(raw)).toEqual({ expression: { type: 'Literal', raw, value } });
	});

	test.each([
		'unknown', 'null', 'this', 'class', 'café', '𐐀name', 'a\u200Cb', 'a\u200Db',
	])('parses WIC counter identifier %s as an Identifier', name => {
		expect(parseConfigurationExpression(name)).toEqual({ expression: { type: 'Identifier', name } });
	});

	test.each([
		'😀', '\u0301name', String.raw`\u002Dname`, String.raw`\u0030name`,
		String.raw`\uD801\uDC00`, String.raw`tr\u0075e`, String.raw`fals\u0065`,
		String.raw`\u0067old`, String.raw`\u{10400}name`, String.raw`a\u0030`,
	])('rejects invalid expression identifier spelling %s', text => {
		expect(parseConfigurationExpression(text)).toHaveProperty('reason', expect.any(String));
	});

	test.each(['==', '!=', '===', '!==', '<', '<=', '>', '>=', '-', '/', '%'])(
		'accepts the binary operator %s', operator => {
			expect(parseConfigurationExpression(`a ${operator} b`)).toMatchObject({
				expression: { type: 'BinaryExpression', operator, left: { name: 'a' }, right: { name: 'b' } },
			});
		},
	);

	test.each(['a=b + 1 == c < d && e', 'a==b + 1 = c < d && e'])(
		'parses single and double equals with the same precedence and associativity in %s', text => {
			expect(parseConfigurationExpression(text)).toMatchObject({
				expression: {
					type: 'BinaryExpression', operator: '&&', right: { name: 'e' },
					left: {
						type: 'BinaryExpression', operator: '==',
						left: {
							type: 'BinaryExpression', operator: '==', left: { name: 'a' }, right: { operator: '+' },
						},
						right: { type: 'BinaryExpression', operator: '<', left: { name: 'c' }, right: { name: 'd' } },
					},
				},
			});
		},
	);

	test.each(['selected', 'selectable', 'locked', 'forceSelected', 'frozen', 'hidden'])(
		'accepts direct %s calls with one argument', name => {
			expect(parseConfigurationExpression(`${name}(unknown)`)).toMatchObject({
				expression: {
					type: 'CallExpression', callee: { type: 'Identifier', name },
					arguments: [{ type: 'Identifier', name: 'unknown' }],
				},
			});
			for (const args of ['', 'a, b']) {
				expect(parseConfigurationExpression(`${name}(${args})`)).toMatchObject({
					reason: `Function "${name}" expects 1 argument.`,
					node: { type: 'CallExpression', callee: { name } },
				});
			}
		},
	);

	test.each(['round', 'floor', 'ceil'])('accepts both %s arities while retaining unevaluated arguments', name => {
		const identifier = { type: 'Identifier', name: 'unknown' };
		const call = { type: 'CallExpression', callee: { type: 'Identifier', name } };
		expect(parseConfigurationExpression(`${name}(unknown)`)).toMatchObject({
			expression: { ...call, arguments: [identifier] },
		});
		expect(parseConfigurationExpression(`${name}(unknown, selected(missing) + 2)`)).toMatchObject({
			expression: { ...call, arguments: [
				identifier,
				{ type: 'BinaryExpression', operator: '+', left: { type: 'CallExpression' }, right: { value: 2 } },
			] },
		});
		for (const args of ['', '1, 2, 3']) {
			expect(parseConfigurationExpression(`${name}(${args})`)).toMatchObject({
				reason: `Function "${name}" expects 1 or 2 arguments.`, node: call,
			});
		}
	});

	test('allows a trailing comma after a call argument', () => {
		const parsed = parseConfigurationExpression('round(1,)');
		expect(parsed).toMatchObject({
			expression: {
				type: 'CallExpression', callee: { name: 'round' }, arguments: [{ type: 'Literal', value: 1 }],
			},
		});
		expect(parsed).toEqual(parseConfigurationExpression('round(1)'));
	});

	test.each(['round(1 2)', 'round(1; 2)', 'round(,1)', 'round(1,,2)', 'round(,)', '(1,)', '1,'])(
		'requires commas between call arguments and a single complete expression in %s', expression => {
			expect(parseConfigurationExpression(expression)).toEqual({
				reason: expect.stringContaining('Unable to parse expression:'),
			});
		},
	);

	test('parses a tally lookup without interpreting its label as a counter expression', () => {
		expect(parseConfigurationExpression('hits[lastRoll + recent[2]]')).toMatchObject({
			expression: {
				type: 'MemberExpression', computed: true, object: { type: 'Identifier', name: 'hits' },
				property: {
					type: 'BinaryExpression', operator: '+', left: { type: 'Identifier', name: 'lastRoll' },
					right: {
						type: 'MemberExpression', computed: true, object: { type: 'Identifier', name: 'recent' },
						property: { type: 'Literal', value: 2 },
					},
				},
			},
		});
	});

	test.each([
		'hits[3]', 'hits[lastRoll]', 'hits[other[1]]', 'hits[1 + 2 * 3]',
		'hits[ready ? lastRoll + 1 : other[round(2.1)]]',
		'1 + (true ? 2 : object[key])', '__proto__[1]', 'constructor[0]', 'null[1]', 'this[1]',
	])('accepts the tally expression %s', expression => {
		expect(parseConfigurationExpression(expression)).toHaveProperty('expression');
	});

	test.each([
		['0x2', 2], ['0Xf_f', 255], ['0b10', 2], ['0B1_000', 8], ['0o2', 2], ['0O1_0', 8],
		['1_000', 1000], ['1_0.2_5', 10.25], ['.0_2e+0_2', 2], ['2_0e-1', 2],
	])('reads the numeric literal %s in a tally lookup', (raw, value) => {
		expect(parseConfigurationExpression(`hits[${raw}]`)).toMatchObject({
			expression: { type: 'MemberExpression', property: { type: 'Literal', raw, value } },
		});
	});

	test.each([
		'0x', '0x_2', '0b12', '0o8', '0_2', '01_2', '1__0', '1_', '1_.0', '1._0', '1e_3', '1_0e+', '0x2n', '0x2.5',
	])('rejects the malformed numeric literal %s in a tally lookup', raw => {
		expect(parseConfigurationExpression(`hits[${raw}]`)).toHaveProperty('reason', expect.any(String));
	});

	test.each(['selected', 'selectable', 'locked', 'forceSelected', 'frozen', 'hidden', 'round', 'floor', 'ceil'])(
		'rejects the reserved function name %s as a tally label', name => {
			expect(parseConfigurationExpression(`${name}[1]`)).toHaveProperty('reason', expect.any(String));
		},
	);

	test.each([
		'a ?? b', 'a << b', 'a >> b', 'a >>> b', '~a', '++a', 'a++', '--a', 'a--',
		'a += b', 'a => b', 'a ==== b',
		'object.member', '[1, 2]', '1, 2', '1; 2', '(1, 2)',
		'unknown(1)', 'Selected(1)', 'constructor(1)', 'toString(1)', '__proto__(1)',
		'object.selected(1)', 'selected.call(1)', 'selected(1)(2)', 'selected?.(1)',
		'selected(unknown(1))', 'selected([1])', 'round(object.value)',
		'false && unknown(1)', 'true || object.value', 'true ? 1 : [2]', 'false ? object.value : 1',
		'object?.[key]', 'object[key].member', 'object[key][2]', 'selected("x")[1]', 'object[key](1)',
		'true[1]', 'false[1]', '"object"[1]', 'object[]', 'object[1, 2]', 'object[1; 2]',
		'object[unknown(1)]', 'object[bad.member]', 'object[(1]', '(', '1 +', String.raw`"bad\u00XX"`,
	])('rejects the whole expression including unsupported nested syntax: %s', expression => {
		expect(parseConfigurationExpression(expression)).toHaveProperty('reason', expect.any(String));
	});

	test('returns the offending node even in an unevaluated branch', () => {
		expect(parseConfigurationExpression('true ? 1 : unknown(2)')).toEqual({
			reason: 'Unsupported function "unknown".', node: { type: 'Identifier', name: 'unknown' },
		});
	});

	test.each(["copy('rules', 'cost')", "copy('rules', 2)", "copy('rules')", "copy('rules', 'hide', 'extra')"])(
		'rejects copy as an unsupported function: %s', text => {
			expect(parseConfigurationExpression(text)).toMatchObject({
				reason: 'Unsupported function "copy".', node: { type: 'Identifier', name: 'copy' },
			});
		},
	);

	test('accepts copy as a counter identifier and rejects an unresolved copy address', () => {
		expect(parseConfigurationExpression('copy')).toEqual({ expression: { type: 'Identifier', name: 'copy' } });
		expect(parseConfigurationExpression('{rules:cost}')).toHaveProperty('reason', expect.any(String));
	});
});
