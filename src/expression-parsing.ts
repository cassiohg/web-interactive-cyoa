import { addBinaryOp, jsep, type AnyExpression } from 'jse-eval';
import { FUNCTION_ARITIES } from './configuration-data';
import { INSTANCE_STATE_NAMES } from './expression-evaluation';
import { IDENTIFIER_NAME, QUOTED_STRING_PATTERN, readQuotedString } from './label-validation';

// Configure the shared parser once at module initialization, removing overlapping operators before adding aliases.
for (const operator of ['&', '|', '^', '??', '<<', '>>', '>>>']) jsep.removeBinaryOp(operator);
jsep.removeUnaryOp('~');
jsep.removeLiteral('null');
// The callable compatibility export copies primitive settings; configure this spelling on the actual parser class.
type ExpressionParser = Omit<jsep.HookScope, 'gobbleExpressions' | 'gobbleExpression' | 'gobbleArguments'> & {
	parse(): AnyExpression;
	gobbleExpressions(until?: number): AnyExpression[];
	gobbleExpression(): AnyExpression | false;
	gobbleArguments(termination: number): (AnyExpression | null)[];
};
const Jsep = (jsep as typeof jsep & {
	Jsep: { new (text: string): ExpressionParser; this_str: string };
}).Jsep;
Jsep.this_str = '';
addBinaryOp('**', 11, true, (left, right) => left ** right);
addBinaryOp('^', 11, true, (left, right) => left ** right);
jsep.addBinaryOp('|', 1);
jsep.addBinaryOp('&', 2);
jsep.addBinaryOp('=', 6);

const BINARY_OPERATORS = new Set([
	'||', '|', '&&', '&', '=', '==', '!=', '===', '!==', '<', '>', '<=', '>=', '+', '-', '*', '/', '%', '**', '^',
]);
const UNARY_OPERATORS = new Set(['!', '+', '-']);
const UNSUPPORTED_TOKEN = new RegExp(`${QUOTED_STRING_PATTERN}|(?<operator>\\+\\+|--)`, 'gu');
const CLOSE_PARENTHESIS = ')'.charCodeAt(0);
export const INVALID_COPY_CALL = 'Expected a direct copy call with a quoted ID and a quoted attribute name.';
const stateFunctions = new Set<string>(INSTANCE_STATE_NAMES);
const expressionsWithStateCalls = new WeakSet<AnyExpression>();

/**
 * Checks whether a validated tree can read a target by saved ID.
 * @param expression The validated tree after resolution.
 * @returns Whether any branch contains a state function call.
 */
export function readsSavedState(expression: AnyExpression): boolean {
	return expressionsWithStateCalls.has(expression);
}

/** Uses jsep's operators and expression nodes with WIC's stricter expression and argument boundaries. */
class SyntaxParser extends Jsep {
	override gobbleExpressions(until?: number): AnyExpression[] {
		const expression = this.gobbleExpression();
		const ended = until === undefined ? this.index === this.expr.length : this.code === until;
		if (!expression || !ended) this.throwError('Expected exactly one expression');
		return [expression];
	}

	override gobbleArguments(termination: number): (AnyExpression | null)[] {
		if (termination !== CLOSE_PARENTHESIS) return super.gobbleArguments(termination);
		const args: AnyExpression[] = [];
		this.gobbleSpaces();
		while (this.code !== termination) {
			const argument = this.gobbleExpression();
			if (!argument) this.throwError('Expected an argument expression');
			args.push(argument);
			if (this.char !== ',') break;
			this.index++;
			this.gobbleSpaces();
		}
		if (this.code !== termination) this.throwError('Expected a comma or closing parenthesis');
		this.index++;
		return args;
	}
}

/** Identifies one unsupported part of a tree; its containing expression is rejected as a whole. */
interface InvalidExpression {
	readonly reason: string;
	readonly node: AnyExpression;
}

/** Checks every reachable node without evaluating branches, function arguments or target references. */
function validateExpression(expression: AnyExpression, remainingCopies: number): InvalidExpression | undefined {
	// An explicit stack checks nested nodes without imposing the JavaScript call stack's depth on validation.
	const pending = [expression];
	let hasStateCall = false;
	while (pending.length) {
		const node = pending.pop()!;
		switch (node.type) {
			case 'Literal': {
				const literal = node as jsep.Literal;
				const { value, raw } = literal;
				if (typeof value !== 'number' && typeof value !== 'string' && typeof value !== 'boolean') {
					return { reason: 'Only number, boolean and string literals are allowed.', node };
				}
				if (typeof value === 'string') literal.value = readQuotedString(raw);
				break;
			}
			case 'Identifier':
				// jsep's fallback accepts extra non-ASCII characters; only WIC identifier spellings are usable.
				if (!IDENTIFIER_NAME.test((node as jsep.Identifier).name)) {
					return { reason: 'Invalid WIC identifier.', node };
				}
				break;
			case 'BinaryExpression': {
				const binary = node as jsep.BinaryExpression;
				if (!BINARY_OPERATORS.has(binary.operator)) {
					return { reason: `Unsupported binary operator "${binary.operator}".`, node };
				}
				// Normalize aliases so evaluation uses the built-in equality and short-circuit operations.
				if (binary.operator === '|') binary.operator = '||';
				if (binary.operator === '&') binary.operator = '&&';
				if (binary.operator === '=') binary.operator = '==';
				pending.push(binary.right, binary.left);
				break;
			}
			case 'UnaryExpression': {
				const unary = node as jsep.UnaryExpression;
				if (!UNARY_OPERATORS.has(unary.operator)) {
					return { reason: `Unsupported unary operator "${unary.operator}".`, node };
				}
				pending.push(unary.argument);
				break;
			}
			case 'ConditionalExpression': {
				const conditional = node as jsep.ConditionalExpression;
				pending.push(conditional.alternate, conditional.consequent, conditional.test);
				break;
			}
			case 'CallExpression': {
				const call = node as jsep.CallExpression;
				if (call.optional) {
					return { reason: 'Optional calls are not supported.', node };
				}
				if (call.callee.type !== 'Identifier') {
					return { reason: 'Only direct calls to WIC functions are allowed.', node: call.callee };
				}
				const name = (call.callee as jsep.Identifier).name;
				if (name === 'copy') {
					// The tree loses parentheses around a callee. Every copy must also match the source scan.
					if (remainingCopies === 0 || call.arguments.length !== 2 || !call.arguments.every(
						argument => argument.type === 'Literal' && typeof (argument as jsep.Literal).value === 'string',
					)) return { reason: INVALID_COPY_CALL, node };
					remainingCopies--;
					break;
				}
				const arities = FUNCTION_ARITIES[name];
				if (!arities) return { reason: `Unsupported function "${name}".`, node: call.callee };
				if (!arities.includes(call.arguments.length)) {
					const count = arities.join(' or ');
					return { reason: `Function "${name}" expects ${count} argument${count === '1' ? '' : 's'}.`, node };
				}
				hasStateCall ||= stateFunctions.has(name);
				// The callee is checked as a function name; all its arguments must still pass full expression validation.
				for (let index = call.arguments.length - 1; index >= 0; index--) pending.push(call.arguments[index]!);
				break;
			}
			default:
				return { reason: `Unsupported expression node "${node.type}".`, node };
		}
	}
	if (remainingCopies !== 0) return { reason: INVALID_COPY_CALL, node: expression };
	if (hasStateCall) expressionsWithStateCalls.add(expression);
}

/**
 * Parses and validates one complete expression in the strict WIC dialect.
 * @param text Expression text with parameters bound or masked.
 * @param copyCount Number of direct copy calls checked during source extraction. Defaults to zero for final parsing.
 * @returns The validated AST or the reason the expression was rejected.
 */
export function parseConfigurationExpression(text: string, copyCount = 0): { expression: AnyExpression } | {
	reason: string; node?: AnyExpression;
} {
	// The parser splits ++/-- into adjacent operators instead of rejecting increment and decrement.
	for (const match of text.matchAll(UNSUPPORTED_TOKEN)) {
		if (match.groups?.operator) return { reason: `Unsupported expression token "${match[0]}".` };
	}
	try {
		const expression = new SyntaxParser(text).parse();
		return validateExpression(expression, copyCount) ?? { expression };
	} catch (error) {
		return { reason: `Unable to parse expression: ${error instanceof Error ? error.message : String(error)}` };
	}
}
