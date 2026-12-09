import { createSignal, untrack } from '@solidjs/signals';
import type { WicElementConfiguration } from './configuration-data';
import { diagnostics } from './diagnostics';
import { applyProvidedState, initializeProvidedStates, queueLimitCheck, settleReactivity, type ProvidedStates } from './reactivity';
import type { WicState } from './wic-state';

export type IncrementConfiguration = WicElementConfiguration & ProvidedStates & {
	readonly kind: 'increment';
	limit: number | null;
};

export type DecrementConfiguration = WicElementConfiguration & ProvidedStates & {
	readonly kind: 'decrement';
	increment: Element | null;
};

/** The count, applied states, and elements that follow this increment. */
export interface Increment {
	readonly configuration: IncrementConfiguration;
	readonly readCount: () => number;
	readonly setCount: (count: number) => void;
	readonly decrements: Set<DecrementConfiguration>;
	readonly colors: Set<string>;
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
			frozen: false, locked: false, lockedByExpression: false,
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
		const locked = Boolean(increment && untrack(increment.readCount) === 0);
		const frozen = increment?.frozen ?? false;
		initializeProvidedStates(configuration, { locked, frozen });
		applyProvidedState(configuration, 'locked', locked);
		applyProvidedState(configuration, 'frozen', frozen);
		configuration.element.classList.toggle('error', !!configuration.attributes.get('for')?.rejected);
	}
}

/** An increment can be locked by its own expression or by a reached cap. */
function incrementLocked(increment: Increment, count: number): boolean {
	const { limit } = increment.configuration;
	return increment.lockedByExpression || (limit !== null && count >= limit);
}

/** Publishes a real count change from a click, limit reduction, or reset. */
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

/** Stores and logs the applied limit, including the uncapped default on reset. */
function setIncrementLimit(configuration: IncrementConfiguration, limit: number | null): void {
	if (configuration.limit === limit) return;
	configuration.limit = limit;
	diagnostics.providedStateChange(configuration, 'limit', limit);
}

/**
 * Increases a live increment's count after the current cap, lock, and freeze settle.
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
	if (count > 0) applyIncrementCount(increment, count - 1);
}

/** Applies an unfrozen increment's lock and the locks determined by its count. */
export function applyIncrementLocks(increment: Increment, count: number, lockedByExpression: boolean): void {
	if (increment.frozen) return;
	increment.lockedByExpression = lockedByExpression;
	applyIncrementLock(increment, count);
	for (const decrement of increment.decrements) applyProvidedState(decrement, 'locked', count === 0);
}

/** Queues a reduction only when the unfrozen count exceeds the applied cap. */
function checkIncrementLimit(state: WicState, increment: Increment, count?: number): void {
	const { limit } = increment.configuration;
	if (!increment.frozen && limit !== null && (count ?? untrack(increment.readCount)) > Math.max(0, limit)) {
		queueLimitCheck(state, increment.configuration);
	}
}

/** Saves a valid cap, refreshes the increment's lock, and queues any excess count. */
export function applyIncrementLimit(state: WicState, increment: Increment, limit: number): void {
	setIncrementLimit(increment.configuration, limit);
	const count = untrack(increment.readCount);
	applyIncrementLock(increment, count);
	checkIncrementLimit(state, increment, count);
}

/**
 * Applies one batch of excess accumulated clicks against the current cap.
 * @param state Shared registry of active increments.
 * @param configuration An increment queued for limit enforcement.
 * @returns Whether this batch changed the count and produced reactive updates to settle.
 */
export function enforceIncrementLimit(state: WicState, configuration: IncrementConfiguration): boolean {
	const increment = state.increments.get(configuration.element);
	const { limit } = configuration;
	if (!increment || increment.configuration !== configuration || increment.frozen || limit === null) return false;
	const allowed = Math.max(0, limit);
	if (untrack(increment.readCount) <= allowed) return false;
	applyIncrementCount(increment, allowed);
	return true;
}

/** Publishes freeze on the increment and its decrements, and resumes cap checks after thawing. */
export function applyIncrementFrozen(state: WicState, increment: Increment, frozen: boolean): void {
	if (increment.frozen !== frozen) {
		increment.frozen = frozen;
		diagnostics.providedStateChange(increment.configuration, 'frozen', frozen);
	}
	applyProvidedState(increment.configuration, 'frozen', frozen);
	for (const decrement of increment.decrements) applyProvidedState(decrement, 'frozen', frozen);
	if (!frozen) checkIncrementLimit(state, increment);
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

/** Restores surviving counts and their states while reset has paused reactive evaluation. */
export function resetIncrements(state: WicState): void {
	for (const increment of state.increments.values()) {
		setIncrementLimit(increment.configuration, null);
		applyIncrementCount(increment, 0);
		applyIncrementFrozen(state, increment, false);
		applyIncrementLocks(increment, 0, false);
	}
}
