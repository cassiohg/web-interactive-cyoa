import type { CapturedAttributes, WicElementConfiguration } from './configuration-data';
import { MAX_COUNTER_CONTRIBUTION } from './constants';
import { diagnostics } from './diagnostics';
import { readListLabel } from './label-validation';
import { applyProvidedState, initializeProvidedStates, settleReactivity, type ProvidedStates } from './reactivity';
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

/** The applied limit and saved results of a prepared roll. */
export interface Roll {
	readonly configuration: RollConfiguration;
	readonly results?: number[];
	latest?: number;
	limit: number | null;
	frozen: boolean;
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
	if (min > max) {
		rejectSavedAttribute(element, 'max', attributes.get('max')!, 'The wic-roll max attribute must be at least min.');
		return { kind: 'roll', settings: null };
	}
	return {
		kind: 'roll',
		settings: label && 'label' in label ? { counter: label.label, min, max, float: attributes.has('float') } : null,
	};
}

/**
 * Registers a roll after reference queries and before reactive evaluation begins.
 * @param state Shared roll registry.
 * @param configuration The roll with its saved settings and resolved expressions.
 */
export function initializeRoll(state: WicState, configuration: RollConfiguration): void {
	const results = configuration.attributes.get('limit')?.resolved?.kind === 'expression' ? [] : undefined;
	state.rolls.set(configuration.element, { configuration, results, limit: null, frozen: false });
	initializeProvidedStates(configuration, { locked: false, frozen: false });
	applyProvidedState(configuration, 'locked', false);
	applyProvidedState(configuration, 'frozen', false);
	configuration.element.classList.toggle('error', configuration.settings === null);
}

/** Combines 21 high bits and 32 low bits without coercing the result to a 32-bit integer. */
function readCandidate(crypto: Crypto, words: Uint32Array<ArrayBuffer>): number {
	crypto.getRandomValues(words);
	return (words[0]! & 0x1fffff) * 2 ** 32 + words[1]!;
}

/** Samples the interval, discarding the incomplete set of integer outcomes at the top of the candidate range. */
function drawResult(crypto: Crypto, { min, max, float }: RollSettings): number {
	if (min === max) return min;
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

/** A cap counts all saved results, including results above the current cap. */
function rollLocked({ limit, results }: Roll): boolean {
	return limit !== null && limit <= (results?.length ?? 0);
}

/** Applies the result for the current limit together with the lock determined by saved history. */
function applyRollResult(state: WicState, roll: Roll): void {
	const { configuration, limit, results } = roll;
	if (configuration.settings) {
		let result = roll.latest;
		if (results) {
			const count = Math.min(results.length, limit ?? Infinity);
			result = count > 0 ? results[count - 1] : undefined;
		}
		updateCounterContribution(state, configuration, configuration.settings.counter, result);
	}
	applyProvidedState(configuration, 'locked', rollLocked(roll));
}

/**
 * Accepts one click if the live roll can act after reactivity settles.
 * @param state Shared state that owns the roll and its counter.
 * @param configuration The clicked roll's saved configuration.
 */
export function handleRollClick(state: WicState, configuration: RollConfiguration): void {
	settleReactivity(state);
	const roll = state.rolls.get(configuration.element);
	const { element, settings } = configuration;
	if (!roll || roll.configuration !== configuration || !settings || roll.frozen || rollLocked(roll)) return;

	const result = drawResult(element.ownerDocument.defaultView!.crypto, settings);
	if (roll.results) roll.results.push(result);
	else roll.latest = result;
	applyRollResult(state, roll);
}

/**
 * Applies a settled limit to an unfrozen roll and updates its contribution.
 * @param state Shared state that owns the roll's counter.
 * @param roll The roll receiving the new limit.
 * @param limit The validated integer result.
 */
export function applyRollLimit(state: WicState, roll: Roll, limit: number): void {
	if (roll.limit === limit) return;
	roll.limit = limit;
	diagnostics.providedStateChange(roll.configuration, 'limit', limit);
	applyRollResult(state, roll);
}

/**
 * Applies the roll's freeze result so limit evaluation can hold or resume.
 * @param roll The roll receiving the result.
 * @param frozen The current result of its freeze expression.
 */
export function applyRollFrozen(roll: Roll, frozen: boolean): void {
	roll.frozen = frozen;
	applyProvidedState(roll.configuration, 'frozen', frozen);
}

/**
 * Unregisters a removed roll and withdraws its contribution.
 * @param state Shared roll and counter records.
 * @param configuration The roll being removed.
 */
export function removeRoll(state: WicState, configuration: RollConfiguration): void {
	state.rolls.delete(configuration.element);
	if (configuration.settings) updateCounterContribution(state, configuration, configuration.settings.counter);
}

/**
 * Restores the included rolls while reset has paused reactivity.
 * @param state The WIC lifetime being reset.
 * @param elements The matched subtrees, or undefined for a global reset.
 */
export function resetRolls(state: WicState, elements?: ReadonlySet<Element>): void {
	for (const [element, roll] of state.rolls) {
		if (elements && !elements.has(element)) continue;
		if (roll.results) roll.results.length = 0;
		roll.latest = undefined;
		if (roll.limit !== null) {
			roll.limit = null;
			diagnostics.providedStateChange(roll.configuration, 'limit', null);
		}
		applyRollFrozen(roll, false);
		applyProvidedState(roll.configuration, 'locked', false);
	}
}
