import { createEffect, createRoot, createSignal, flush, onCleanup, runWithOwner, untrack } from '@solidjs/signals';
import { applyClonerFrozen, applyClonerLimit, enforceClonerLimit, type ClonerConfiguration } from './cloning';
import type { WicElementConfiguration } from './configuration-data';
import { debugName, diagnostics } from './diagnostics';
import { requestDisplayUpdate, synchronizeDisplayCopies } from './display-copies';
import type { ExpressionValue } from './expression-evaluation';
import {
	createContributionReaders, createExpressionReader, createExpressionValueReader, getExpressionSource,
	registerExpressionEffect,
} from './expression-readers';
import {
	applyIncrementColor, applyIncrementFrozen, applyIncrementLimit, applyIncrementLocks, enforceIncrementLimit,
	type IncrementConfiguration,
} from './increments';
import { setupInstanceReactivity } from './reactivity-instance';
import { setPickerFrozen } from './picker';
import type { PreparedElementConfiguration } from './template-expansion';
import { getWicState, updateCounterContribution, type WicState } from './wic-state';

/** Shared activation signals retained for one WIC lifetime. */
export interface ReactivityControls {
	readonly evaluationEnabled: () => boolean;
	readonly freezeEnabled: () => boolean;
	readonly enableEvaluation: (enabled: boolean) => void;
	readonly enableFreeze: (enabled: boolean) => void;
}

/** The readable lock state and its publisher for a named provided element. */
export interface LockState {
	state?: { readonly locked: boolean };
	setLocked?: (locked: boolean) => void;
}

/** Makes a provided element's initial lock readable by saved ID. */
export function initializeLockedState(configuration: WicElementConfiguration & LockState, locked: boolean): void {
	if (configuration.id === null) return;
	const [readLocked, setLocked] = createSignal(locked, { name: `locked (#${configuration.id})` });
	configuration.state = { get locked() { return readLocked(); } };
	configuration.setLocked = setLocked;
}

/** Publishes a provided element's lock to expressions and to its DOM class. */
export function applyLockedState(configuration: WicElementConfiguration & LockState, locked: boolean): void {
	configuration.setLocked?.(locked);
	configuration.element.classList.toggle('locked', locked);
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
 * Queues a cap check for the current document after Solid applies its pending updates.
 * @param state The shared document state that owns pending checks.
 * @param configuration The cloner or increment whose count may exceed its cap.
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
 * Settles reactive updates and any pending limit reductions before restoring click handling.
 * @param state The WIC lifetime whose updates are settling.
 */
export function settleReactivity(state: WicState): void {
	// Reactive DOM changes can invoke authored callbacks. Hold WIC clicks until updates and reductions settle.
	const { clicksEnabled } = state;
	state.clicksEnabled = false;
	try {
		flush();
		if (untrack(() => state.reactivity?.evaluationEnabled())) {
			// A batch can change either kind of cap. Flush before considering the next queued check.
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
 * @param removeCounterChildren Cleans up the counter's children before its display replaces them.
 */
export function setupReactivity(
	configuration: PreparedElementConfiguration, state: WicState, removeCounterChildren: (counter: Element) => void,
): void {
	const reactiveCloner = configuration.kind === 'cloner' && (
		configuration.attributes.get('limit')?.resolved?.kind === 'expression' ||
		configuration.attributes.get('freeze')?.resolved?.kind === 'expression');
	const reactive = configuration.kind === 'instance' ? configuration.reactive :
		reactiveCloner || configuration.kind === 'increment' || configuration.kind === 'picker' ||
		configuration.element.localName === 'wic-counter';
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
			} else if (configuration.kind === 'cloner' || configuration.kind === 'increment') {
				configuration.frozenSignal = undefined;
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
		} else if (configuration.kind === 'picker') {
			const readFreeze = createExpressionReader(configuration, 'freeze', state);
			createEffect(() => freezeEnabled() ? Boolean(readFreeze?.()) : undefined, frozen => {
				if (frozen !== undefined) setPickerFrozen(state, configuration, frozen);
			}, { name: debugName(configuration, 'Apply picker freeze') });
		} else {
			setupCounterElementReactivity(configuration, state, evaluationEnabled, removeCounterChildren);
		}
		return dispose;
	});
}

/** Registers the cloner's accepted limit and freeze expressions while evaluation is paused. */
function setupClonerReactivity(
	configuration: ClonerConfiguration, state: WicState,
	evaluationEnabled: () => boolean, freezeEnabled: () => boolean,
): void {
	const { element } = configuration;
	const readLimit = createExpressionReader(configuration, 'limit', state);
	const readFreeze = createExpressionReader(configuration, 'freeze', state);

	// The applied freeze value only needs a signal when it controls the evaluation of a limit.
	if (readFreeze && readLimit) {
		configuration.frozenSignal = createSignal(false, { name: debugName(configuration, 'frozen') });
	}
	if (readFreeze) {
		createEffect(() => freezeEnabled() ? Boolean(readFreeze()) : undefined, frozen => {
			if (frozen === undefined) return;
			const cloner = state.cloners.get(element);
			if (cloner) applyClonerFrozen(state, cloner, frozen);
		}, { name: debugName(configuration, 'Apply cloner freeze') });
	}

	// A paused, frozen, or invalid expression leaves the previous cap in effect.
	if (readLimit) {
		createEffect(() => evaluationEnabled() && !configuration.frozenSignal?.[0]() ? readLimit() : undefined, limit => {
			if (limit === undefined) return;
			const cloner = state.cloners.get(element);
			if (!cloner || cloner.frozen) return;
			if (validLimit(configuration, limit)) applyClonerLimit(state, cloner, limit);
		}, { name: debugName(configuration, 'Apply cloner limit') });
	}
}

/** Checks the cap without coercion and reports an invalid result at its saved attribute. */
function validLimit(configuration: ClonerConfiguration | IncrementConfiguration, limit: ExpressionValue): limit is number {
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
	const readLimit = createExpressionReader(configuration, 'limit', state);
	const readLock = createExpressionReader(configuration, 'lock', state);
	let isFrozen: (() => boolean) | undefined;

	// The expression prevents pending updates when freeze begins. The applied state holds them until thawing finishes.
	if (readFreeze) {
		const frozenSignal = createSignal(false, { name: debugName(configuration, 'frozen') });
		configuration.frozenSignal = frozenSignal;
		isFrozen = () => frozenSignal[0]() || (freezeEnabled() && Boolean(readFreeze()));
		createEffect(() => freezeEnabled() ? Boolean(readFreeze()) : undefined, frozen => {
			const increment = state.increments.get(element);
			if (increment && frozen !== undefined) applyIncrementFrozen(state, increment, frozen);
		}, { name: debugName(configuration, 'Apply increment freeze') });
	}
	if (readLimit) {
		createEffect(() => evaluationEnabled() && !isFrozen?.() ? readLimit() : undefined, limit => {
			const increment = state.increments.get(element);
			if (!increment || increment.frozen || limit === undefined) return;
			if (validLimit(configuration, limit)) applyIncrementLimit(state, increment, limit);
		}, { name: debugName(configuration, 'Apply increment limit') });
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
		createEffect(() => {
			if (!evaluationEnabled()) return;
			const count = state.increments.get(element)?.readCount();
			if (count === undefined) return;
			return count === 0 ? null : contributions.map(([, read]) => count * read());
		}, amounts => {
			if (amounts === undefined || state.increments.get(element)?.configuration !== configuration) return;
			for (const [index, [label]] of contributions.entries()) {
				updateCounterContribution(state, configuration, label, amounts?.[index]);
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

/** Registers counter text and colors using the shared expression context. */
function setupCounterElementReactivity(
	configuration: WicElementConfiguration, wic: WicState, evaluationEnabled: () => boolean,
	removeCounterChildren: (counter: Element) => void,
): void {
	const { element } = configuration;
	registerExpressionEffect(
		wic, wic.expressionReaders.counterText, getExpressionSource(configuration, 'expression'),
		evaluationEnabled, value => String(value ?? ''),
		value => {
			// Runtime insertions can add prepared elements after expansion cleared the authored children.
			if (element.firstElementChild) removeCounterChildren(element);
			element.textContent = value;
		},
		debugName(configuration, 'Update counter text'),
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
