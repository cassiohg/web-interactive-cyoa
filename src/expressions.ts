import { addBinaryOp, jsep, parse, type AnyExpression } from 'jse-eval';
import type { Diagnostics } from './diagnostics';

/** Captured configuration context supplied by the caller before configuration attributes are removed or changed. */
export interface ExpressionSource {
	readonly source: Element;
	readonly attributeName: string;
	/** The original complete attribute value; null and an authored empty string remain distinct. */
	readonly attributeValue: string | null;
	readonly listItem?: string;
	readonly label?: string;
}

/** An accepted tree and its diagnostic context, retained for the owning configuration's lifetime. */
export interface SavedExpression {
	/** The resolved expression text can differ from the original complete attribute value. */
	readonly text: string;
	/** Every branch has been validated, and logical aliases use the evaluator's built-in lazy operators. */
	readonly tree: AnyExpression;
	readonly context: ExpressionSource;
}

/** A rejected parse has no saved tree; later evaluation failures will not change this parsing outcome. */
export type ExpressionParseResult =
	| { readonly ok: true; readonly expression: SavedExpression }
	| { readonly ok: false };

/** One table supplies both reserved function names and the minimum/maximum arities used by tree validation. */
const FUNCTION_ARITIES = new Map<string, readonly [number, number]>([
	['selected', [1, 1]],
	['selectable', [1, 1]],
	['locked', [1, 1]],
	['forceSelected', [1, 1]],
	['frozen', [1, 1]],
	['hidden', [1, 1]],
	['copy', [2, 2]],
	['round', [1, 2]],
	['floor', [1, 2]],
	['ceil', [1, 2]],
]);

// The module removes conflicting defaults before registering WIC's meanings, once before any caller parses an expression.
for (const operator of ['&', '|', '^', '??', '<<', '>>', '>>>']) jsep.removeBinaryOp(operator);
jsep.removeUnaryOp('~');
jsep.removeLiteral('null');
addBinaryOp('**', 11, true, (left, right) => left ** right);
addBinaryOp('^', 11, true, (left, right) => left ** right);
addBinaryOp('&', 2, (left, right) => left && right);
addBinaryOp('|', 1, (left, right) => left || right);

/** A transient problem retains only the information needed to report the rejected parse or tree. */
interface ExpressionProblem {
	readonly phase: 'parse' | 'validation';
	readonly reason: string;
	readonly offendingPart?: string;
	readonly index?: number;
	readonly node?: AnyExpression;
}

/** Identifies the rejected node without creating a second representation or index of the expression tree. */
function invalidNode(node: AnyExpression, reason: string, offendingPart?: string): ExpressionProblem {
	// The parser supplies no node ranges, so known structural tokens identify unsupported nodes without rescanning the text.
	const part = offendingPart ?? (node.type === 'ThisExpression' ? 'this'
		: node.type === 'ArrayExpression' ? '['
			: node.type === 'MemberExpression' ? (node.computed ? '[' : '.') : undefined);
	return { phase: 'validation', reason, offendingPart: part, node };
}

/** Validates all reachable syntax branches and normalizes logical aliases during the same traversal. */
function validateTree(node: AnyExpression): ExpressionProblem | undefined {
	// The validator accepts primitive literals and counter identifiers, excluding names reserved for WIC functions.
	switch (node.type) {
		case 'Literal': {
			const literal = node as jsep.Literal;
			if (['number', 'boolean', 'string'].includes(typeof literal.value)) return;
			return invalidNode(node, 'Expression literals must be numbers, booleans, or strings.', literal.raw);
		}
		case 'Identifier': {
			const { name } = node as jsep.Identifier;
			if (name === 'null') return invalidNode(node, 'The null literal is not supported.', name);
			if (FUNCTION_ARITIES.has(name)) {
				return invalidNode(node, 'Reserved function names cannot be used as counter identifiers.', name);
			}
			return;
		}
		case 'UnaryExpression':
			return validateTree((node as jsep.UnaryExpression).argument);
		case 'BinaryExpression': {
			// The validator visits both operands before replacing aliases with operators that jse-eval evaluates lazily.
			const binary = node as jsep.BinaryExpression;
			const problem = validateTree(binary.left) ?? validateTree(binary.right);
			if (problem) return problem;
			if (binary.operator === '&') binary.operator = '&&';
			if (binary.operator === '|') binary.operator = '||';
			return;
		}
		case 'ConditionalExpression': {
			// The validator inspects the test and both branches without evaluating the condition or any branch.
			const conditional = node as jsep.ConditionalExpression;
			return validateTree(conditional.test)
				?? validateTree(conditional.consequent)
				?? validateTree(conditional.alternate);
		}
		case 'CallExpression': {
			// Only an allowed identifier can name a call; the validator never resolves a runtime function or target.
			const call = node as jsep.CallExpression;
			if (call.callee.type !== 'Identifier') {
				return invalidNode(call.callee, 'Expression calls must directly name an allowed WIC function.');
			}
			const { name } = call.callee as jsep.Identifier;
			const arity = FUNCTION_ARITIES.get(name);
			if (!arity) return invalidNode(node, `Unsupported expression function: ${name}.`, name);
			if (call.arguments.length < arity[0] || call.arguments.length > arity[1]) {
				const expected = arity[0] === arity[1] ? `${arity[0]}` : `${arity[0]} or ${arity[1]}`;
				return invalidNode(node, `${name} expects ${expected} argument(s).`, name);
			}

			// The validator checks every argument's syntax while leaving argument values and target lookup for evaluation.
			for (const argument of call.arguments) {
				const problem = validateTree(argument);
				if (problem) return problem;
			}
			return;
		}
		default:
			// The rejected node identifies unsupported structure even when the parser supplies no exact source range.
			return invalidNode(node, `Unsupported expression node: ${node.type}.`);
	}
}

/** Reports one rejected expression using captured values rather than consulting the current DOM. */
function rejectExpression(
	text: string,
	context: ExpressionSource,
	diagnostics: Diagnostics,
	problem: ExpressionProblem,
): ExpressionParseResult {
	// The reporter preserves enclosing list context and the detected node or parser position alongside the expression text.
	const { reason, offendingPart, ...details } = problem;
	diagnostics.error({
		source: context.source,
		attributeName: context.attributeName,
		attributeValue: context.attributeValue,
		reason,
		...(offendingPart !== undefined ? { offendingPart } : {}),
		details: {
			expression: text,
			...(context.listItem !== undefined ? { listItem: context.listItem } : {}),
			...(context.label !== undefined ? { label: context.label } : {}),
			...details,
		},
	});
	return { ok: false };
}

/**
 * Parses resolved configuration text once and validates its complete tree before saving it.
 * No counter/state/copy operations run, and the caller owns the returned tree and captured context.
 *
 * @param text Resolved expression text, excluding any enclosing list label or other list items.
 * @param context Actual source element and original attribute/list context already captured by configuration processing.
 * @param diagnostics Shared service used to report syntax and tree-validation failures.
 * @returns A saved expression on success, or a distinct failure result after reporting the rejected expression.
 */
export function parseExpression(
	text: string,
	context: ExpressionSource,
	diagnostics: Diagnostics,
): ExpressionParseResult {
	// The parser produces a candidate tree without consulting configuration attributes or any current game state.
	let tree: AnyExpression;
	try {
		tree = parse(text);
	} catch (error) {
		// jsep supplies a character index for syntax errors; an end-of-input position has no offending character.
		const index = error instanceof Error && 'index' in error && typeof error.index === 'number'
			? error.index : undefined;
		return rejectExpression(text, context, diagnostics, {
			phase: 'parse',
			reason: `Expression syntax is invalid: ${error instanceof Error ? error.message : String(error)}`,
			...(index !== undefined ? { index } : {}),
			...(index !== undefined && text[index] !== undefined ? { offendingPart: text[index] } : {}),
		});
	}

	// The validator discards the entire expression at its first invalid node, including errors in unchosen branches.
	const problem = validateTree(tree);
	if (problem) return rejectExpression(text, context, diagnostics, problem);

	// The saved expression snapshots caller-supplied context so later DOM or caller-object edits cannot replace it.
	return { ok: true, expression: { text, tree, context: { ...context } } };
}
