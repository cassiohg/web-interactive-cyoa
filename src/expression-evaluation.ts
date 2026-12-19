import { addEvaluator, evaluate, type AnyExpression, type jsep } from 'jse-eval';
import { diagnostics, type ConfigurationDiagnostic } from './diagnostics';

/** Element states available to expressions through functions of the same names. */
export const INSTANCE_STATE_NAMES = ['selected', 'selectable', 'locked', 'forceSelected', 'hidden', 'frozen'] as const;
export type InstanceStateName = typeof INSTANCE_STATE_NAMES[number];
export type ExpressionValue = number | string | boolean;

/** A runtime error before it is attributed to a receiver. */
export interface ExpressionFailure {
	readonly reason: string;
}

export type ExpressionResult = ExpressionValue | ExpressionFailure;

const tallyReaders = new WeakMap<Record<string, unknown>, (label: string, value: number) => number>();

// Validated member expressions contain a tally label and one bracket expression. The label is independent of counters.
addEvaluator<jsep.MemberExpression>('MemberExpression', function (node, context) {
	const { name: label } = node.object as jsep.Identifier;
	const value = this.eval(node.property);
	if (typeof value !== 'number') throw new Error(`Tally "${label}" lookup expects a number inside the brackets.`);
	const readTally = tallyReaders.get(context!);
	if (!readTally) throw new Error('The expression context has no tally reader.');
	return readTally(label, value);
});

/**
 * Creates a context that reads the current counter values, tally counts and element states as expressions need them.
 * @param readCounter Reads the current value for a counter label.
 * @param lookupStates Looks up the states a target provides by saved ID.
 * @param readTally Reads the current count for a tally label and number.
 * @returns The context to pass to the expression evaluator.
 */
export function createExpressionContext(
	readCounter: (label: string) => number,
	lookupStates: (id: string) => Readonly<Partial<Record<InstanceStateName, boolean>>> | undefined,
	readTally: (label: string, value: number) => number,
): Record<string, unknown> {
	// Only WIC functions occupy context properties. Other string keys read counters, including names on Object.prototype.
	const functions: Record<string, unknown> = Object.create(null);
	for (const state of INSTANCE_STATE_NAMES) {
		functions[state] = (target: unknown): boolean => {
			const id = String(target);
			const states = lookupStates(id);
			if (!states) throw new Error(`${state} could not find a target with ID ${JSON.stringify(id)}.`);
			const value = states[state];
			if (value === undefined) {
				throw new Error(`The target with ID ${JSON.stringify(id)} has no ${state} state.`);
			}
			return value;
		};
	}

	// Check both arguments before applying the specified scaling and JavaScript rounding operation.
	for (const name of ['round', 'floor', 'ceil'] as const) {
		functions[name] = (value: unknown, precision: unknown = 0): number => {
			if (typeof value !== 'number') throw new Error(`${name} expects a number as its first argument.`);
			if (typeof precision !== 'number' || !Number.isInteger(precision) || precision < 0) {
				throw new Error(`${name} expects a non-negative integer precision.`);
			}
			const scale = 10 ** precision;
			return Math[name](value * scale) / scale;
		};
	}

	const context = new Proxy(functions, {
		get(target, key) {
			if (typeof key !== 'string') return undefined;
			return Object.hasOwn(target, key) ? target[key] : readCounter(key);
		},
	});
	tallyReaders.set(context, readTally);
	return context;
}

const constantExpressionValues = new WeakMap<AnyExpression, ExpressionValue | null>();
const gameStateRead = new Error('Expression evaluation needs game state.');

function stopOnGameStateRead(): never {
	throw gameStateRead;
}

const constantExpressionContext = createExpressionContext(stopOnGameStateRead, stopOnGameStateRead, stopOnGameStateRead);

/**
 * Saves a value when a complete expression evaluates without reading counters, tallies or element states.
 * @param tree The expression tree validated for the receiver after copy resolution and scope substitution.
 * @returns The saved primitive, or undefined if evaluation needs game state or fails.
 */
export function getConstantExpressionValue(tree: AnyExpression): ExpressionValue | undefined {
	const cached = constantExpressionValues.get(tree);
	if (cached !== undefined) return cached ?? undefined;

	// WIC's evaluator follows the same branches and operators when all inputs it reads are fixed.
	let value: ExpressionValue | null = null;
	try {
		const result: unknown = evaluate(tree, constantExpressionContext);
		if (isExpressionValue(result)) value = result;
	} catch {
		// Defer diagnostics until the receiver evaluates the expression in its live context.
	}
	constantExpressionValues.set(tree, value);
	return value ?? undefined;
}

function isExpressionValue(value: unknown): value is ExpressionValue {
	return typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean';
}

/**
 * Evaluates a validated tree before attributing errors to a configuration.
 * @param tree The validated expression to evaluate.
 * @param context The current counter, tally and element state context.
 * @returns The expression value or its runtime error reason.
 */
export function evaluateExpressionResult(tree: AnyExpression, context: Record<string, unknown>): ExpressionResult {
	try {
		const result: unknown = evaluate(tree, context);
		// Each receiver applies its own rules to the supported types, including non-finite numbers.
		if (isExpressionValue(result)) return result;
		return { reason: 'Expected the expression to return a number, string or boolean.' };
	} catch (error) {
		return { reason: error instanceof Error ? error.message : String(error) };
	}
}

/**
 * Evaluates a saved expression tree and reports any invalid result with its configuration context.
 * @param tree The expression tree validated during initialization.
 * @param context The current counter, tally and element state context.
 * @param diagnostic The source, attribute and expression or list item to report on failure.
 * @returns The expression's number, string or boolean result, or undefined if evaluation is invalid.
 */
export function evaluateExpression(
	tree: AnyExpression,
	context: Record<string, unknown>,
	diagnostic: Omit<ConfigurationDiagnostic, 'reason'>,
): ExpressionValue | undefined {
	const result = evaluateExpressionResult(tree, context);
	if (typeof result !== 'object') return result;
	diagnostics.error({ ...diagnostic, reason: result.reason });
}
