import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { AnyExpression } from 'jse-eval';
import { Window } from 'happy-dom';
import type { ConfigurationDiagnostic, Diagnostics } from '../src/diagnostics.ts';
import { parseExpression, type ExpressionSource, type SavedExpression } from '../src/expressions.ts';

/** Constructs an expected literal with the source spelling used by the precedence fixtures. */
function literal(value: number | boolean | string): AnyExpression {
	return { type: 'Literal', value, raw: JSON.stringify(value) };
}

/** Constructs an expected counter reference without reading any counter value. */
function counter(name: string): AnyExpression {
	return { type: 'Identifier', name };
}

/** Describes expected grouping independently of the parser's precedence tables. */
function binary(operator: string, left: AnyExpression, right: AnyExpression): AnyExpression {
	return { type: 'BinaryExpression', operator, left, right };
}

describe('parseExpression', () => {
	let window: Window;
	let document: Document;
	let source: Element;
	let errors: ConfigurationDiagnostic[];
	let diagnostics: Diagnostics;

	beforeEach(() => {
		// Each case owns actual DOM elements and captures every diagnostic without replacing the production parser.
		window = new Window();
		document = window.document as unknown as Document;
		source = document.createElement('my-choice');
		document.body.append(source);
		errors = [];
		diagnostics = {
			error: diagnostic => { errors.push(diagnostic); },
			warn: () => { throw new Error('Expression parsing must not issue warnings.'); },
			stateChange: () => { throw new Error('Expression parsing must not change instance state.'); },
		};
	});

	afterEach(async () => {
		// The fixture releases its DOM resources even when parsing or an assertion fails.
		await window.happyDOM.close();
	});

	/** Supplies already-captured attribute context while allowing individual tests to model other configuration sources. */
	function context(text: string, overrides: Partial<ExpressionSource> = {}): ExpressionSource {
		return { source, attributeName: 'selectable', attributeValue: text, ...overrides };
	}

	/** Requires an accepted expression and returns its saved representation for syntax assertions. */
	function accepted(text: string): SavedExpression {
		const result = parseExpression(text, context(text), diagnostics);
		expect(result.ok).toBe(true);
		expect(errors).toEqual([]);
		if (!result.ok) throw new Error(`Expression was rejected: ${text}`);
		return result.expression;
	}

	test.each([
		['0', 0], ['42', 42], ['2.5', 2.5], ['1e3', 1000],
		['true', true], ['false', false], ['""', ''], ['"camp"', 'camp'], ["'camp'", 'camp'],
	] as const)('saves literal %s without confusing falsy values with parse failure', (text, value) => {
		// Successful parsing preserves the literal's value and spelling without evaluating it or applying a fallback.
		const expression = accepted(text);
		expect(expression.tree).toEqual({ type: 'Literal', value, raw: text });
		expect(expression.text).toBe(text);
	});

	test.each(['gold', 'scope__gold', 'constructor', 'toString', '__proto__', 'null_counter', 'undefined'])(
		'accepts counter identifier %s without looking it up', name => {
			// Identifier acceptance does not depend on a counter registry or implementation-object properties.
			expect(accepted(name).tree).toEqual(counter(name));
		},
	);

	test.each(['+', '-', '!'])('accepts unary %s', operator => {
		// The saved unary node retains its operand so a later evaluation can read the current counter value.
		expect(accepted(`${operator}gold`).tree).toEqual({
			type: 'UnaryExpression', operator, argument: counter('gold'), prefix: true,
		});
	});

	test.each(['+', '-', '*', '/', '%', '^', '**', '==', '!=', '===', '!==', '<', '>', '<=', '>=', '&&', '||'])(
		'accepts binary %s', operator => {
			// The supported binary forms retain their operation and operands for later evaluation.
			expect(accepted(`gold ${operator} bonus`).tree).toEqual(binary(operator, counter('gold'), counter('bonus')));
		},
	);

	const precedenceCases: [string, AnyExpression][] = [
		['2 + 3 * 4', binary('+', literal(2), binary('*', literal(3), literal(4)))],
		['2 * 3 ^ 2', binary('*', literal(2), binary('^', literal(3), literal(2)))],
		['2 ^ 3 ^ 2', binary('^', literal(2), binary('^', literal(3), literal(2)))],
		['2 ** 3 ** 2', binary('**', literal(2), binary('**', literal(3), literal(2)))],
		['2 ^ 3 ** 2', binary('^', literal(2), binary('**', literal(3), literal(2)))],
		['2 ** 3 ^ 2', binary('**', literal(2), binary('^', literal(3), literal(2)))],
		['8 / 4 / 2', binary('/', binary('/', literal(8), literal(4)), literal(2))],
		['10 - 3 - 2', binary('-', binary('-', literal(10), literal(3)), literal(2))],
		['1 + 2 < 4 == true', binary('==', binary('<', binary('+', literal(1), literal(2)), literal(4)), literal(true))],
		['a | b & c', binary('||', counter('a'), binary('&&', counter('b'), counter('c')))],
		['a & b | c', binary('||', binary('&&', counter('a'), counter('b')), counter('c'))],
		['a || b && c', binary('||', counter('a'), binary('&&', counter('b'), counter('c')))],
		['a && b || c', binary('||', binary('&&', counter('a'), counter('b')), counter('c'))],
		['(a | b) & c', binary('&&', binary('||', counter('a'), counter('b')), counter('c'))],
		['a & (b | c)', binary('&&', counter('a'), binary('||', counter('b'), counter('c')))],
		['a | b ^ c', binary('||', counter('a'), binary('^', counter('b'), counter('c')))],
		['a ^ b | c', binary('||', binary('^', counter('a'), counter('b')), counter('c'))],
		['a & b ** c', binary('&&', counter('a'), binary('**', counter('b'), counter('c')))],
		['a ** b & c', binary('&&', binary('**', counter('a'), counter('b')), counter('c'))],
		['a || b & c', binary('||', counter('a'), binary('&&', counter('b'), counter('c')))],
		['a & b || c', binary('||', binary('&&', counter('a'), counter('b')), counter('c'))],
		['a | b | c', binary('||', binary('||', counter('a'), counter('b')), counter('c'))],
		['a & b & c', binary('&&', binary('&&', counter('a'), counter('b')), counter('c'))],
		['a || b || c', binary('||', binary('||', counter('a'), counter('b')), counter('c'))],
		['a && b && c', binary('&&', binary('&&', counter('a'), counter('b')), counter('c'))],
		['a | b || c', binary('||', binary('||', counter('a'), counter('b')), counter('c'))],
		['a || b | c', binary('||', binary('||', counter('a'), counter('b')), counter('c'))],
		['a & b && c', binary('&&', binary('&&', counter('a'), counter('b')), counter('c'))],
		['a && b & c', binary('&&', binary('&&', counter('a'), counter('b')), counter('c'))],
		['a & b | c & d', binary('||', binary('&&', counter('a'), counter('b')), binary('&&', counter('c'), counter('d')))],
	];

	test.each(precedenceCases)('preserves specified precedence and associativity in %s', (text, tree) => {
		// Exact trees expose incorrect operator grouping that merely checking the root operator would miss.
		expect(accepted(text).tree).toEqual(tree);
	});

	test('saves conditional branches below logical operators and preserves nested conditional grouping', () => {
		// Both alternatives remain in the accepted tree; parsing does not choose a branch from current values.
		expect(accepted('a | b ? gold : c ? bonus : 0').tree).toEqual({
			type: 'ConditionalExpression',
			test: binary('||', counter('a'), counter('b')),
			consequent: counter('gold'),
			alternate: {
				type: 'ConditionalExpression', test: counter('c'), consequent: counter('bonus'), alternate: literal(0),
			},
		});
	});

	test.each([
		['selected("missing")', 'selected', 1], ['selectable("missing")', 'selectable', 1],
		['locked("missing")', 'locked', 1], ['forceSelected("missing")', 'forceSelected', 1],
		['frozen("missing")', 'frozen', 1], ['hidden("missing")', 'hidden', 1],
		['copy("missing", "hide")', 'copy', 2],
		['round(gold)', 'round', 1], ['round(gold, 2)', 'round', 2],
		['floor(gold)', 'floor', 1], ['floor(gold, 2)', 'floor', 2],
		['ceil(gold)', 'ceil', 1], ['ceil(gold, 2)', 'ceil', 2],
	] as const)('accepts direct call %s', (text, name, count) => {
		// Saving a syntactically valid call does not require its target to exist or its arguments to have current values.
		const tree = accepted(text).tree;
		expect(tree.type).toBe('CallExpression');
		expect(tree.callee).toEqual(counter(name));
		expect(tree.arguments).toHaveLength(count);
	});

	test.each([
		'copy("choice-" + gold, selected("camp") ? "hide" : "lock")',
		'selected(gold + bonus)',
		'round(true, "invalid precision")',
		'copy(1 / 0, false)',
		'round(floor(ceil(gold, 2), 1))',
	])('validates the argument trees of %s without evaluating argument contracts', text => {
		// Runtime argument validation and target lookup belong to evaluation, after syntactic acceptance.
		accepted(text);
	});

	const invalidArities = [
		{ name: 'selected', counts: [0, 2] }, { name: 'selectable', counts: [0, 2] },
		{ name: 'locked', counts: [0, 2] }, { name: 'forceSelected', counts: [0, 2] },
		{ name: 'frozen', counts: [0, 2] }, { name: 'hidden', counts: [0, 2] },
		{ name: 'copy', counts: [0, 1, 3] },
		{ name: 'round', counts: [0, 3] }, { name: 'floor', counts: [0, 3] }, { name: 'ceil', counts: [0, 3] },
	].flatMap(({ name, counts }) => counts.map(count => [name, count] as const));

	test.each(invalidArities)('rejects %s with %i arguments', (name, count) => {
		// An arity error discards the expression even though every supplied argument has otherwise valid syntax.
		const text = `${name}(${Array.from({ length: count }, (_, index) => String(index)).join(', ')})`;
		expect(parseExpression(text, context(text), diagnostics)).toEqual({ ok: false });
		expect(errors).toHaveLength(1);
		expect(errors[0]?.offendingPart).toBe(name);
	});

	test.each(['selected', 'selectable', 'locked', 'forceSelected', 'frozen', 'hidden', 'copy', 'round', 'floor', 'ceil'])(
		'rejects reserved function name %s as a bare counter identifier', name => {
			// WIC functions can only appear as direct callees, so a counter cannot shadow their names.
			expect(parseExpression(name, context(name), diagnostics)).toEqual({ ok: false });
			expect(errors[0]?.reason).toBe('Reserved function names cannot be used as counter identifiers.');
			expect(errors[0]?.offendingPart).toBe(name);
		},
	);

	test.each(['1 << 2', '1 >> 2', '1 >>> 2', '1 ?? 2', '~1', 'null'])(
		'rejects removed syntax %s', text => {
			// Former operators and null never retain their original bitwise, nullish, or literal meaning.
			expect(parseExpression(text, context(text), diagnostics)).toEqual({ ok: false });
			expect(errors).toHaveLength(1);
		},
	);

	test.each([
		'', '   ', '(', '1 +', 'gold.value', 'gold["value"]', 'gold?.value', '[1]', '[]', 'this',
		'1; 2', '1, 2', '(1, 2)', 'unknown(1)', 'Math.round(1)', '(true ? round : floor)(1)', '1(2)',
		'round(1)(2)', 'gold = 1', 'x => x', '({ x: 1 })',
	])('rejects unsupported or malformed expression %s', text => {
		// Parser success alone cannot make unsupported structures or indirect calls available to WIC configuration.
		expect(parseExpression(text, context(text), diagnostics)).toEqual({ ok: false });
		expect(errors).toHaveLength(1);
	});

	test.each([
		'true ? 1 : [2]', 'false ? gold.value : 1', 'false && unknown(1)', 'true || selected()',
		'false & null', 'true | this', 'round(1, false ? [1] : 0)',
		'copy("camp", true ? "hide" : unknown())', 'gold + (1; 2)', '!([1])',
	])('rejects an invalid nested branch in %s', text => {
		// Full validation must reject branches that a later conditional or logical evaluation would skip.
		expect(parseExpression(text, context(text), diagnostics)).toEqual({ ok: false });
		expect(errors).toHaveLength(1);
	});

	test('keeps a quoted null string available while rejecting the removed null literal', () => {
		// Removing a literal does not prohibit the same characters inside a supported string value.
		expect(accepted('"null"').tree).toEqual(literal('null'));
	});

	test('captures resolved text and original context independently of DOM and caller-object edits', () => {
		// A list parser can supply an original whole attribute that differs from this resolved expression and item.
		const text = 'scope__gold + round(2)';
		const original = 'bonus += 1; gold += @gold + round(2)';
		const captured = {
			source, attributeName: 'selected', attributeValue: original,
			listItem: 'gold += @gold + round(2)', label: 'gold',
		};
		source.setAttribute('selected', original);
		const result = parseExpression(text, captured, diagnostics);
		if (!result.ok) throw new Error('Expected the expression to parse.');

		// Configuration cleanup and later edits cannot replace the saved source values or detach the retained element identity.
		captured.attributeValue = 'changed by the caller';
		captured.listItem = 'changed item';
		captured.label = 'changed label';
		source.setAttribute('selected', 'changed in the DOM');
		source.removeAttribute('selected');
		source.remove();
		expect(result.expression.text).toBe(text);
		expect(result.expression.context).not.toBe(captured);
		expect(result.expression.context.source).toBe(source);
		expect(result.expression.context).toEqual({
			source, attributeName: 'selected', attributeValue: original,
			listItem: 'gold += @gold + round(2)', label: 'gold',
		});
		expect(errors).toEqual([]);
	});

	test('reports the complete syntax diagnostic with captured context after source removal', () => {
		// Syntax reporting receives the resolved expression but retains the authored enclosing attribute and list item.
		const text = '1 + )';
		const original = 'bonus += 2; @gold += (1 + ))';
		const captured = context(text, {
			attributeName: 'selected', attributeValue: original, listItem: '@gold += (1 + ))', label: 'scope__gold',
		});
		source.setAttribute('selected', 'later DOM value');
		source.removeAttribute('selected');
		source.remove();
		expect(parseExpression(text, captured, diagnostics)).toEqual({ ok: false });

		// The diagnostic preserves actual source identity and every payload field, including the parser's character index.
		expect(errors[0]?.source).toBe(source);
		expect(errors).toEqual([{
			source, attributeName: 'selected', attributeValue: original,
			reason: 'Expression syntax is invalid: Expected expression after + at character 4', offendingPart: ')',
			details: {
				expression: text, listItem: '@gold += (1 + ))', label: 'scope__gold', phase: 'parse', index: 4,
			},
		}]);
	});

	test('reports the complete invalid-node diagnostic for an unchosen branch', () => {
		// The rejected array belongs to a resolved expression within a larger original list attribute.
		const text = 'true ? 1 : [bonus]';
		const original = 'bonus += 2; @gold += true ? 1 : [bonus]';
		expect(parseExpression(text, context(text, {
			attributeName: 'selected', attributeValue: original,
			listItem: '@gold += true ? 1 : [bonus]', label: 'scope__gold',
		}), diagnostics)).toEqual({ ok: false });

		// The full payload identifies the nested offending node rather than only naming the root conditional.
		expect(errors[0]?.source).toBe(source);
		expect(errors).toEqual([{
			source, attributeName: 'selected', attributeValue: original,
			reason: 'Unsupported expression node: ArrayExpression.', offendingPart: '[',
			details: {
				expression: text, listItem: '@gold += true ? 1 : [bonus]', label: 'scope__gold', phase: 'validation',
				node: { type: 'ArrayExpression', elements: [counter('bonus')] },
			},
		}]);
	});

	test.each([null, ''])('preserves original attribute value %j and empty list context in diagnostics', attributeValue => {
		// Missing and authored empty values remain different even when both report the same rejected resolved expression.
		expect(parseExpression('null', context('null', { attributeValue, listItem: '', label: '' }), diagnostics))
			.toEqual({ ok: false });
		expect(errors[0]?.source).toBe(source);
		expect(errors).toEqual([{
			source, attributeName: 'selectable', attributeValue,
			reason: 'The null literal is not supported.', offendingPart: 'null',
			details: { expression: 'null', listItem: '', label: '', phase: 'validation', node: counter('null') },
		}]);
	});

	test('reports complete direct-call arity diagnostics and permits a later independent parse', () => {
		// A failed configuration does not invalidate the parser or another configuration using the same services.
		const text = 'selected()';
		expect(parseExpression(text, context(text), diagnostics)).toEqual({ ok: false });
		const result = parseExpression('false', context('false'), diagnostics);
		expect(result.ok).toBe(true);
		if (!result.ok) throw new Error('Expected the independent expression to parse.');
		expect(result.expression.tree).toEqual(literal(false));

		// The diagnostic contains the actual source and complete rejected call while the successful parse adds no error.
		expect(errors[0]?.source).toBe(source);
		expect(errors).toEqual([{
			source, attributeName: 'selectable', attributeValue: text,
			reason: 'selected expects 1 argument(s).', offendingPart: 'selected',
			details: {
				expression: text, phase: 'validation',
				node: { type: 'CallExpression', arguments: [], callee: counter('selected') },
			},
		}]);
	});
});
