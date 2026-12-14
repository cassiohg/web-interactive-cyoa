import { createEffect, createRoot, createSignal, createStore, flush, onCleanup, runWithOwner, untrack } from '@solidjs/signals';
import {
	applyClonerFrozen, applyClonerLimit, applyClonerLock, applyRemoverLock, enforceClonerLimit,
	type ClonerConfiguration, type ClonerRemoverConfiguration,
} from './cloning';
import type { WicElementConfiguration } from './configuration-data';
import { MAX_COUNTER_CONTRIBUTION } from './constants';
import { debugName, diagnostics } from './diagnostics';
import { requestDisplayUpdate, synchronizeDisplayCopies } from './display-copies';
import type { ExpressionValue } from './expression-evaluation';
import {
	createContributionReaders, createExpressionReader, createExpressionValueReader, getExpressionSource,
	isValidCounterContribution, registerExpressionEffect,
} from './expression-readers';
import {
	applyDecrementLock, applyIncrementBounds, applyIncrementColor, applyIncrementFrozen, applyIncrementLocks,
	enforceIncrementLimit, type DecrementConfiguration, type IncrementConfiguration,
} from './increments';
import { setupInstanceReactivity } from './reactivity-instance';
import { setPickerFrozen } from './picker';
import { applyRollFrozen, applyRollLimit, type RollConfiguration } from './rolls';
import type { PreparedElementConfiguration } from './template-expansion';
import { getWicState, updateCounterContribution, type WicState } from './wic-state';

/** Shared activation signals retained for one WIC lifetime. */
export interface ReactivityControls {
	readonly evaluationEnabled: () => boolean;
	readonly freezeEnabled: () => boolean;
	readonly enableEvaluation: (enabled: boolean) => void;
	readonly enableFreeze: (enabled: boolean) => void;
}

type ProvidedStateName = 'locked' | 'frozen';

/** Provides access to the applied states and the freeze result for the current update. */
export interface ProvidedStates {
	setProvidedState?: (name: ProvidedStateName, active: boolean) => void;
	readFrozen?: () => boolean;
}

/**
 * Makes a provided element's supported states readable before reactive evaluation starts.
 * @param configuration The element whose states will be published.
 * @param defaults The states this element provides and their initial values.
 */
export function initializeProvidedStates(
	configuration: WicElementConfiguration & ProvidedStates, defaults: Partial<Record<ProvidedStateName, boolean>>,
): void {
	const [states, setStates] = createStore(defaults, { name: debugName(configuration, 'state') });
	configuration.state = states;
	configuration.setProvidedState = (name, active) => setStates(draft => { draft[name] = active; });
}

/**
 * Applies a supported state to the element's read record and DOM class.
 * @param configuration The provided element that owns the state.
 * @param name The state to publish.
 * @param active Whether the state is true.
 */
export function applyProvidedState(
	configuration: WicElementConfiguration & ProvidedStates, name: ProvidedStateName, active: boolean,
): void {
	configuration.setProvidedState?.(name, active);
	configuration.element.classList.toggle(name, active);
}

/** Creates the shared signals on first use so later initialization calls use the same controls. */
function getReactivityControls(state: WicState): ReactivityControls {
	if (!state.reactivity) {
		const [evaluationEnabled, enableEvaluation] = createSignal(false, { name: 'evaluationEnabled' });
		const [freezeEnabled, enableFreeze] = createSignal(false, { name: 'freezeEnabled' });
		state.reactivity = { evaluationEnabled, enableEvaluation, freezeEnabled, enableFreeze };
	}
	return state.reactivity;
}

/** Disables WIC clicks, expression and freeze evaluation, then drains the disabled phase. */
export function pauseReactivity(): void {
	const wic = getWicState();
	wic.clicksEnabled = false;
	const { enableEvaluation, enableFreeze } = getReactivityControls(wic);
	runWithOwner(null, () => {
		enableEvaluation(false);
		enableFreeze(false);
		flush();
	});
}

/**
 * Queues a limit check for the current document after Solid applies its pending updates.
 * @param state The shared document state that owns pending checks.
 * @param configuration The cloner or increment whose count may be outside its limits.
 */
export function queueLimitCheck(state: WicState, configuration: ClonerConfiguration | IncrementConfiguration): void {
	state.pendingLimitChecks.add(configuration);
	if (state.limitCheckScheduled) return;
	state.limitCheckScheduled = true;
	queueMicrotask(() => {
		try {
			if (getWicState() === state && state.pendingLimitChecks.size) settleReactivity(state);
		} finally {
			state.limitCheckScheduled = false;
		}
	});
}

/**
 * Settles reactive updates and any pending count adjustments before restoring click handling.
 * @param state The WIC lifetime whose updates are settling.
 */
export function settleReactivity(state: WicState): void {
	// Reactive DOM changes can invoke authored callbacks. Hold WIC clicks until updates and adjustments settle.
	const { clicksEnabled } = state;
	state.clicksEnabled = false;
	try {
		flush();
		if (untrack(() => state.reactivity?.evaluationEnabled())) {
			// An adjustment can change either kind of limit. Flush before considering the next queued check.
			for (const configuration of state.pendingLimitChecks) {
				state.pendingLimitChecks.delete(configuration);
				const changed = configuration.kind === 'cloner'
					? enforceClonerLimit(state, configuration) : enforceIncrementLimit(state, configuration);
				if (changed) flush();
			}
		}
	} finally {
		state.clicksEnabled = clicksEnabled;
		if (clicksEnabled && (state.displayCopies.pending || state.summaries.pending.size)) requestDisplayUpdate(state);
	}
}

/** Settles expressions and DOM effects, then freeze evaluation, before enabling WIC clicks. */
export function activateReactivity(): void {
	const wic = getWicState();
	const { enableEvaluation, enableFreeze } = getReactivityControls(wic);
	runWithOwner(null, () => {
		enableEvaluation(true);
		settleReactivity(wic);
		enableFreeze(true);
		settleReactivity(wic);
	});
	synchronizeDisplayCopies(wic);
	wic.clicksEnabled = true;
}

/**
 * Registers one element's reactive behavior after its expressions have been resolved.
 * @param configuration Prepared instance or provided element.
 * @param state Shared counters and saved element indexes.
 * @param removeShowChildren Cleans up prepared children before `wic-show` replaces them.
 */
export function setupReactivity(
	configuration: PreparedElementConfiguration, state: WicState, removeShowChildren: (element: Element) => void,
): void {
	const hasControlExpression = (configuration.kind === 'cloner' || configuration.kind === 'roll') && (
		configuration.attributes.get('limit')?.resolved?.kind === 'expression' ||
		configuration.attributes.get('freeze')?.resolved?.kind === 'expression' ||
		(configuration.kind === 'cloner' && configuration.attributes.get('lock')?.resolved?.kind === 'expression'));
	const hasPairedLock = (configuration.kind === 'cloner-remover' || configuration.kind === 'decrement') &&
		configuration.attributes.get('lock')?.resolved?.kind === 'expression';
	const reactive = configuration.kind === 'instance' ? configuration.reactive :
		hasControlExpression || hasPairedLock || configuration.kind === 'increment' || configuration.kind === 'picker' ||
		configuration.element.localName === 'wic-show';
	if (!reactive) return;
	const { evaluationEnabled, freezeEnabled } = getReactivityControls(state);

	// Own each element separately so WIC can remove it without stopping the rest of the document.
	configuration.disposeReactivity = createRoot(dispose => {
		onCleanup(() => {
			configuration.disposeReactivity = undefined;
			if (configuration.kind === 'instance') {
				configuration.toggleSelection = undefined;
				configuration.changeSelection = undefined;
				configuration.state = undefined;
				configuration.mutableStates = undefined;
				configuration.setState = undefined;
			}
		});
		if (configuration.kind === 'instance') {
			const readFrozen = setupInstanceReactivity(configuration, state, evaluationEnabled, freezeEnabled);
			// Colors check freeze in the same computation pass, before the instance's frozen state is committed.
			setupColors(configuration, state, evaluationEnabled, readFrozen);
		} else if (configuration.kind === 'cloner') {
			setupClonerReactivity(configuration, state, evaluationEnabled, freezeEnabled);
		} else if (configuration.kind === 'increment') {
			setupIncrementReactivity(configuration, state, evaluationEnabled, freezeEnabled);
		} else if (configuration.kind === 'cloner-remover' || configuration.kind === 'decrement') {
			setupPairedLock(configuration, state, evaluationEnabled);
		} else if (configuration.kind === 'roll') {
			setupRollReactivity(configuration, state, evaluationEnabled, freezeEnabled);
		} else if (configuration.kind === 'picker') {
			const readFreeze = createExpressionReader(configuration, 'freeze', state);
			createEffect(() => freezeEnabled() ? Boolean(readFreeze?.()) : undefined, frozen => {
				if (frozen !== undefined) setPickerFrozen(state, configuration, frozen);
			}, { name: debugName(configuration, 'Apply picker freeze') });
		} else {
			setupShowReactivity(configuration, state, evaluationEnabled, removeShowChildren);
		}
		return dispose;
	});
}

/** Registers the cloner's accepted limit, lock, and freeze expressions while evaluation is paused. */
function setupClonerReactivity(
	configuration: ClonerConfiguration, state: WicState,
	evaluationEnabled: () => boolean, freezeEnabled: () => boolean,
): void {
	const { element } = configuration;
	const readLimit = createExpressionReader(configuration, 'limit', state);
	const readLock = createExpressionReader(configuration, 'lock', state);
	const readFreeze = createExpressionReader(configuration, 'freeze', state);
	const isFrozen = readFreeze
		? () => configuration.state?.frozen === true || (freezeEnabled() && Boolean(readFreeze())) : undefined;
	configuration.readFrozen = isFrozen;

	// WIC holds pending cap and lock updates as freeze begins and resumes them once the applied freeze clears.
	if (readFreeze) {
		createEffect(() => freezeEnabled() ? Boolean(readFreeze()) : undefined, frozen => {
			if (frozen === undefined) return;
			const cloner = state.cloners.get(element);
			if (cloner) applyClonerFrozen(state, cloner, frozen);
		}, { name: debugName(configuration, 'Apply cloner freeze') });
	}

	// WIC applies the current cap and lock results even when either one would independently lock the cloner.
	if (readLimit) {
		createEffect(() => evaluationEnabled() && !isFrozen?.() ? readLimit() : undefined, limit => {
			if (limit === undefined) return;
			const cloner = state.cloners.get(element);
			if (!cloner || cloner.frozen) return;
			if (validLimit(configuration, limit)) applyClonerLimit(state, cloner, limit);
		}, { name: debugName(configuration, 'Apply cloner limit') });
	}
	if (readLock) {
		createEffect(() => evaluationEnabled() && !isFrozen?.() ? Boolean(readLock()) : undefined, locked => {
			const cloner = state.cloners.get(element);
			if (cloner && !cloner.frozen && locked !== undefined) applyClonerLock(state, cloner, locked);
		}, { name: debugName(configuration, 'Apply cloner lock') });
	}
}

/** Evaluates a remover's or decrement's own lock while its paired element is unfrozen. */
function setupPairedLock(
	configuration: ClonerRemoverConfiguration | DecrementConfiguration, state: WicState, evaluationEnabled: () => boolean,
): void {
	const readLock = createExpressionReader(configuration, 'lock', state);
	if (!readLock) return;
	createEffect(() => {
		if (!evaluationEnabled()) return;
		const owner = configuration.kind === 'decrement'
			? configuration.increment && state.increments.get(configuration.increment)
			: configuration.cloner && state.cloners.get(configuration.cloner);
		// The owner can be freezing in this update before its applied freeze state changes.
		if (!owner?.configuration.readFrozen?.()) return Boolean(readLock());
	}, locked => {
		if (locked === undefined) return;
		if (configuration.kind === 'decrement') applyDecrementLock(state, configuration, locked);
		else applyRemoverLock(state, configuration, locked);
	}, { name: debugName(configuration, 'Apply paired lock') });
}

/** Checks the cap without coercion and reports an invalid result at its saved attribute. */
function validLimit(configuration: WicElementConfiguration, limit: ExpressionValue): limit is number {
	if (typeof limit === 'number' && Number.isInteger(limit)) return true;
	const { element } = configuration;
	const { originalValue, resolvedValue } = configuration.attributes.get('limit')!;
	diagnostics.error({ source: element, attributeName: 'limit', attributeValue: originalValue,
		offendingPart: resolvedValue, reason: `The ${element.localName} limit expression must return an integer.`,
		details: { value: limit } });
	return false;
}

/** Registers increment expressions in the same readers as instances and cloners. */
function setupIncrementReactivity(
	configuration: IncrementConfiguration, state: WicState,
	evaluationEnabled: () => boolean, freezeEnabled: () => boolean,
): void {
	const { element } = configuration;
	const readFreeze = createExpressionReader(configuration, 'freeze', state);
	const readMin = createExpressionReader(configuration, 'min', state);
	const readMax = createExpressionReader(configuration, 'max', state);
	const readLock = createExpressionReader(configuration, 'lock', state);
	const isFrozen = readFreeze
		? () => configuration.state?.frozen === true || (freezeEnabled() && Boolean(readFreeze())) : undefined;
	configuration.readFrozen = isFrozen;

	// The expression prevents pending updates when freeze begins. The applied state holds them until thawing finishes.
	if (readFreeze) {
		createEffect(() => freezeEnabled() ? Boolean(readFreeze()) : undefined, frozen => {
			const increment = state.increments.get(element);
			if (increment && frozen !== undefined) applyIncrementFrozen(state, increment, frozen);
		}, { name: debugName(configuration, 'Apply increment freeze') });
	}
	if (readMin || readMax) {
		// Read both bounds in the same update so WIC can check their order before applying either one.
		createEffect(() => {
			if (evaluationEnabled() && !isFrozen?.()) return { min: readMin?.(), max: readMax?.() };
		}, bounds => {
			const increment = state.increments.get(element);
			if (increment && !increment.frozen && bounds) {
				applyIncrementBounds(state, increment, bounds.min, bounds.max);
			}
		}, { name: debugName(configuration, 'Apply increment bounds') });
	}

	// Count changes update both lock states. Freeze keeps the last states applied to the paired elements.
	createEffect(() => {
		if (!evaluationEnabled() || isFrozen?.()) return;
		const increment = state.increments.get(element);
		if (increment) return { count: increment.readCount(), lockedByExpression: Boolean(readLock?.()) };
	}, lock => {
		const increment = state.increments.get(element);
		if (increment && lock) applyIncrementLocks(increment, lock.count, lock.lockedByExpression);
	}, { name: debugName(configuration, 'Apply increment locks') });

	// Share each per-click reader, then stage all amounts for this count in the same counter update phase.
	const contributions = [...createContributionReaders(configuration, state)];
	if (contributions.length) {
		const attribute = configuration.attributes.get('contributions')!;
		createEffect(() => {
			if (!evaluationEnabled()) return;
			const count = state.increments.get(element)?.readCount();
			if (count === undefined) return;
			return { count, amounts: count === 0 ? null : contributions.map(([, read]) => count * read()) };
		}, result => {
			if (!result || state.increments.get(element)?.configuration !== configuration) return;
			for (const [index, [label]] of contributions.entries()) {
				const amount = result.amounts?.[index];
				if (amount === undefined || isValidCounterContribution(amount)) {
					updateCounterContribution(state, configuration, label, amount);
				} else {
					diagnostics.error({
						source: element, attributeName: 'contributions', attributeValue: attribute.originalValue,
						offendingPart: label,
						reason: `Expected a finite counter contribution with magnitude at most ${MAX_COUNTER_CONTRIBUTION}.`,
						details: { label, count: result.count, value: amount },
					});
					updateCounterContribution(state, configuration, label, 0);
				}
			}
		}, { name: debugName(configuration, 'Apply increment contributions') });
		onCleanup(() => runWithOwner(null, () => {
			for (const [label] of contributions) updateCounterContribution(state, configuration, label);
		}));
	}

	setupColors(configuration, state, evaluationEnabled, isFrozen, (label, active) => {
		const increment = state.increments.get(element);
		if (increment) applyIncrementColor(increment, label, active);
	});
}

/** Evaluates a roll's limit in the regular settling phase and its freeze expression in the later freeze phase. */
function setupRollReactivity(
	configuration: RollConfiguration, state: WicState, evaluationEnabled: () => boolean, freezeEnabled: () => boolean,
): void {
	const { element } = configuration;
	const readLimit = createExpressionReader(configuration, 'limit', state);
	const readFreeze = createExpressionReader(configuration, 'freeze', state);
	if (readFreeze) {
		createEffect(() => freezeEnabled() ? Boolean(readFreeze()) : undefined, frozen => {
			const roll = state.rolls.get(element);
			if (roll && frozen !== undefined) applyRollFrozen(roll, frozen);
		}, { name: debugName(configuration, 'Apply roll freeze') });
	}
	if (readLimit) {
		// Hold the applied result while frozen and when freeze becomes truthy in this settling phase.
		createEffect(() => {
			if (evaluationEnabled() && !configuration.state?.frozen && !(readFreeze && freezeEnabled() && readFreeze())) {
				return readLimit();
			}
		}, limit => {
			const roll = state.rolls.get(element);
			if (roll && !roll.frozen && limit !== undefined && validLimit(configuration, limit)) {
				applyRollLimit(state, roll, limit);
			}
		}, { name: debugName(configuration, 'Apply roll limit') });
	}
}

/** Registers text and colors for `wic-show` using the shared expression context. */
function setupShowReactivity(
	configuration: WicElementConfiguration, wic: WicState, evaluationEnabled: () => boolean,
	removeShowChildren: (element: Element) => void,
): void {
	const { element } = configuration;
	registerExpressionEffect(
		wic, wic.expressionReaders.showText, getExpressionSource(configuration, 'expression'),
		evaluationEnabled, value => value === undefined ? null : String(value),
		value => {
			// Runtime insertions can add prepared elements after expansion cleared the authored children.
			if (element.firstElementChild) removeShowChildren(element);
			element.textContent = value ?? '';
			element.classList.toggle('error', value === null);
		},
		debugName(configuration, 'Update wic-show text'),
	);
	setupColors(configuration, wic, evaluationEnabled);
}

/** Applies valid HTML class tokens from the resolved colors list while the element can update them. */
function setupColors(
	configuration: WicElementConfiguration, wic: WicState,
	evaluationEnabled: () => boolean, isFrozen?: () => boolean,
	applyColor?: (label: string, active: boolean) => void,
): void {
	const attribute = configuration.attributes.get('colors');
	if (attribute?.resolved?.kind !== 'colors') return;

	for (const { label, expression, expressionText } of attribute.resolved.items) {
		// A color represents one class name. Empty and whitespace-containing names cannot be HTML class tokens.
		if (!expression || expressionText === null || !label || /[\t\n\f\r ]/.test(label)) continue;
		const diagnostic = {
			source: configuration.element, attributeName: 'colors', attributeValue: attribute.originalValue,
			offendingPart: `${label}: ${expressionText}`,
		};
		const source = { expression, expressionText, diagnostic };
		const apply = (active: boolean) => {
			if (applyColor) applyColor(label, active);
			else configuration.element.classList.toggle(label, active);
		};
		const name = debugName(configuration, `Apply color class ${label}`);
		if (!isFrozen) {
			registerExpressionEffect(wic, wic.expressionReaders.colors, source, evaluationEnabled, Boolean, apply, name);
			continue;
		}
		const read = createExpressionValueReader(wic, source, wic.expressionContext, name, { inline: true });
		createEffect(
			() => evaluationEnabled() && !isFrozen() ? Boolean(read()) : undefined,
			active => {
				if (active !== undefined) apply(active);
			},
			{ name },
		);
	}
}
