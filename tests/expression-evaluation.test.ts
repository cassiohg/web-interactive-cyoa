import { afterEach, beforeEach, describe, expect, mock, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import { diagnostics } from '../src/diagnostics.ts';
import { createExpressionContext, evaluateExpression, getConstantExpressionValue } from '../src/expression-evaluation.ts';
import { parseConfigurationExpression } from '../src/expression-parsing.ts';

function parse(text: string) {
	const parsed = parseConfigurationExpression(text);
	if ('reason' in parsed) throw new Error(`Invalid test expression ${text}: ${parsed.reason}`);
	return parsed.expression;
}

describe('expression evaluation', () => {
	let window: Window;
	let source: Element;
	let errors: Mock<typeof diagnostics.error>;

	beforeEach(() => {
		window = new Window();
		source = window.document.createElement('wic-counter') as unknown as Element;
		errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	});

	afterEach(async () => {
		errors.mockRestore();
		await window.happyDOM.close();
	});

	function evaluate(text: string, context = createExpressionContext(() => 0, () => undefined)) {
		return evaluateExpression(parse(text), context, { source, attributeName: 'expression', attributeValue: text });
	}

	test.each(['=', '=='])('compares values with JavaScript equality using %s', operator => {
		expect(evaluate(`2 ${operator} "2"`)).toBe(true);
		expect(evaluate(`2 ${operator} "3"`)).toBe(false);
		expect(errors).not.toHaveBeenCalled();
	});

	test('reads live counters by label, including prototype names, only in the branch taken', () => {
		const counters = new Map([['gold', 5], ['__proto__', 7], ['constructor', 19]]);
		const readCounter = mock((label: string) => counters.get(label) ?? 0);
		const context = createExpressionContext(readCounter, () => undefined);
		const text = 'gold > 0 ? __proto__ : constructor';
		const tree = parse(text);
		const diagnostic = { source, attributeName: 'expression', attributeValue: text };

		expect(evaluateExpression(tree, context, diagnostic)).toBe(7);
		expect(readCounter.mock.calls).toEqual([['gold'], ['__proto__']]);
		counters.set('gold', 0);
		readCounter.mockClear();
		expect(evaluateExpression(tree, context, diagnostic)).toBe(19);
		expect(readCounter.mock.calls).toEqual([['gold'], ['constructor']]);
		expect(errors).not.toHaveBeenCalled();
	});

	test('exposes all six current instance states and converts numeric and boolean IDs to strings', () => {
		const state = {
			selected: true, selectable: false, locked: true, forceSelected: false, hidden: true, frozen: false,
		};
		const lookup = mock((id: string) => id === '42' || id === 'false' ? state : undefined);
		const context = createExpressionContext(() => 0, lookup);
		for (const [name, initial] of Object.entries(state)) {
			expect(evaluate(`${name}(42)`, context)).toBe(initial);
		}
		expect(lookup.mock.calls).toEqual(Array.from({ length: 6 }, () => ['42']));

		state.selected = false;
		expect(evaluate('selected(false)', context)).toBe(false);
		expect(lookup).toHaveBeenLastCalledWith('false');
		expect(errors).not.toHaveBeenCalled();
	});

	test('reads a false lock from a target that provides only locked and rejects other state calls', () => {
		const context = createExpressionContext(() => 0, id => id === 'lock-only' ? { locked: false } : undefined);

		expect(evaluate("locked('lock-only')", context)).toBe(false);
		expect(evaluate("frozen('lock-only')", context)).toBeUndefined();
		expect(errors).toHaveBeenCalledTimes(1);
		expect(errors).toHaveBeenCalledWith(expect.objectContaining({ reason: 'The target with ID "lock-only" has no frozen state.' }));
	});

	test('invalidates a missing target for the current evaluation and keeps the saved diagnostic context', () => {
		const state = {
			selected: true, selectable: false, locked: false, forceSelected: false, hidden: false, frozen: false,
		};
		let targetExists = false;
		const context = createExpressionContext(() => 0, id => targetExists && id === '7' ? state : undefined);
		const tree = parse('selected(3 + 4) ? 5 : 2');
		const diagnostic = {
			source, attributeName: 'contributions', attributeValue: 'gold += selected(3 + 4) ? 5 : 2; wood += 1',
			offendingPart: 'gold += selected(3 + 4) ? 5 : 2', details: { label: 'gold' },
		};

		expect(evaluateExpression(tree, context, diagnostic)).toBeUndefined();
		expect(errors.mock.calls).toEqual([[{
			...diagnostic, reason: 'selected could not find a target with ID "7".',
		}]]);
		expect(errors.mock.calls[0]?.[0].source).toBe(source);
		targetExists = true;
		expect(evaluateExpression(tree, context, diagnostic)).toBe(5);
		expect(errors).toHaveBeenCalledTimes(1);
	});

	test.each([
		['round(-1.5)', -1], ['floor(-1.5)', -2], ['ceil(-1.5)', -1],
		['round(1.005, 2)', 1], ['floor(1.239, 2)', 1.23], ['ceil(-1.239, 2)', -1.23],
	])('evaluates %s with JavaScript rounding', (text, value) => {
		expect(evaluate(text)).toBe(value);
		expect(errors).not.toHaveBeenCalled();
	});

	test.each([
		['round("1")', 'first argument'], ['floor(true)', 'first argument'],
		['ceil(1, -1)', 'precision'], ['round(1, 0.5)', 'precision'],
		['floor(1, "2")', 'precision'], ['ceil(1, 1 / 0)', 'precision'], ['round(1, 0 / 0)', 'precision'],
	])('reports an invalid argument in %s', (text, reason) => {
		expect(evaluate(text)).toBeUndefined();
		expect(errors.mock.calls).toEqual([[{
			source, attributeName: 'expression', attributeValue: text, reason: expect.stringContaining(reason),
		}]]);
	});

	test('returns primitive results and leaves non-finite number handling to the caller', () => {
		expect(evaluate('""')).toBe('');
		expect(evaluate('false')).toBe(false);
		expect(evaluate('1 / 0')).toBe(Infinity);
		expect(evaluate('0 / 0')).toBeNaN();
		expect(errors).not.toHaveBeenCalled();
	});

	test('reports a result outside the supported types', () => {
		expect(evaluate('selected')).toBeUndefined();
		expect(errors.mock.calls).toEqual([[{
			source, attributeName: 'expression', attributeValue: 'selected',
			reason: expect.stringContaining('number, string or boolean'),
		}]]);
	});

	test.each([
		['round(-1.5) + 2 ^ 3', 7], ['(+3)', 3], ['0', 0], ['-0', -0], ['false', false], ['""', ''],
		['1 / 0', Infinity], ['0 / 0', NaN],
	])('probes %s using normal expression semantics', (text, value) => {
		expect(getConstantExpressionValue(parse(text))).toBe(value);
		expect(errors).not.toHaveBeenCalled();
	});

	test('probes only the branches reached during evaluation', () => {
		expect(getConstantExpressionValue(parse('true ? 3 : gold + selected("missing")'))).toBe(3);
		expect(getConstantExpressionValue(parse('gold'))).toBeUndefined();
		expect(getConstantExpressionValue(parse('selected("missing")'))).toBeUndefined();
		expect(errors).not.toHaveBeenCalled();
	});

	test('suppresses probe failures and reports them during normal evaluation', () => {
		const text = 'round("1")';
		const tree = parse(text);
		const diagnostic = { source, attributeName: 'expression', attributeValue: text };

		expect(getConstantExpressionValue(tree)).toBeUndefined();
		expect(errors).not.toHaveBeenCalled();
		expect(evaluateExpression(tree, createExpressionContext(() => 0, () => undefined), diagnostic)).toBeUndefined();
		expect(errors.mock.calls).toEqual([[{ ...diagnostic, reason: expect.stringContaining('first argument') }]]);
	});

	test.each([
		['round(0.4)', 0], ['round(0.4) + gold', undefined],
	])('caches the result of probing %s by tree identity', (text, value) => {
		const tree = parse(text);
		const distinctTree = parse(text);
		const rounding = spyOn(Math, 'round');
		try {
			expect(getConstantExpressionValue(tree)).toBe(value);
			expect(getConstantExpressionValue(tree)).toBe(value);
			expect(rounding).toHaveBeenCalledTimes(1);
			expect(getConstantExpressionValue(distinctTree)).toBe(value);
			expect(rounding).toHaveBeenCalledTimes(2);
		} finally {
			rounding.mockRestore();
		}
	});
});
