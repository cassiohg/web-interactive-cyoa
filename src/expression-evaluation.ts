import { evaluate, type AnyExpression } from 'jse-eval';
import { diagnostics, type ConfigurationDiagnostic } from './diagnostics';

/** Instance states available to expressions through functions of the same names. */
export const INSTANCE_STATE_NAMES = ['selected', 'selectable', 'locked', 'forceSelected', 'hidden', 'frozen'] as const;
export type InstanceStateName = typeof INSTANCE_STATE_NAMES[number];

/**
 * Creates a context that reads the current counter values and element states as expressions need them.
 * @param readCounter Reads the current value for a counter label.
 * @param lookupStates Looks up the states a target provides by saved ID.
 * @returns The context to pass to the expression evaluator.
 */
export function createExpressionContext(
	readCounter: (label: string) => number,
	lookupStates: (id: string) => Readonly<Partial<Record<InstanceStateName, boolean>>> | undefined,
): Record<string, unknown> {
	// Only WIC functions occupy context properties. Other string keys read counters, including names on Object.prototype.
	const functions: Record<string, unknown> = Object.create(null);
	for (const state of INSTANCE_STATE_NAMES) {
		functions[state] = (target: unknown): boolean => {
			const id = String(target);
			const states = lookupStates(id);
			if (!states) {
				const targetKinds = state === 'locked' ? 'instance, cloner, or remover' : 'instance';
				throw new Error(`${state} could not find an ${targetKinds} with ID ${JSON.stringify(id)}.`);
			}
			const value = states[state];
			if (value === undefined) throw new Error(`The target with ID ${JSON.stringify(id)} has no ${state} state.`);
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

	return new Proxy(functions, {
		get(target, key) {
			if (typeof key !== 'string') return undefined;
			return Object.hasOwn(target, key) ? target[key] : readCounter(key);
		},
	});
}

/**
 * Evaluates a saved expression tree and reports any invalid result with its configuration context.
 * @param tree The expression tree validated during initialization.
 * @param context The current counter and element state context.
 * @param diagnostic The source, attribute and expression or list item to report on failure.
 * @returns The expression's number, string or boolean result, or undefined if evaluation is invalid.
 */
export function evaluateExpression(
	tree: AnyExpression,
	context: Record<string, unknown>,
	diagnostic: Omit<ConfigurationDiagnostic, 'reason'>,
): number | string | boolean | undefined {
	let result: unknown;
	try {
		result = evaluate(tree, context);
	} catch (error) {
		diagnostics.error({ ...diagnostic, reason: error instanceof Error ? error.message : String(error) });
		return undefined;
	}

	// Each configuration applies its own rules to supported result types, including non-finite numbers.
	if (typeof result === 'number' || typeof result === 'string' || typeof result === 'boolean') return result;
	diagnostics.error({ ...diagnostic, reason: 'Expected the expression to return a number, string or boolean.' });
	return undefined;
}
