import { addBinaryOp, jsep, parse, type AnyExpression } from 'jse-eval';
import { FUNCTION_ARITIES, type CapturedAttribute, type ExtractedList } from './configuration-data';
import type { Diagnostics } from './diagnostics';
import { IDENTIFIER_NAME, parseListLabel, QUOTED_STRING_PATTERN, readQuotedString } from './label-validation';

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
addBinaryOp('|', 1, (left, right) => left || right);
addBinaryOp('&', 2, (left, right) => left && right);

const BINARY_OPERATORS = new Set([
	'||', '|', '&&', '&', '==', '!=', '===', '!==', '<', '>', '<=', '>=', '+', '-', '*', '/', '%', '**', '^',
]);
const UNARY_OPERATORS = new Set(['!', '+', '-']);
const UNSUPPORTED_TOKEN = new RegExp(`${QUOTED_STRING_PATTERN}|(?<operator>\\+\\+|--)`, 'gu');
const CLOSE_PARENTHESIS = ')'.charCodeAt(0);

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
function validateExpression(expression: AnyExpression, resolved = false): InvalidExpression | undefined {
	// An explicit stack checks nested nodes without imposing the JavaScript call stack's depth on validation.
	const pending = [expression];
	while (pending.length) {
		const node = pending.pop()!;
		switch (node.type) {
			case 'Literal': {
				const { value, raw } = node as jsep.Literal;
				if (typeof value !== 'number' && typeof value !== 'string' && typeof value !== 'boolean') {
					return { reason: 'Only number, boolean and string literals are allowed.', node };
				}
				if (resolved && typeof value === 'string') readQuotedString(raw);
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
				if (resolved && call.optional) {
					return { reason: 'Optional calls are not supported.', node };
				}
				if (call.callee.type !== 'Identifier') {
					return { reason: 'Only direct calls to WIC functions are allowed.', node: call.callee };
				}
				const name = (call.callee as jsep.Identifier).name;
				if (resolved && name === 'copy') {
					return { reason: 'Expected a direct copy call with a quoted ID and a literal attribute name.', node };
				}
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
	return undefined;
}

/**
 * Checks syntax without keeping the parsed tree or allowing an unresolved copy call through.
 * @param text Expression text with any copy calls replaced by grouped operands and parameters bound or masked.
 * @returns A rejection reason, or undefined if the text uses supported WIC expression syntax.
 */
export function validateConfigurationExpressionSyntax(text: string): string | undefined {
	// The parser splits ++/-- into adjacent operators instead of rejecting increment and decrement.
	for (const match of text.matchAll(UNSUPPORTED_TOKEN)) {
		if (match.groups?.operator) return `Unsupported expression token "${match[0]}".`;
	}
	try {
		return validateExpression(new SyntaxParser(text).parse(), true)?.reason;
	} catch (error) {
		return `Unable to parse expression: ${error instanceof Error ? error.message : String(error)}`;
	}
}

/** Parses one expression and reports rejection using saved source text rather than the current DOM. */
function parseExpression(
	expressionText: string,
	element: Element,
	attributeName: string,
	attribute: CapturedAttribute,
	diagnostics: Diagnostics,
	item?: ExtractedList['items'][number],
): AnyExpression | null {
	// Syntax and tree validation share expression-level rejection, while successful trees retain their original nodes.
	let reason: string;
	let invalidNode: AnyExpression | undefined;
	try {
		const expression = parse(expressionText);
		let invalid = validateExpression(expression);
		// Extraction identifies standalone copy calls; check their fixed arguments before saving the accepted tree.
		if (!invalid) {
			const argument = item?.kind === 'copy'
				? (expression as jsep.CallExpression).arguments.find(argument =>
					argument.type !== 'Literal' || typeof (argument as jsep.Literal).value !== 'string')
				: undefined;
			if (!argument) return expression;
			invalid = { reason: 'Standalone list copy arguments must be string literals.', node: argument };
		}
		reason = invalid.reason;
		invalidNode = invalid.node;
	} catch (error) {
		reason = `Unable to parse expression: ${error instanceof Error ? error.message : String(error)}`;
	}

	// Local entries reconstruct their whole item; copies and scalars already retain the complete offending expression.
	const separator = attribute.kind === 'contributions' ? '+=' : ':';
	const offendingPart = item?.kind === 'entry'
		? `${item.labelText} ${separator} ${expressionText}` : expressionText;
	diagnostics.error({
		source: element,
		attributeName,
		attributeValue: attribute.originalValue,
		offendingPart,
		reason,
		details: { expressionText, node: invalidNode },
	});
	return null;
}

/**
 * Parses local labels and expressions in one attribute, saving accepted names and whole-tree-validated ASTs.
 * A rejected scalar retains null instead of a usable tree; a rejected label or list expression removes only its item.
 * Standalone list copies require two string-literal arguments; expression copies allow supported expressions.
 * Copy targets, evaluation and DOM presentation remain later operations.
 *
 * @param element Actual source element retained for diagnostics, including after DOM edits or removal.
 * @param attributeName Name of the captured attribute, used for diagnostics and the empty selectable default.
 * @param attribute Captured attribute whose extracted record receives decoded labels, trees or scalar rejection.
 * @param diagnostics Existing reporting service supplied with saved original values and reconstructed whole items.
 * @returns Nothing; source strings, owner maps and surviving item identities remain intact.
 */
export function parseConfigurationAttributeExpressions(
	element: Element,
	attributeName: string,
	attribute: CapturedAttribute,
	diagnostics: Diagnostics,
): void {
	// Nonconfiguration values and records not yet extracted have no expression content to parse.
	if (!attribute.kind || !attribute.extracted) return;
	if (attribute.kind === 'expression') {
		const content = attribute.extracted;
		if (content.expression === undefined) {
			// An empty selectable requests its saved-presence default without defining an expression to copy.
			content.expression = attributeName === 'selectable' && content.expressionText === ''
				? null : parseExpression(content.expressionText, element, attributeName, attribute, diagnostics);
		}
		return;
	}

	// Validate local labels before their expressions, compacting the same list without losing valid neighbors.
	const { items } = attribute.extracted;
	let retained = 0;
	for (const item of items) {
		if (item.kind === 'entry' && !parseListLabel(attribute.kind, item, element, attributeName, attribute, diagnostics)) {
			continue;
		}
		if (item.expressionText !== null && item.expression === undefined) {
			const expression = parseExpression(item.expressionText, element, attributeName, attribute, diagnostics, item);
			if (expression === null) continue;
			item.expression = expression;
		}
		items[retained++] = item;
	}
	items.length = retained;
}
