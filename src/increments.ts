import { createSignal, untrack } from '@solidjs/signals';
import type { WicElementConfiguration } from './configuration-data';
import { MAX_COUNTER_CONTRIBUTION } from './constants';
import { diagnostics } from './diagnostics';
import type { ExpressionValue } from './expression-evaluation';
import { getExpressionSource } from './expression-readers';
import {
	applyProvidedState, initializeProvidedStates, queueLimitCheck, settleReactivity, type ProvidedStates,
} from './reactivity';
import type { WicState } from './wic-state';

const MAX_INCREMENT_COUNT = Math.floor(MAX_COUNTER_CONTRIBUTION);

export type IncrementConfiguration = WicElementConfiguration & ProvidedStates & {
	readonly kind: 'increment';
};

export type DecrementConfiguration = WicElementConfiguration & ProvidedStates & {
	readonly kind: 'decrement';
	increment: Element | null;
	lockedByExpression: boolean;
};

/** The count, applied states, and elements that follow this increment. */
export interface Increment {
	readonly configuration: IncrementConfiguration;
	readonly readCount: () => number;
	readonly setCount: (count: number) => void;
	readonly decrements: Set<DecrementConfiguration>;
	readonly colors: Set<string>;
	min: number;
	max: number;
	frozen: boolean;
	locked: boolean;
	lockedByExpression: boolean;
}

/**
 * Initializes the increment counts and attaches decrements to their resolved increments.
 * @param state Shared registry of active increments.
 * @param increments The newly prepared increments.
 * @param decrements The newly prepared decrements and their saved references.
 */
export function initializeIncrementsAndDecrements(
	state: WicState, increments: readonly IncrementConfiguration[], decrements: readonly DecrementConfiguration[],
): void {
	// Register all increments first so a decrement can precede its target in the same batch.
	for (const configuration of increments) {
		const name = configuration.id === null ? '<wic-increment>' : `#${configuration.id}`;
		const [readCount, setCount] = createSignal(0, { name: `Accumulated clicks (${name})` });
		state.increments.set(configuration.element, {
			configuration, readCount, setCount, decrements: new Set(), colors: new Set(),
			min: 0, max: MAX_INCREMENT_COUNT, frozen: false, locked: false, lockedByExpression: false,
		});
		initializeProvidedStates(configuration, { locked: false, frozen: false });
		applyProvidedState(configuration, 'locked', false);
		applyProvidedState(configuration, 'frozen', false);
	}

	// New decrements also pick up the current applied states of increments from earlier batches.
	for (const configuration of decrements) {
		const increment = configuration.increment && state.increments.get(configuration.increment);
		if (increment) {
			increment.decrements.add(configuration);
			for (const color of increment.colors) configuration.element.classList.add(color);
		} else {
			configuration.increment = null;
		}
		const locked = Boolean(increment && decrementLocked(increment, configuration, untrack(increment.readCount)));
		const frozen = increment?.frozen ?? false;
		initializeProvidedStates(configuration, { locked, frozen });
		applyProvidedState(configuration, 'locked', locked);
		applyProvidedState(configuration, 'frozen', frozen);
		configuration.element.classList.toggle('error', !!configuration.attributes.get('for')?.rejected);
	}
}

/** The upper bound and the increment's own expression determine its lock. */
function incrementLocked(increment: Increment, count: number): boolean {
	return increment.lockedByExpression || count >= increment.max;
}

/** The lower bound and the decrement's own expression determine its lock. */
function decrementLocked(increment: Increment, decrement: DecrementConfiguration, count: number): boolean {
	return decrement.lockedByExpression || count <= increment.min;
}

/** Publishes a real count change from a click, an adjustment to a bound, or reset. */
function applyIncrementCount(increment: Increment, count: number): void {
	if (untrack(increment.readCount) === count) return;
	increment.setCount(count);
	diagnostics.providedStateChange(increment.configuration, 'count', count);
}

/** Logs and publishes the lock determined by the current count and settings. */
function applyIncrementLock(increment: Increment, count: number): void {
	const locked = incrementLocked(increment, count);
	if (increment.locked !== locked) {
		increment.locked = locked;
		diagnostics.providedStateChange(increment.configuration, 'locked', locked);
	}
	applyProvidedState(increment.configuration, 'locked', locked);
}

/** Stores both bounds together before logging any changes. */
function setIncrementBounds(increment: Increment, min: number, max: number): boolean {
	const minChanged = increment.min !== min;
	const maxChanged = increment.max !== max;
	if (!minChanged && !maxChanged) return false;
	increment.min = min;
	increment.max = max;
	if (minChanged) diagnostics.providedStateChange(increment.configuration, 'min', min);
	if (maxChanged) diagnostics.providedStateChange(increment.configuration, 'max', max);
	return true;
}

/**
 * Increases a live increment's count after the current bounds, lock, and freeze settle.
 * @param state Shared registry and reactivity for this document.
 * @param configuration The clicked increment.
 */
export function handleIncrementClick(state: WicState, configuration: IncrementConfiguration): void {
	settleReactivity(state);
	const increment = state.increments.get(configuration.element);
	if (!increment || increment.configuration !== configuration || increment.frozen) return;
	const count = untrack(increment.readCount);
	if (!incrementLocked(increment, count)) applyIncrementCount(increment, count + 1);
}

/**
 * Decreases the saved increment's count after pending updates settle.
 * @param state Shared registry and reactivity for this document.
 * @param configuration The clicked decrement and its saved pairing.
 */
export function handleDecrementClick(state: WicState, configuration: DecrementConfiguration): void {
	settleReactivity(state);
	if (state.preparedElements.get(configuration.element) !== configuration) return;
	const increment = configuration.increment && state.increments.get(configuration.increment);
	if (!increment || increment.frozen) return;
	const count = untrack(increment.readCount);
	if (!decrementLocked(increment, configuration, count)) applyIncrementCount(increment, count - 1);
}

/**
 * Applies a paired decrement's expression result and refreshes its lock against the current count.
 * @param state Shared registry of active increments.
 * @param decrement The paired decrement that owns the expression.
 * @param locked Whether the current expression result is truthy.
 */
export function applyDecrementLock(state: WicState, decrement: DecrementConfiguration, locked: boolean): void {
	const increment = decrement.increment && state.increments.get(decrement.increment);
	if (!increment || increment.frozen) return;
	decrement.lockedByExpression = locked;
	applyProvidedState(decrement, 'locked', decrementLocked(increment, decrement, untrack(increment.readCount)));
}

/**
 * Applies the locks of an unfrozen increment and its paired decrements.
 * @param increment The active increment and its paired decrements.
 * @param count The count used to check both bounds.
 * @param lockedByExpression Whether the increment's own lock expression is truthy.
 */
export function applyIncrementLocks(increment: Increment, count: number, lockedByExpression: boolean): void {
	if (increment.frozen) return;
	increment.lockedByExpression = lockedByExpression;
	applyIncrementLock(increment, count);
	for (const decrement of increment.decrements) {
		applyProvidedState(decrement, 'locked', decrementLocked(increment, decrement, count));
	}
}

/** Queues an adjustment when the unfrozen count lies outside the applied bounds. */
function checkIncrementBounds(state: WicState, increment: Increment, count = untrack(increment.readCount)): void {
	if (!increment.frozen && (count < increment.min || count > increment.max)) {
		queueLimitCheck(state, increment.configuration);
	}
}

/** Validates an evaluated bound and supplies the applied value when evaluation or validation fails. */
function resolveIncrementBound(increment: Increment, name: 'min' | 'max', value: ExpressionValue | undefined): number {
	if (value === undefined) return increment[name];
	if (typeof value === 'number' && Number.isInteger(value) && Math.abs(value) <= MAX_INCREMENT_COUNT) return value;
	const { diagnostic } = getExpressionSource(increment.configuration, name)!;
	diagnostics.error({
		...diagnostic,
		reason: `The wic-increment ${name} expression must return an integer within ±${MAX_INCREMENT_COUNT}.`,
		details: { value },
	});
	return increment[name];
}

/**
 * Applies both bounds from the same reactive update and queues any required count adjustment.
 * @param state Shared registry and limit checks.
 * @param increment The unfrozen increment whose expressions were read.
 * @param minResult The lower bound result, or undefined if absent or invalid.
 * @param maxResult The upper bound result, or undefined if absent or invalid.
 */
export function applyIncrementBounds(
	state: WicState, increment: Increment, minResult: ExpressionValue | undefined, maxResult: ExpressionValue | undefined,
): void {
	const min = resolveIncrementBound(increment, 'min', minResult);
	const max = resolveIncrementBound(increment, 'max', maxResult);
	if (min > max) {
		// WIC retains the entire applied pair until both values form a valid range.
		const { diagnostic } = getExpressionSource(increment.configuration, 'max')!;
		diagnostics.error({ ...diagnostic, reason: 'The wic-increment max must be at least min.', details: { min, max } });
		return;
	}
	if (!setIncrementBounds(increment, min, max)) return;
	const count = untrack(increment.readCount);
	// Queue the count adjustment before lock classes can invoke authored callbacks.
	checkIncrementBounds(state, increment, count);
	applyIncrementLocks(increment, count, increment.lockedByExpression);
}

/**
 * Brings the count within the applied bounds in one update.
 * @param state Shared registry of active increments.
 * @param configuration An increment queued for limit enforcement.
 * @returns Whether this batch changed the count and produced reactive updates to settle.
 */
export function enforceIncrementLimit(state: WicState, configuration: IncrementConfiguration): boolean {
	const increment = state.increments.get(configuration.element);
	if (!increment || increment.configuration !== configuration || increment.frozen) return false;
	const count = untrack(increment.readCount);
	const bounded = Math.min(increment.max, Math.max(increment.min, count));
	if (bounded === count) return false;
	applyIncrementCount(increment, bounded);
	return true;
}

/** Publishes freeze on the increment and its decrements, and resumes bound checks after thawing. */
export function applyIncrementFrozen(state: WicState, increment: Increment, frozen: boolean): void {
	if (increment.frozen !== frozen) {
		increment.frozen = frozen;
		diagnostics.providedStateChange(increment.configuration, 'frozen', frozen);
	}
	applyProvidedState(increment.configuration, 'frozen', frozen);
	for (const decrement of increment.decrements) applyProvidedState(decrement, 'frozen', frozen);
	if (!frozen) checkIncrementBounds(state, increment);
}

/** Publishes an evaluated color on the increment and every paired decrement. */
export function applyIncrementColor(increment: Increment, color: string, active: boolean): void {
	if (increment.frozen) return;
	if (active) increment.colors.add(color);
	else increment.colors.delete(color);
	increment.configuration.element.classList.toggle(color, active);
	for (const decrement of increment.decrements) decrement.element.classList.toggle(color, active);
}

/** Removes the decrement's saved pairing and the classes WIC applied through it. */
function clearDecrementPairing(increment: Increment, decrement: DecrementConfiguration): void {
	decrement.increment = null;
	applyProvidedState(decrement, 'locked', false);
	applyProvidedState(decrement, 'frozen', false);
	for (const color of increment.colors) decrement.element.classList.remove(color);
}

/** Unregisters a removed increment and clears each pairing it owns. */
export function removeIncrement(state: WicState, configuration: IncrementConfiguration): void {
	const increment = state.increments.get(configuration.element);
	if (!increment) return;
	for (const decrement of increment.decrements) clearDecrementPairing(increment, decrement);
	increment.decrements.clear();
	state.pendingLimitChecks.delete(configuration);
	state.increments.delete(configuration.element);
}

/** Detaches a removed decrement from its increment without changing the count. */
export function removeDecrement(state: WicState, configuration: DecrementConfiguration): void {
	const increment = configuration.increment && state.increments.get(configuration.increment);
	if (!increment) return;
	increment.decrements.delete(configuration);
	clearDecrementPairing(increment, configuration);
}

/**
 * Restores counts and paired control states while reset has paused reactive evaluation.
 * @param state The WIC lifetime after clone cleanup.
 * @param elements The matched subtrees, or undefined for a global reset.
 */
export function resetIncrements(state: WicState, elements?: ReadonlySet<Element>): void {
	for (const [element, increment] of state.increments) {
		// A matched decrement keeps its pairing even when the increment keeps its count and bounds.
		const resetIncrement = !elements || elements.has(element);
		for (const decrement of increment.decrements) {
			if (elements && !elements.has(decrement.element)) continue;
			if (resetIncrement) decrement.lockedByExpression = false;
			else applyDecrementLock(state, decrement, false);
		}
		if (!resetIncrement) continue;
		setIncrementBounds(increment, 0, MAX_INCREMENT_COUNT);
		applyIncrementCount(increment, 0);
		applyIncrementFrozen(state, increment, false);
		applyIncrementLocks(increment, 0, false);
	}
}
