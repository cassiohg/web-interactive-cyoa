import { createSignal, untrack, type Signal } from '@solidjs/signals';
import type { WicElementConfiguration } from './configuration-data';
import { applyLockedState, initializeLockedState, queueLimitCheck, settleReactivity, type LockState } from './reactivity';
import type { WicState } from './wic-state';

export type IncrementConfiguration = WicElementConfiguration & LockState & {
	readonly kind: 'increment';
	limit: number | null;
	frozenSignal?: Signal<boolean>;
};

export type DecrementConfiguration = WicElementConfiguration & LockState & {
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
			frozen: false, lockedByExpression: false,
		});
		initializeLockedState(configuration, false);
		applyLockedState(configuration, false);
		configuration.element.classList.remove('frozen');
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
		initializeLockedState(configuration, locked);
		applyLockedState(configuration, locked);
		configuration.element.classList.toggle('frozen', Boolean(increment && increment.frozen));
	}
}

/** An increment can be locked by its own expression or by a reached cap. */
function incrementLocked(increment: Increment, count: number): boolean {
	const { limit } = increment.configuration;
	return increment.lockedByExpression || (limit !== null && count >= limit);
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
	if (!incrementLocked(increment, count)) increment.setCount(count + 1);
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
	if (count > 0) increment.setCount(count - 1);
}

/** Applies an unfrozen increment's lock and the locks determined by its count. */
export function applyIncrementLocks(increment: Increment, count: number, lockedByExpression: boolean): void {
	if (increment.frozen) return;
	increment.lockedByExpression = lockedByExpression;
	applyLockedState(increment.configuration, incrementLocked(increment, count));
	for (const decrement of increment.decrements) applyLockedState(decrement, count === 0);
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
	increment.configuration.limit = limit;
	const count = untrack(increment.readCount);
	applyLockedState(increment.configuration, incrementLocked(increment, count));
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
	increment.setCount(allowed);
	return true;
}

/** Publishes freeze on the increment and its decrements, and resumes cap checks after thawing. */
export function applyIncrementFrozen(state: WicState, increment: Increment, frozen: boolean): void {
	increment.frozen = frozen;
	increment.configuration.frozenSignal?.[1](frozen);
	increment.configuration.element.classList.toggle('frozen', frozen);
	for (const decrement of increment.decrements) decrement.element.classList.toggle('frozen', frozen);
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
	applyLockedState(decrement, false);
	decrement.element.classList.remove('frozen');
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
		increment.configuration.limit = null;
		increment.setCount(0);
		applyIncrementFrozen(state, increment, false);
		applyIncrementLocks(increment, 0, false);
	}
}
