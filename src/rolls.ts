import { createEffect } from '@solidjs/signals';
import type { CapturedAttributes, WicElementConfiguration } from './configuration-data';
import { MAX_COUNTER_CONTRIBUTION } from './constants';
import { debugName, diagnostics } from './diagnostics';
import type { ExpressionValue } from './expression-evaluation';
import { createExpressionReader, getExpressionSource } from './expression-readers';
import { readListLabel } from './label-validation';
import {
	applyProvidedState, initializeProvidedStates, settleReactivity, validLimit, type ProvidedStates,
} from './reactivity';
import { rejectSavedAttribute } from './wic-elements-with-targets';
import { updateCounterContribution, type WicState } from './wic-state';

interface RollSettings {
	readonly counter: string;
	readonly min: number;
	readonly max: number;
	readonly float: boolean;
}

export type RollConfiguration = WicElementConfiguration & ProvidedStates & {
	readonly kind: 'roll';
	readonly settings: RollSettings | null;
};

export type RerollConfiguration = WicElementConfiguration & ProvidedStates & {
	readonly kind: 'reroll';
	roll: Element | null;
	lockedByExpression: boolean;
	result?: number;
	resultError: boolean;
};

/** The roll retains this record even when WIC removes the paired reroll control. */
interface Reroll {
	readonly configuration: RerollConfiguration;
	count: number;
}

/** A prepared roll's saved history, applied limits and considered results and skips. */
export interface Roll {
	readonly configuration: RollConfiguration;
	readonly results: number[];
	readonly skips: (Reroll | undefined)[];
	readonly rerolls: Map<RerollConfiguration, Reroll>;
	readonly consideredResultPositions: number[];
	consideredSkips: number;
	rollClicks: number;
	rerollClicks: number;
	limit: number | null;
	rerollLimit: number | null;
	frozen: boolean;
	lockedByExpression: boolean;
}

const CANDIDATE_COUNT = 2 ** 53;

/** Reads a captured bound, retaining the authored value for diagnostics. */
function readRollBound(element: Element, attributes: CapturedAttributes, name: 'min' | 'max'): number | undefined {
	const attribute = attributes.get(name);
	if (!attribute) return;
	const value = Number(attribute.resolvedValue);
	const maximum = MAX_COUNTER_CONTRIBUTION;
	if (Number.isFinite(value) && Math.abs(value) <= maximum) return value;
	attribute.rejected = true;
	diagnostics.error({
		source: element, attributeName: name, attributeValue: attribute.originalValue, offendingPart: attribute.originalValue,
		reason: `The wic-roll ${name} attribute must be a finite number between ${-maximum} and ${maximum}.`,
		details: { value, min: -maximum, max: maximum },
	});
}

/**
 * Validates a roll's saved counter label and bounds.
 * @param element The source element used for diagnostics.
 * @param attributes The captured values after dynamic substitution.
 * @returns The roll's settings, or a configuration with no usable settings when a required value failed.
 */
export function readRollSettings(
	element: Element, attributes: CapturedAttributes,
): Pick<RollConfiguration, 'kind' | 'settings'> {
	const counter = attributes.get('counter');
	const label = counter && readListLabel('contributions', counter.resolvedValue.trim());
	if (counter && label && 'reason' in label) rejectSavedAttribute(element, 'counter', counter, label.reason);
	const min = readRollBound(element, attributes, 'min');
	const max = readRollBound(element, attributes, 'max');
	if (min === undefined || max === undefined) return { kind: 'roll', settings: null };
	if (min >= max) {
		rejectSavedAttribute(element, 'max', attributes.get('max')!, 'The wic-roll max attribute must be greater than min.');
		return { kind: 'roll', settings: null };
	}
	return {
		kind: 'roll',
		settings: label && 'label' in label ? { counter: label.label, min, max, float: attributes.has('float') } : null,
	};
}

/**
 * Registers rolls and attaches rerolls after reference queries and before reactive evaluation begins.
 * @param state Shared roll registry.
 * @param rolls Newly prepared rolls with their saved settings and resolved expressions.
 * @param rerolls Newly prepared rerolls with their resolved pairings.
 */
export function initializeRollsAndRerolls(
	state: WicState, rolls: readonly RollConfiguration[], rerolls: readonly RerollConfiguration[],
): void {
	// Register all new rolls first so a reroll can precede its paired roll in the same preparation batch.
	for (const configuration of rolls) {
		state.rolls.set(configuration.element, {
			configuration, results: [], skips: [], rerolls: new Map(), consideredResultPositions: [], consideredSkips: 0,
			rollClicks: 0, rerollClicks: 0, limit: null, rerollLimit: null, frozen: false, lockedByExpression: false,
		});
		initializeProvidedStates(configuration, { locked: false, frozen: false });
		applyProvidedState(configuration, 'locked', false);
		applyProvidedState(configuration, 'frozen', false);
		configuration.element.classList.toggle('error', configuration.settings === null);
	}

	// A new reroll can pair with an earlier roll and takes its current freeze and considered counts into account.
	for (const configuration of rerolls) {
		const roll = configuration.roll && state.rolls.get(configuration.roll);
		if (roll) roll.rerolls.set(configuration, { configuration, count: 0 });
		else configuration.roll = null;

		const locked = Boolean(roll && rerollLocked(roll, configuration));
		const frozen = roll?.frozen ?? false;
		initializeProvidedStates(configuration, { locked, frozen });
		applyProvidedState(configuration, 'locked', locked);
		applyProvidedState(configuration, 'frozen', frozen);
		configuration.resultError = !!configuration.attributes.get('result')?.rejected;
		applyRerollError(configuration);
	}
}

/** Combines 21 high bits and 32 low bits without coercing the result to a 32-bit integer. */
function readCandidate(crypto: Crypto, words: Uint32Array<ArrayBuffer>): number {
	crypto.getRandomValues(words);
	return (words[0]! & 0x1fffff) * 2 ** 32 + words[1]!;
}

/** Samples the interval, discarding the incomplete set of integer outcomes at the top of the candidate range. */
function drawResult(crypto: Crypto, { min, max, float }: RollSettings): number {
	const words = new Uint32Array(2);
	const span = max - min;
	if (float || !Number.isInteger(min) || !Number.isInteger(max)) {
		return min + (readCandidate(crypto, words) / CANDIDATE_COUNT) * span;
	}
	const outcomes = span + 1;
	const cutoff = CANDIDATE_COUNT - CANDIDATE_COUNT % outcomes;
	let candidate: number;
	do {
		candidate = readCandidate(crypto, words);
	} while (candidate >= cutoff);
	return min + candidate % outcomes;
}

/** Generates one result, preserves its position and logs the generation even if its number repeats. */
function generateResult(roll: Roll, settings: RollSettings): void {
	const { configuration, results, skips } = roll;
	const result = drawResult(configuration.element.ownerDocument.defaultView!.crypto, settings);
	results.push(result);
	skips.push(undefined);
	diagnostics.providedStateChange(configuration, 'generation', result);
}

/** The roll's expression and considered result count determine whether it can accept an ordinary click. */
function rollLocked(roll: Roll): boolean {
	return roll.lockedByExpression || (roll.limit !== null && roll.consideredResultPositions.length >= roll.limit);
}

/** Each paired reroll has its own lock expression and shares the roll's considered result and skip counts. */
function rerollLocked(roll: Roll, reroll: RerollConfiguration): boolean {
	return reroll.lockedByExpression || roll.consideredResultPositions.length === 0 ||
		(roll.rerollLimit !== null && roll.consideredSkips >= roll.rerollLimit);
}

/** Publishes locks only for the controls still owned by this unfrozen roll. */
function applyRollLocks(roll: Roll): void {
	if (roll.frozen) return;
	applyProvidedState(roll.configuration, 'locked', rollLocked(roll));
	for (const reroll of roll.rerolls.keys()) {
		if (reroll.roll === roll.configuration.element) applyProvidedState(reroll, 'locked', rerollLocked(roll, reroll));
	}
}

/** A valid result expression can clear its own error but cannot restore a missing pairing. */
function applyRerollError(configuration: RerollConfiguration): void {
	configuration.element.classList.toggle('error', configuration.roll === null || configuration.resultError);
}

/** Rebuilds the considered positions and counts in generation order using the current limits. */
function considerRollHistory(roll: Roll, limit: number, rerollLimit: number): void {
	const { results, skips, consideredResultPositions, rerolls } = roll;
	consideredResultPositions.length = 0;
	roll.consideredSkips = 0;
	for (const reroll of rerolls.values()) reroll.count = 0;

	// The scan may reach a previously recorded skip again when the result limit or the earlier skips change.
	for (let position = 0; position < results.length && consideredResultPositions.length < limit; position++) {
		const reroll = skips[position];
		if (reroll && roll.consideredSkips < rerollLimit) {
			roll.consideredSkips++;
			reroll.count++;
		} else {
			consideredResultPositions.push(position);
		}
	}
}

/** Fills the minimum history length, considers the results and skips, and stages their game-state changes together. */
function applyRollHistory(state: WicState, roll: Roll): void {
	const { configuration, results, rollClicks, rerollClicks } = roll;
	const { settings } = configuration;
	const limit = Math.max(0, roll.limit ?? Infinity);
	const rerollLimit = Math.max(0, roll.rerollLimit ?? Infinity);

	// A change to either limit can require generation independently of the result and skip counts in the scan.
	if (settings) {
		const requiredResults = Math.min(limit, rollClicks) + Math.min(rerollLimit, rerollClicks);
		while (results.length < requiredResults) generateResult(roll, settings);
	}

	considerRollHistory(roll, limit, rerollLimit);
	if (settings) {
		const end = roll.consideredResultPositions.at(-1);
		updateCounterContribution(state, configuration, settings.counter, end === undefined ? undefined : results[end]);
	}
	applyRollLocks(roll);
}

/**
 * Accepts one click if the live roll can act after reactivity settles.
 * @param state Shared state that owns the roll and its counter.
 * @param configuration The clicked roll's saved configuration.
 */
export function handleRollClick(state: WicState, configuration: RollConfiguration): void {
	settleReactivity(state);
	const roll = state.rolls.get(configuration.element);
	const { settings } = configuration;
	if (!roll || roll.configuration !== configuration || !settings || roll.frozen || rollLocked(roll)) return;

	// An accepted ordinary click always generates a result. Hold other WIC clicks through publication of the update.
	const { clicksEnabled } = state;
	state.clicksEnabled = false;
	try {
		generateResult(roll, settings);
		roll.rollClicks++;
		applyRollHistory(state, roll);
	} finally {
		state.clicksEnabled = clicksEnabled;
	}
}

/**
 * Skips one considered result if the paired reroll can act after pending updates settle.
 * @param state Shared state that owns the roll and its contribution.
 * @param configuration The clicked reroll's saved configuration.
 */
export function handleRerollClick(state: WicState, configuration: RerollConfiguration): void {
	settleReactivity(state);
	if (state.preparedElements.get(configuration.element) !== configuration) return;
	const roll = configuration.roll && state.rolls.get(configuration.roll);
	if (!roll || !roll.configuration.settings || roll.frozen || configuration.resultError ||
		rerollLocked(roll, configuration)) return;
	const reroll = roll.rerolls.get(configuration)!;

	// Target only a currently considered result, using the first occurrence of an explicit value or the last result.
	const position = configuration.result === undefined ? roll.consideredResultPositions.at(-1) :
		roll.consideredResultPositions.find(position => roll.results[position] === configuration.result);
	if (position === undefined) return;

	// An unlocked reroll has considered fewer skips than its cap, so the target has no recorded skip to overwrite.
	const { clicksEnabled } = state;
	state.clicksEnabled = false;
	try {
		roll.skips[position] = reroll;
		roll.rerollClicks++;
		applyRollHistory(state, roll);
	} finally {
		state.clicksEnabled = clicksEnabled;
	}
}

/** Applies both limits from one reactive computation, retaining each limit independently if its expression is invalid. */
function applyRollLimits(
	state: WicState, roll: Roll, limitResult: ExpressionValue | undefined, rerollLimitResult: ExpressionValue | undefined,
): void {
	const { configuration } = roll;
	const limit = limitResult !== undefined && validLimit(configuration, limitResult) ? limitResult : roll.limit;
	const rerollLimit = rerollLimitResult !== undefined && validLimit(configuration, rerollLimitResult, 'reroll-limit')
		? rerollLimitResult : roll.rerollLimit;
	const limitChanged = roll.limit !== limit;
	const rerollLimitChanged = roll.rerollLimit !== rerollLimit;
	if (!limitChanged && !rerollLimitChanged) return;

	// Use the new pair for a single minimum length calculation, including when both limits change together.
	const { clicksEnabled } = state;
	state.clicksEnabled = false;
	try {
		roll.limit = limit;
		roll.rerollLimit = rerollLimit;
		if (limitChanged) diagnostics.providedStateChange(configuration, 'limit', limit);
		if (rerollLimitChanged) diagnostics.providedStateChange(configuration, 'reroll-limit', rerollLimit);
		applyRollHistory(state, roll);
	} finally {
		state.clicksEnabled = clicksEnabled;
	}
}

/** Applies freeze to the roll and all rerolls still paired with it. */
function applyRollFrozen(roll: Roll, frozen: boolean): void {
	roll.frozen = frozen;
	applyProvidedState(roll.configuration, 'frozen', frozen);
	for (const reroll of roll.rerolls.keys()) {
		if (reroll.roll === roll.configuration.element) applyProvidedState(reroll, 'frozen', frozen);
	}
}

/**
 * Registers a roll's reactive limits, lock and freeze while expression evaluation is paused.
 * @param configuration The prepared roll that supplies the expressions.
 * @param state Shared roll registry and expression readers.
 * @param evaluationEnabled The shared ordinary evaluation control.
 * @param freezeEnabled The shared freeze evaluation control.
 */
export function setupRollReactivity(
	configuration: RollConfiguration, state: WicState, evaluationEnabled: () => boolean, freezeEnabled: () => boolean,
): void {
	const { element } = configuration;
	const readLimit = createExpressionReader(configuration, 'limit', state);
	const readRerollLimit = createExpressionReader(configuration, 'reroll-limit', state);
	const readLock = createExpressionReader(configuration, 'lock', state);
	const readFreeze = createExpressionReader(configuration, 'freeze', state);
	const isFrozen = readFreeze
		? () => configuration.state?.frozen === true || (freezeEnabled() && Boolean(readFreeze())) : undefined;
	configuration.readFrozen = isFrozen;

	// The expression holds updates as freeze begins, and the applied state holds updates until thawing finishes.
	if (readFreeze) {
		createEffect(() => freezeEnabled() ? Boolean(readFreeze()) : undefined, frozen => {
			const roll = state.rolls.get(element);
			if (roll && frozen !== undefined) applyRollFrozen(roll, frozen);
		}, { name: debugName(configuration, 'Apply roll freeze') });
	}
	if (readLimit || readRerollLimit) {
		createEffect(() => {
			if (evaluationEnabled() && !isFrozen?.()) return { limit: readLimit?.(), rerollLimit: readRerollLimit?.() };
		}, limits => {
			const roll = state.rolls.get(element);
			if (roll && !roll.frozen && limits) applyRollLimits(state, roll, limits.limit, limits.rerollLimit);
		}, { name: debugName(configuration, 'Apply roll limits') });
	}
	if (readLock) {
		createEffect(() => evaluationEnabled() && !isFrozen?.() ? Boolean(readLock()) : undefined, locked => {
			const roll = state.rolls.get(element);
			if (!roll || roll.frozen || locked === undefined) return;
			roll.lockedByExpression = locked;
			applyProvidedState(configuration, 'locked', rollLocked(roll));
		}, { name: debugName(configuration, 'Apply roll lock') });
	}
}

/**
 * Registers a reroll's lock and live result validation while expression evaluation is paused.
 * @param configuration The prepared reroll that supplies the expressions.
 * @param state Shared roll registry and expression readers.
 * @param evaluationEnabled The shared ordinary evaluation control.
 */
export function setupRerollReactivity(
	configuration: RerollConfiguration, state: WicState, evaluationEnabled: () => boolean,
): void {
	const readLock = createExpressionReader(configuration, 'lock', state);
	const readResult = createExpressionReader(configuration, 'result', state);
	if (readLock) {
		createEffect(() => {
			if (!evaluationEnabled() || configuration.state?.frozen) return;
			const roll = configuration.roll && state.rolls.get(configuration.roll);
			if (!roll?.configuration.readFrozen?.()) return Boolean(readLock());
		}, locked => {
			const roll = configuration.roll && state.rolls.get(configuration.roll);
			if (!roll || roll.frozen || locked === undefined) return;
			configuration.lockedByExpression = locked;
			applyProvidedState(configuration, 'locked', rerollLocked(roll, configuration));
		}, { name: debugName(configuration, 'Apply reroll lock') });
	}

	// Result validation stays live even during freeze. Only a click uses the saved value to choose a target position.
	if (readResult) {
		const { diagnostic } = getExpressionSource(configuration, 'result')!;
		createEffect(() => {
			if (!evaluationEnabled()) return;
			const result = readResult();
			if (typeof result === 'number' && Number.isInteger(result)) return result;
			if (result !== undefined) {
				diagnostics.error({ ...diagnostic, reason: 'The wic-reroll result expression must return an integer.',
					details: { value: result } });
			}
			return null;
		}, result => {
			if (result === undefined) return;
			configuration.result = result ?? undefined;
			configuration.resultError = result === null;
			applyRerollError(configuration);
		}, { name: debugName(configuration, 'Validate reroll result') });
	}
}

/** Clears all saved results, skips and counts when their owning roll is reset or removed. */
function clearRollHistory(roll: Roll): void {
	roll.results.length = 0;
	roll.skips.length = 0;
	roll.consideredResultPositions.length = 0;
	roll.consideredSkips = 0;
	roll.rollClicks = 0;
	roll.rerollClicks = 0;
	for (const reroll of roll.rerolls.values()) reroll.count = 0;
}

/**
 * Unregisters a removed roll, unpairs its surviving rerolls and withdraws its contribution.
 * @param state Shared roll and counter records.
 * @param configuration The roll being removed.
 * @param removedElements All elements being removed in the same cleanup operation.
 */
export function removeRoll(state: WicState, configuration: RollConfiguration, removedElements: ReadonlySet<Element>): void {
	const roll = state.rolls.get(configuration.element);
	if (!roll) return;
	state.rolls.delete(configuration.element);
	if (configuration.settings) updateCounterContribution(state, configuration, configuration.settings.counter);

	// Rerolls outside the removed subtrees lose their pairing permanently, even if WIC later creates another roll.
	for (const reroll of roll.rerolls.keys()) {
		if (reroll.roll !== configuration.element) continue;
		reroll.roll = null;
		if (removedElements.has(reroll.element)) continue;
		applyProvidedState(reroll, 'locked', false);
		applyProvidedState(reroll, 'frozen', false);
		const { originalValue, resolvedValue } = reroll.attributes.get('for')!;
		diagnostics.error({ source: reroll.element, attributeName: 'for', attributeValue: originalValue,
			offendingPart: resolvedValue, reason: 'The paired wic-roll was removed.' });
		applyRerollError(reroll);
	}
	clearRollHistory(roll);
	roll.rerolls.clear();
}

/**
 * Detaches a removed reroll control while its paired roll owns the recorded skips and counts.
 * @param configuration The reroll being removed.
 */
export function removeReroll(configuration: RerollConfiguration): void {
	configuration.roll = null;
}

/**
 * Restores the included rolls and rerolls while reset has paused reactivity.
 * @param state The WIC lifetime being reset.
 * @param elements The matched subtrees, or undefined for a global reset.
 */
export function resetRolls(state: WicState, elements?: ReadonlySet<Element>): void {
	for (const [element, roll] of state.rolls) {
		// Resetting only a reroll keeps the applied history and counts owned by its roll.
		if (elements && !elements.has(element)) {
			if (!roll.frozen) {
				for (const reroll of roll.rerolls.keys()) {
					if (reroll.roll !== element || !elements.has(reroll.element)) continue;
					reroll.lockedByExpression = false;
					applyProvidedState(reroll, 'locked', rerollLocked(roll, reroll));
				}
			}
			continue;
		}

		// Resetting the roll releases removed reroll records, retains live pairings and starts both limits uncapped.
		clearRollHistory(roll);
		for (const reroll of roll.rerolls.keys()) {
			if (reroll.roll === element) reroll.lockedByExpression = false;
			else roll.rerolls.delete(reroll);
		}
		if (roll.limit !== null) diagnostics.providedStateChange(roll.configuration, 'limit', null);
		if (roll.rerollLimit !== null) diagnostics.providedStateChange(roll.configuration, 'reroll-limit', null);
		roll.limit = null;
		roll.rerollLimit = null;
		roll.lockedByExpression = false;
		applyRollFrozen(roll, false);
		applyRollLocks(roll);
	}
}
