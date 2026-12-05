import { createEffect, createMemo, createRoot, onCleanup, runWithOwner } from '@solidjs/signals';
import type { AnyExpression } from 'jse-eval';
import type { WicElementConfiguration } from './configuration-data';
import { debugName, diagnostics, type ConfigurationDiagnostic } from './diagnostics';
import {
	createExpressionContext, evaluateExpressionResult, getConstantExpressionValue,
	type ExpressionFailure, type ExpressionResult, type ExpressionValue,
} from './expression-evaluation';
import { readsSavedState } from './expression-parsing';
import type { WicState } from './wic-state';

type ExpressionContext = WicState['expressionContext'];
type ExpressionDiagnostic = Omit<ConfigurationDiagnostic, 'reason'>;

/** A resolved expression paired with the saved details of one use. */
export interface ExpressionSource {
	readonly expression: AnyExpression;
	readonly expressionText: string;
	readonly diagnostic: ExpressionDiagnostic;
}

interface InvalidContribution extends ExpressionFailure {
	readonly value: ExpressionValue;
}

type Reading = ExpressionResult | InvalidContribution;

interface ExpressionReader {
	readonly evaluate: () => Reading;
	uses: number;
	contributions: number;
	memo?: { readonly read: () => Reading; readonly dispose: () => void };
}

interface ReaderOptions {
	readonly inline?: true;
	readonly local?: true;
	readonly contributionLabel?: string;
}

interface ExpressionReceiver<T> {
	readonly diagnostic: ExpressionDiagnostic;
	readonly apply: (value: T) => void;
}

interface ExpressionEffect<T> {
	readonly receivers: Set<ExpressionReceiver<T>>;
	readonly dispose: () => void;
}

type ExpressionEffects<T> = Map<string, ExpressionEffect<T>>;

interface ProspectiveContext {
	readonly context: ExpressionContext;
	uses: number;
}

/** Returns the expression reader and effect registries for one WIC lifetime. */
export function createExpressionReaders() {
	return {
		readers: new WeakMap<ExpressionContext, Map<string, ExpressionReader>>(),
		prospectiveContexts: new Map<string, ProspectiveContext>(),
		counterText: new Map<string, ExpressionEffect<string>>(),
		hidden: new Map<string, ExpressionEffect<boolean>>(),
		colors: new Map<string, ExpressionEffect<boolean>>(),
	};
}

function isFiniteContribution(value: ExpressionValue): value is number {
	return typeof value === 'number' && Number.isFinite(value);
}

function invalidContribution(value: ExpressionValue): InvalidContribution {
	return { reason: 'Expected a finite counter contribution.', value };
}

function readExpression(expression: AnyExpression, context: ExpressionContext, contribution: boolean): Reading {
	const result = evaluateExpressionResult(expression, context);
	return contribution && typeof result !== 'object' && !isFiniteContribution(result)
		? invalidContribution(result) : result;
}

function registerReader(
	state: WicState, source: ExpressionSource, context: ExpressionContext, name: string, options?: ReaderOptions,
): () => Reading {
	const { expression, expressionText } = source;
	const contribution = options?.contributionLabel !== undefined;
	// A newly active reader must look up saved IDs even if another receiver kept its result alive.
	if (options?.local || readsSavedState(expression)) {
		const evaluate = () => readExpression(expression, context, contribution);
		return options?.inline ? evaluate : createMemo(evaluate, { lazy: true, name });
	}

	const { readers } = state.expressionReaders;
	let entries = readers.get(context);
	if (!entries) readers.set(context, entries = new Map());
	let entry = entries.get(expressionText);
	if (!entry) {
		const created: ExpressionReader = {
			evaluate: () => readExpression(expression, context, created.contributions > 0),
			uses: 0,
			contributions: 0,
		};
		entries.set(expressionText, entry = created);
	}

	// Preparation is paused, so existing readers switch to the shared memo on activation.
	entry.uses++;
	if (contribution) entry.contributions++;
	if (!entry.memo && entry.uses > 1) {
		const evaluate = entry.evaluate;
		entry.memo = runWithOwner(null, () => createRoot(dispose => ({
			read: createMemo(evaluate, { lazy: true, name: `Evaluate shared expression (${expressionText})` }), dispose,
		})));
	}
	const read = entry.memo || options?.inline ? entry.evaluate : createMemo(entry.evaluate, { lazy: true, name });
	const registered = entry;
	onCleanup(() => {
		if (contribution) registered.contributions--;
		if (--registered.uses) return;
		entries.delete(expressionText);
		if (!entries.size) readers.delete(context);
		registered.memo?.dispose();
	});
	return () => (registered.memo?.read ?? read)();
}

function reportFailure(failure: ExpressionFailure, diagnostic: ExpressionDiagnostic, contributionLabel?: string): void {
	const { reason } = failure;
	if ('value' in failure) {
		diagnostics.error({ ...diagnostic, reason, details: { label: contributionLabel, value: failure.value } });
	} else {
		diagnostics.error({ ...diagnostic, reason });
	}
}

/**
 * Reads a resolved expression with its receiver's validation and diagnostic context.
 * @param state The WIC lifetime that owns shared readers.
 * @param source The validated expression and saved receiver details.
 * @param context How this expression reads the current game state.
 * @param name The operation's Solid diagnostic name.
 * @param options Whether to evaluate inline if alone, keep the reader local, or validate a contribution.
 * @returns A reader to call while evaluation is enabled that supplies the value when valid.
 */
export function createExpressionValueReader(
	state: WicState, source: ExpressionSource, context: ExpressionContext, name: string, options?: ReaderOptions,
): () => ExpressionValue | undefined {
	const constant = getConstantExpressionValue(source.expression);
	const label = options?.contributionLabel;
	if (constant !== undefined) {
		if (label === undefined || isFiniteContribution(constant)) return () => constant;
		return createMemo(() => {
			reportFailure(invalidContribution(constant), source.diagnostic, label);
			return undefined;
		}, { lazy: true, name });
	}

	const read = registerReader(state, source, context, name, options);
	let reported: ExpressionFailure | undefined;
	return () => {
		const result = read();
		if (typeof result !== 'object') return result;
		if (label === undefined && 'value' in result) return result.value;
		if (reported !== result) {
			reported = result;
			reportFailure(result, source.diagnostic, label);
		}
	};
}

/**
 * Gets a resolved scalar expression and the saved details for reporting errors.
 * @param configuration The element's saved configuration.
 * @param name The attribute name in the saved configuration.
 * @returns The accepted expression and its diagnostic details, if present.
 */
export function getExpressionSource(configuration: WicElementConfiguration, name: string): ExpressionSource | undefined {
	const attribute = configuration.attributes.get(name);
	if (attribute?.resolved?.kind !== 'expression') return;
	const { expression, expressionText } = attribute.resolved;
	const diagnostic = {
		source: configuration.element, attributeName: name, attributeValue: attribute.originalValue,
		offendingPart: expressionText,
	};
	return { expression, expressionText, diagnostic };
}

/**
 * Creates a reader for a resolved scalar expression using the current game state.
 * @param configuration The element's saved configuration.
 * @param name The attribute name in the saved configuration.
 * @param wic The WIC lifetime that owns the expression context and readers.
 * @returns A reader for the accepted expression, if present.
 */
export function createExpressionReader(configuration: WicElementConfiguration, name: string, wic: WicState) {
	const source = getExpressionSource(configuration, name);
	return source && createExpressionValueReader(
		wic, source, wic.expressionContext, debugName(configuration, `Evaluate ${name} attribute`),
	);
}

/**
 * Creates reusable amount readers for the resolved contributions on an instance or increment.
 * @param configuration The element's saved configuration.
 * @param wic The WIC lifetime that owns the expression context and readers.
 * @returns Amount readers by resolved counter label. A reader returns zero for an invalid amount.
 */
export function createContributionReaders(configuration: WicElementConfiguration, wic: WicState) {
	const attribute = configuration.attributes.get('contributions');
	const contributions = new Map<string, () => number>();
	if (attribute?.resolved?.kind !== 'contributions') return contributions;

	for (const { label, expression, expressionText } of attribute.resolved.items) {
		if (!expression || expressionText === null) continue;
		const constant = getConstantExpressionValue(expression);
		if (typeof constant === 'number' && Number.isFinite(constant)) {
			contributions.set(label, () => constant);
			continue;
		}
		const diagnostic = {
			source: configuration.element, attributeName: 'contributions', attributeValue: attribute.originalValue,
			offendingPart: `${label} += ${expressionText}`, details: { label },
		};
		const read = createExpressionValueReader(
			wic, { expression, expressionText, diagnostic }, wic.expressionContext,
			debugName(configuration, `Evaluate contribution to ${label}`), { contributionLabel: label },
		);
		contributions.set(label, () => {
			const value = read();
			return typeof value === 'number' ? value : 0;
		});
	}
	return contributions;
}

/**
 * Shares a counter context among deselected instances with the same finite constant contributions.
 * @param state The WIC lifetime that owns the context.
 * @param amounts The accepted counter labels and amounts for one instance.
 * @returns A context that adds the amounts to the current totals while reading counters.
 */
export function registerProspectiveContext(state: WicState, amounts: ReadonlyMap<string, number>): ExpressionContext {
	const labels = [...amounts.keys()].sort();
	const key = JSON.stringify(labels.map(label => {
		const amount = amounts.get(label)!;
		return [label, Object.is(amount, -0) ? '-0' : amount];
	}));
	const { prospectiveContexts } = state.expressionReaders;
	let entry = prospectiveContexts.get(key);
	if (!entry) {
		const context = createExpressionContext(
			label => state.readCounterTotal(label) + (amounts.get(label) ?? 0), state.lookupStates,
		);
		prospectiveContexts.set(key, entry = { context, uses: 0 });
	}
	entry.uses++;
	const registered = entry;
	onCleanup(() => {
		if (!--registered.uses) prospectiveContexts.delete(key);
	});
	return entry.context;
}

/**
 * Applies one expression result to all registered receivers of a compatible operation.
 * @param state The WIC lifetime that owns the effect and expression reader.
 * @param effects The groups for this operation and its common evaluation gate.
 * @param source The resolved expression and diagnostic source, if an expression was accepted.
 * @param evaluationEnabled The shared evaluation control.
 * @param convert Converts the value or its absence into the value to apply.
 * @param apply Applies that value to this receiver.
 * @param name The operation's Solid diagnostic name.
 */
export function registerExpressionEffect<T>(
	state: WicState, effects: ExpressionEffects<T>, source: ExpressionSource | undefined,
	evaluationEnabled: () => boolean, convert: (value: ExpressionValue | undefined) => T,
	apply: (value: T) => void, name: string,
): void {
	const constant = source && getConstantExpressionValue(source.expression);
	if (!source || constant !== undefined) {
		createEffect(() => evaluationEnabled() ? convert(constant) : undefined, value => {
			if (value !== undefined) apply(value);
		}, { name });
		return;
	}

	// These receivers use the shared game-state context and the same evaluation gate.
	const { expressionText, diagnostic } = source;
	let effect = effects.get(expressionText);
	if (!effect) {
		effect = runWithOwner(null, () => createRoot(dispose => {
			const receivers = new Set<ExpressionReceiver<T>>();
			const read = registerReader(state, source, state.expressionContext, name, { inline: true });
			createEffect(() => {
				if (!evaluationEnabled()) return;
				const result = read();
				if (typeof result !== 'object') return convert(result);
				if ('value' in result) return convert(result.value);
				for (const receiver of receivers) reportFailure(result, receiver.diagnostic);
				return convert(undefined);
			}, value => {
				if (value !== undefined) for (const receiver of receivers) receiver.apply(value);
			}, { name: `Apply shared expression (${expressionText})` });
			return { receivers, dispose };
		}));
		effects.set(expressionText, effect);
	}
	const receiver = { diagnostic, apply };
	effect.receivers.add(receiver);
	const registered = effect;
	onCleanup(() => {
		registered.receivers.delete(receiver);
		if (registered.receivers.size) return;
		effects.delete(expressionText);
		registered.dispose();
	});
}
