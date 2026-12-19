import { addBinaryOp, jsep, type AnyExpression } from 'jse-eval';
import { FUNCTION_ARITIES } from './configuration-data';
import { IDENTIFIER_NAME, QUOTED_STRING_PATTERN, readListLabel, readQuotedString } from './label-validation';

// Configure the shared parser once at module initialization, removing overlapping operators before adding aliases.
for (const operator of ['&', '|', '^', '??', '<<', '>>', '>>>']) jsep.removeBinaryOp(operator);
jsep.removeUnaryOp('~');
jsep.removeLiteral('null');
// The callable compatibility export copies primitive settings; configure this spelling on the actual parser class.
type ExpressionParser = Omit<jsep.HookScope,
	'gobbleExpressions' | 'gobbleExpression' | 'gobbleArguments' | 'gobbleNumericLiteral'> & {
	parse(): AnyExpression;
	gobbleExpressions(until?: number): AnyExpression[];
	gobbleExpression(): AnyExpression | false;
	gobbleArguments(termination: number): (AnyExpression | null)[];
	gobbleNumericLiteral(): jsep.Literal;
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

// JavaScript permits a separator only between digits of the same part of a number.
const DIGITS = String.raw`\d(?:_?\d)*`;
const NUMERIC_LITERAL = new RegExp([
	String.raw`0x[\da-f](?:_?[\da-f])*`, String.raw`0b[01](?:_?[01])*`, String.raw`0o[0-7](?:_?[0-7])*`,
	String.raw`(?:(?:0|[1-9](?:_?\d)*)(?:\.(?:${DIGITS})?)?|\.${DIGITS})(?:e[+-]?${DIGITS})?`,
].join('|'), 'iy');

/** Uses jsep's operators and expression nodes with WIC's stricter expression and argument boundaries. */
class SyntaxParser extends Jsep {
	override gobbleNumericLiteral(): jsep.Literal {
		// Extend jsep's decimal reader at the token boundary so quoted strings and identifiers remain untouched.
		NUMERIC_LITERAL.lastIndex = this.index;
		const raw = NUMERIC_LITERAL.exec(this.expr)?.[0];
		if (!raw || (!raw.includes('_') && !/^0[box]/i.test(raw))) return super.gobbleNumericLiteral();
		this.index += raw.length;
		return { type: 'Literal', raw, value: Number(raw.replaceAll('_', '')) };
	}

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
function validateExpression(expression: AnyExpression): InvalidExpression | undefined {
	// An explicit stack checks nested nodes without imposing the JavaScript call stack's depth on validation.
	const pending = [expression];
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
			case 'MemberExpression': {
				const member = node as jsep.MemberExpression;
				if (!member.computed || member.optional || member.object.type !== 'Identifier') {
					return { reason: `Unsupported expression node "${node.type}".`, node };
				}
				const label = readListLabel('tallies', (member.object as jsep.Identifier).name);
				if ('reason' in label) return { reason: label.reason, node: member.object };
				// The identifier supplies a tally label. Only the bracket expression reads other game state.
				pending.push(member.property);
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
				const arities = FUNCTION_ARITIES[name];
				if (!arities) return { reason: `Unsupported function "${name}".`, node: call.callee };
				if (!arities.includes(call.arguments.length)) {
					const count = arities.join(' or ');
					return { reason: `Function "${name}" expects ${count} argument${count === '1' ? '' : 's'}.`, node };
				}
				// The callee is checked as a function name; all its arguments must still pass full expression validation.
				for (let index = call.arguments.length - 1; index >= 0; index--) pending.push(call.arguments[index]!);
				break;
			}
			default:
				return { reason: `Unsupported expression node "${node.type}".`, node };
		}
	}
}

/**
 * Parses and validates one complete expression in the strict WIC dialect.
 * @param text Receiver expression after copying and substitution.
 * @returns The validated AST or the reason the expression was rejected.
 */
export function parseConfigurationExpression(text: string): { expression: AnyExpression } | {
	reason: string; node?: AnyExpression;
} {
	// The parser splits ++/-- into adjacent operators instead of rejecting increment and decrement.
	for (const match of text.matchAll(UNSUPPORTED_TOKEN)) {
		if (match.groups?.operator) return { reason: `Unsupported expression token "${match[0]}".` };
	}
	try {
		const expression = new SyntaxParser(text).parse();
		return validateExpression(expression) ?? { expression };
	} catch (error) {
		return { reason: `Unable to parse expression: ${error instanceof Error ? error.message : String(error)}` };
	}
}
