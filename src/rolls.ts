import { createEffect } from '@solidjs/signals';
import type { CapturedAttributes, ResolvedListEntry, WicElementConfiguration } from './configuration-data';
import { MAX_COUNTER_CONTRIBUTION } from './constants';
import { debugName, diagnostics } from './diagnostics';
import type { ExpressionValue } from './expression-evaluation';
import { createExpressionReader, createExpressionValueReader, getExpressionSource } from './expression-readers';
import { readListLabel } from './label-validation';
import {
	applyProvidedState, initializeProvidedStates, settleReactivity, validLimit, type ProvidedStates,
} from './reactivity';
import {
	applyRollCounterContributions, disposeRollContributionList, resetRollContributionList, setupRollContributionList,
	type RollContributionList,
} from './roll-contributions';
import { createUniqueRollPool, type RollGenerationSettings, type UniqueRollPool } from './roll-generation';
import { clearRollHistory, recordRerollClick, recordRollClick, updateConsideredHistory } from './roll-history';
import { requestShowUpdate, synchronizeDisplayCopies } from './display-copies';
import { isRenderable } from './show-css-animations';
import { publishPairedShows } from './shows';
import { appendRollTallies, applyRollTallies, clearTallyTotals, withdrawRollTallies, type RollTally } from './tallies';
import { getOptionalAttribute, rejectSavedAttribute } from './wic-elements-with-targets';
import { updateCounterContribution, type RollCounterContribution, type WicState } from './wic-state';

interface RollSettings extends RollGenerationSettings {
	readonly counter: string | undefined;
	readonly unique: boolean;
}

export type RollConfiguration = WicElementConfiguration & ProvidedStates & {
	readonly kind: 'roll';
	settings: RollSettings | null;
};

export type RerollConfiguration = WicElementConfiguration & ProvidedStates & {
	readonly kind: 'reroll';
	roll: Element | null;
	lockedByExpression: boolean;
	initializingLock?: boolean;
	result?: number;
	resultError: boolean;
};

/** Recorded skips retain their wic-reroll's count and list even when WIC removes the control. */
interface Reroll {
	readonly configuration: RerollConfiguration;
	contributions?: RollContributionList;
	count: number;
}

/** A prepared wic-roll's saved history, applied limits and considered results and skips. */
export interface Roll {
	readonly configuration: RollConfiguration;
	readonly results: number[];
	readonly skips: (Reroll | undefined)[];
	readonly rerolls: Map<RerollConfiguration, Reroll>;
	readonly consideredResultPositions: number[];
	readonly resultContribution: RollCounterContribution;
	readonly tallies: readonly RollTally[];
	readonly pool?: UniqueRollPool;
	readonly linkLabels?: ReadonlySet<string>;
	contributions?: RollContributionList;
	consideredSkips: number;
	rollClicks: number;
	rerollClicks: number;
	limit: number | null;
	rerollLimit: number | null;
	frozen: boolean;
	lockedByExpression: boolean;
}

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
 * Validates any nonempty counter label and both bounds, determining the wic-roll's effective generation mode.
 * @param element The source element used for diagnostics.
 * @param attributes The captured values after dynamic substitution.
 * @returns The captured wic-roll settings, or null settings when a required bound failed validation.
 */
export function readRollSettings(
	element: Element, attributes: CapturedAttributes,
): Pick<RollConfiguration, 'kind' | 'settings'> {
	const counter = getOptionalAttribute(attributes, 'counter');
	const label = counter && readListLabel('contributions', counter.resolvedValue.trim());
	if (counter && label && 'reason' in label) rejectSavedAttribute(element, 'counter', counter, label.reason);
	const min = readRollBound(element, attributes, 'min');
	const max = readRollBound(element, attributes, 'max');

	// A floating-point wic-roll keeps the saved string for other receivers but never prepares or publishes a local tally list.
	const float = attributes.has('float') || (min !== undefined && !Number.isInteger(min)) ||
		(max !== undefined && !Number.isInteger(max));
	const tallies = attributes.get('tallies');
	if (float && tallies) tallies.rejected = true;

	if (min === undefined || max === undefined) return { kind: 'roll', settings: null };
	if (min >= max) {
		rejectSavedAttribute(element, 'max', attributes.get('max')!, 'The wic-roll max attribute must be greater than min.');
		return { kind: 'roll', settings: null };
	}
	return {
		kind: 'roll', settings: {
			counter: label && 'label' in label ? label.label : undefined, min, max, float,
			unique: attributes.has('unique'), different: attributes.has('different'),
		},
	};
}

/** Returns the accepted tally entries that an integer wic-roll will use. */
function getRollTallyEntries(configuration: RollConfiguration): readonly ResolvedListEntry[] | undefined {
	if (!configuration.settings || configuration.settings.float) return;
	const attribute = configuration.attributes.get('tallies')?.resolved;
	if (attribute?.kind === 'tallies') return attribute.items;
}

/**
 * Registers wic-roll elements and attaches wic-reroll elements between reference queries and reactive evaluation.
 * @param state Shared wic-roll registry.
 * @param rolls Newly prepared wic-roll elements with their saved settings and resolved expressions.
 * @param rerolls Newly prepared wic-reroll elements with their resolved pairings.
 */
export function initializeRollsAndRerolls(
	state: WicState, rolls: readonly RollConfiguration[], rerolls: readonly RerollConfiguration[],
): void {
	// Register all new wic-roll elements first so a wic-reroll can precede its paired wic-roll in the same batch.
	for (const configuration of rolls) {
		const { settings } = configuration;
		const links = configuration.attributes.get('link')?.resolved;
		const roll: Roll = {
			configuration, results: [], skips: [], rerolls: new Map(), consideredResultPositions: [], consideredSkips: 0,
			resultContribution: { configuration, owner: configuration.element, attributeName: 'counter' },
			tallies: getRollTallyEntries(configuration)?.map(({ label }) => ({ label, size: null, counts: new Map() })) ?? [],
			pool: settings?.unique && !settings.float ? createUniqueRollPool() : undefined,
			linkLabels: links?.kind === 'link' && links.items.length ? new Set(links.items.map(item => item.label)) : undefined,
			rollClicks: 0, rerollClicks: 0, limit: null, rerollLimit: null, frozen: false, lockedByExpression: false,
		};
		state.rolls.set(configuration.element, roll);
		roll.contributions = setupRollContributionList(state, configuration, configuration.element);
		initializeProvidedStates(configuration, { locked: false, frozen: false });
		applyProvidedState(configuration, 'locked', false);
		applyProvidedState(configuration, 'frozen', false);
		configuration.element.classList.toggle('error', configuration.settings === null);
	}

	// A new wic-reroll can pair with an earlier wic-roll and takes its current freeze and considered counts into account.
	for (const configuration of rerolls) {
		const roll = configuration.roll && state.rolls.get(configuration.roll);
		if (roll) {
			const reroll: Reroll = { configuration, count: 0 };
			roll.rerolls.set(configuration, reroll);
			reroll.contributions = setupRollContributionList(state, configuration, roll.configuration.element);
		} else configuration.roll = null;

		const locked = Boolean(roll && initializeRerollLock(roll, configuration));
		const frozen = roll?.frozen ?? false;
		initializeProvidedStates(configuration, { locked, frozen });
		applyProvidedState(configuration, 'locked', locked);
		applyProvidedState(configuration, 'frozen', frozen);
		configuration.resultError = !!configuration.attributes.get('result')?.rejected;
		applyRerollError(configuration);
	}
}

/** The wic-roll's expression and considered result count determine whether it can accept an ordinary click. */
function rollLocked(roll: Roll): boolean {
	return roll.lockedByExpression || (roll.limit !== null && roll.consideredResultPositions.length >= roll.limit);
}

/** Each paired wic-reroll has its own lock expression and shares the wic-roll's considered result and skip counts. */
function rerollLocked(roll: Roll, reroll: RerollConfiguration): boolean {
	return reroll.lockedByExpression || roll.consideredResultPositions.length === 0 ||
		(roll.rerollLimit !== null && roll.consideredSkips >= roll.rerollLimit);
}

/** Starts the lock from the paired wic-roll's counts before the wic-reroll's own expression settles. */
function initializeRerollLock(roll: Roll, reroll: RerollConfiguration): boolean {
	reroll.lockedByExpression = false;
	// Only a new or reset wic-reroll can apply its lock expression while its paired wic-roll stays frozen.
	if (roll.frozen && reroll.attributes.get('lock')?.resolved?.kind === 'expression') reroll.initializingLock = true;
	return rerollLocked(roll, reroll);
}

/** Publishes locks only for the controls still owned by this unfrozen wic-roll. */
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

/** Ordinary rolls always append their last considered result. A re-roll or limit change can reuse a saved position. */
function publishRollResult(state: WicState, roll: Roll, savedCount = 0): void {
	const { configuration, consideredResultPositions, results } = roll;
	const end = consideredResultPositions.at(-1);
	const generated = end !== undefined && end >= savedCount;
	// Animated participants already started playback with their first temporary number.
	const animated = state.rollAnimation?.numbers.has(roll);
	const playback = animated ? 'keep' : generated ? 'start' : 'stop';
	publishPairedShows(state, configuration.element, end, end === undefined ? undefined : results[end]!, playback);
}

/** A history rebuild can also change the individual considered skip counts. */
function publishRollShows(state: WicState, roll: Roll, savedCount: number): void {
	publishRollResult(state, roll, savedCount);
	for (const { configuration: reroll, count } of roll.rerolls.values()) {
		if (reroll.roll === roll.configuration.element) publishPairedShows(state, reroll.element, count);
	}
}

/** Only an original paired display can start a roll animation. */
function canAnimateRoll(state: WicState, roll: Roll): boolean {
	if (!roll.configuration.attributes.has('animate')) return false;
	const target = roll.configuration.element;
	for (const show of state.showTargets.get(target)?.receivers ?? []) {
		if (show.target === target && isRenderable(show.element)) return true;
	}
	return false;
}

/** Temporary text leaves the paired result untouched and starts CSS only on the first step. */
function displayTemporaryNumber(state: WicState, roll: Roll, previous?: number): number {
	const { min, max, float } = roll.configuration.settings!;
	const fraction = Math.random();
	// Skip the preceding integer's slot. Rounding can collapse even distinct fractions to the same float.
	let value: number;
	if (float) {
		value = Math.min(max, Math.max(min, min + fraction * (max - min)));
		if (value === previous) value = previous === min ? max : min;
	} else {
		value = min + Math.floor(fraction * (max - min + (previous === undefined ? 1 : 0)));
		if (previous !== undefined && value >= previous) value++;
	}
	const target = roll.configuration.element;
	const text = String(value);
	for (const show of state.showTargets.get(target)?.receivers ?? []) {
		if (show.target !== target) continue;
		const changed = show.element.textContent !== text;
		if (changed) show.element.textContent = text;
		requestShowUpdate(state, show.element, changed, previous === undefined && show.animate ? 'start' : 'keep');
	}
	return value;
}

/** WIC resumes both phases in one update so freeze can hold selection as the results take effect. */
function finishRollAnimation(state: WicState): void {
	const { timer, finish } = state.rollAnimation!;
	clearInterval(timer);
	const { clicksEnabled } = state;
	state.clicksEnabled = false;
	try {
		const controls = state.reactivity!;
		controls.enableEvaluation(true);
		controls.enableFreeze(true);
		// Result publication checks which participants started CSS on the first step. Release the interval
		// before settling so a downstream limit change can start a separate roll animation.
		for (const publish of finish) publish();
		state.rollAnimation = undefined;
		settleReactivity(state);
		synchronizeDisplayCopies(state);
	} finally {
		state.clicksEnabled = clicksEnabled;
	}
}

/** Linked participants share one timer. Limit effects in the same flush can queue updates before evaluation stops. */
function animateRolls(state: WicState, rolls: readonly Roll[], apply: () => void): void {
	const animated = rolls.filter(roll => canAnimateRoll(state, roll));
	if (!animated.length && !state.rollAnimation) return apply();

	// Disable both evaluations without flushing inside a running limit effect. Click dispatch checks the timer
	// independently because the enclosing click or initialization can restore its own click flag.
	if (!state.rollAnimation) {
		const controls = state.reactivity!;
		controls.enableEvaluation(false);
		controls.enableFreeze(false);
		const numbers = new Map<Roll, number>();
		let step = 0;
		const timer = setInterval(() => {
			if (++step === 10) return finishRollAnimation(state);
			for (const [roll, previous] of numbers) numbers.set(roll, displayTemporaryNumber(state, roll, previous));
			synchronizeDisplayCopies(state);
		}, 60);
		state.rollAnimation = { timer, numbers, finish: [] };
	}

	// Display the first number immediately. The timer uses each preceding number to exclude a consecutive repeat.
	const { finish, numbers } = state.rollAnimation;
	finish.push(apply);
	for (const roll of animated) numbers.set(roll, displayTemporaryNumber(state, roll));
	synchronizeDisplayCopies(state);
}

/**
 * A new skip or a limit change can alter any part of the considered history, including previously recorded skips.
 * WIC recomputes the counts before staging their contributions and the corresponding locks.
 */
function applyRollHistory(state: WicState, roll: Roll): void {
	// WIC can append several results in one update. The old length separates saved positions from new ones.
	const savedCount = roll.results.length;
	updateConsideredHistory(roll);
	const apply = () => {
		if (state.rolls.get(roll.configuration.element) !== roll) return;
		applyRollCounterContributions(state, [roll]);
		applyRollTallies(state, roll);
		applyRollLocks(roll);
		publishRollShows(state, roll, savedCount);
	};
	const end = roll.consideredResultPositions.at(-1);
	if (end !== undefined && end >= savedCount) animateRolls(state, [roll], apply);
	else apply();
}

/** Determines whether a live wic-roll can participate in an ordinary click using its settled settings and states. */
function canRollAct(roll: Roll): boolean {
	return roll.configuration.settings !== null && !roll.frozen && !rollLocked(roll);
}

/** Collects the clicked wic-roll and each eligible live wic-roll sharing a label directly with it. */
function collectLinkedRolls(state: WicState, clicked: Roll): Roll[] {
	const participants = [clicked];
	const { linkLabels } = clicked;
	if (!linkLabels) return participants;
	for (const roll of state.rolls.values()) {
		if (roll === clicked || !roll.linkLabels || !canRollAct(roll)) continue;
		for (const label of roll.linkLabels) {
			if (linkLabels.has(label)) {
				participants.push(roll);
				break;
			}
		}
	}
	return participants;
}

/**
 * Accepts one ordinary click, generating once for the clicked wic-roll and its directly linked eligible wic-roll elements.
 * @param state Shared state that owns the live wic-roll elements and their contributions.
 * @param configuration The clicked wic-roll's saved configuration.
 */
export function handleRollClick(state: WicState, configuration: RollConfiguration): void {
	settleReactivity(state);
	const roll = state.rolls.get(configuration.element);
	if (!roll || roll.configuration !== configuration || !canRollAct(roll)) return;

	// Capture all participants before any generation can change a counter, tally or control state.
	const participants = collectLinkedRolls(state, roll);
	// Every participant generates a result. Hold other WIC clicks through publication of the entire update.
	const { clicksEnabled } = state;
	state.clicksEnabled = false;
	try {
		for (const participant of participants) recordRollClick(participant);
		animateRolls(state, participants, () => {
			applyRollCounterContributions(state, participants);
			for (const participant of participants) appendRollTallies(state, participant);
			for (const participant of participants) applyRollLocks(participant);
			for (const participant of participants) publishRollResult(state, participant);
		});
	} finally {
		state.clicksEnabled = clicksEnabled;
	}
}

/**
 * Skips one considered result if the paired wic-reroll can act after pending updates settle.
 * @param state Shared state that owns the wic-roll and its contribution.
 * @param configuration The clicked wic-reroll's saved configuration.
 */
export function handleRerollClick(state: WicState, configuration: RerollConfiguration): void {
	settleReactivity(state);
	if (state.preparedElements.get(configuration.element) !== configuration) return;
	const roll = configuration.roll && state.rolls.get(configuration.roll);
	if (!roll || !roll.configuration.settings || roll.frozen || configuration.resultError ||
		rerollLocked(roll, configuration)) return;

	const { clicksEnabled } = state;
	state.clicksEnabled = false;
	try {
		if (recordRerollClick(roll, configuration)) applyRollHistory(state, roll);
	} finally {
		state.clicksEnabled = clicksEnabled;
	}
}

/** Applies both limits and every tally size from one reactive computation before publishing their resulting counts. */
function applyRollLimitsAndTallySizes(
	state: WicState, roll: Roll, limitResult: ExpressionValue | undefined, rerollLimitResult: ExpressionValue | undefined,
	sizes: readonly (number | undefined)[] | undefined,
): void {
	const { configuration } = roll;
	const limit = limitResult !== undefined && validLimit(configuration, limitResult) ? limitResult : roll.limit;
	const rerollLimit = rerollLimitResult !== undefined && validLimit(configuration, rerollLimitResult, 'reroll-limit')
		? rerollLimitResult : roll.rerollLimit;
	const limitChanged = roll.limit !== limit;
	const rerollLimitChanged = roll.rerollLimit !== rerollLimit;
	const sizesChanged = sizes?.some((size, index) => size !== undefined && roll.tallies[index]!.size !== size);
	if (!limitChanged && !rerollLimitChanged && !sizesChanged) return;

	// Apply the new limits and sizes before using the considered positions to publish the corresponding contributions.
	const { clicksEnabled } = state;
	state.clicksEnabled = false;
	try {
		roll.limit = limit;
		roll.rerollLimit = rerollLimit;
		if (limitChanged) diagnostics.providedStateChange(configuration, 'limit', limit);
		if (rerollLimitChanged) diagnostics.providedStateChange(configuration, 'reroll-limit', rerollLimit);
		if (sizes) {
			for (const [index, size] of sizes.entries()) {
				if (size !== undefined) roll.tallies[index]!.size = size;
			}
		}
		// A size-only update can use the existing considered positions without rebuilding the wic-roll history.
		if (limitChanged || rerollLimitChanged) applyRollHistory(state, roll);
		else applyRollTallies(state, roll);
	} finally {
		state.clicksEnabled = clicksEnabled;
	}
}

/** Registers readers for tally size expressions with their saved list-item diagnostics. */
function createRollTallySizeReaders(configuration: RollConfiguration, state: WicState) {
	const entries = getRollTallyEntries(configuration);
	if (!entries?.some(entry => entry.expression)) return;
	const attribute = configuration.attributes.get('tallies')!;
	return entries.map(({ label, labelText, expression, expressionText }) => {
		if (!expression || expressionText === null) return;
		const diagnostic = {
			source: configuration.element, attributeName: 'tallies', attributeValue: attribute.originalValue,
			offendingPart: `${labelText}: ${expressionText}`,
		};
		const read = createExpressionValueReader(state, { expression, expressionText, diagnostic }, state.expressionContext,
			debugName(configuration, `Evaluate tally size for ${label}`));
		return () => {
			const size = read();
			if (typeof size === 'number' && Number.isInteger(size) && size >= 0) return size;
			if (size !== undefined) {
				diagnostics.error({ ...diagnostic, reason: 'The tally size must be a nonnegative integer.',
					details: { label, value: size } });
			}
		};
	});
}

/** Applies freeze to the wic-roll and all wic-reroll elements still paired with it. */
function applyRollFrozen(roll: Roll, frozen: boolean): void {
	roll.frozen = frozen;
	applyProvidedState(roll.configuration, 'frozen', frozen);
	for (const reroll of roll.rerolls.keys()) {
		if (reroll.roll === roll.configuration.element) applyProvidedState(reroll, 'frozen', frozen);
	}
}

/**
 * Registers a wic-roll's reactive limits, tally sizes, lock and freeze while expression evaluation is paused.
 * @param configuration The prepared wic-roll that supplies the expressions.
 * @param state Shared wic-roll registry and expression readers.
 * @param evaluationEnabled The shared ordinary evaluation control.
 * @param freezeEnabled The shared freeze evaluation control.
 */
export function setupRollReactivity(
	configuration: RollConfiguration, state: WicState, evaluationEnabled: () => boolean, freezeEnabled: () => boolean,
): void {
	const { element } = configuration;
	const readLimit = createExpressionReader(configuration, 'limit', state);
	const readRerollLimit = createExpressionReader(configuration, 'reroll-limit', state);
	const tallySizeReaders = createRollTallySizeReaders(configuration, state);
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
		}, { name: debugName(configuration, 'Apply wic-roll freeze') });
	}
	if (readLimit || readRerollLimit || tallySizeReaders) {
		createEffect(() => {
			if (evaluationEnabled() && !isFrozen?.()) {
				return { limit: readLimit?.(), rerollLimit: readRerollLimit?.(), sizes: tallySizeReaders?.map(read => read?.()) };
			}
		}, limits => {
			const roll = state.rolls.get(element);
			if (roll && !roll.frozen && limits) {
				applyRollLimitsAndTallySizes(state, roll, limits.limit, limits.rerollLimit, limits.sizes);
			}
		}, { name: debugName(configuration, 'Apply wic-roll limits and tally sizes') });
	}
	if (readLock) {
		createEffect(() => evaluationEnabled() && !isFrozen?.() ? Boolean(readLock()) : undefined, locked => {
			const roll = state.rolls.get(element);
			if (!roll || roll.frozen || locked === undefined) return;
			roll.lockedByExpression = locked;
			applyProvidedState(configuration, 'locked', rollLocked(roll));
		}, { name: debugName(configuration, 'Apply wic-roll lock') });
	}
}

/**
 * Registers a wic-reroll's lock and live result validation while expression evaluation is paused.
 * @param configuration The prepared wic-reroll that supplies the expressions.
 * @param state Shared wic-roll registry and expression readers.
 * @param evaluationEnabled The shared ordinary evaluation control.
 * @param freezeEnabled The shared freeze evaluation control.
 */
export function setupRerollReactivity(
	configuration: RerollConfiguration, state: WicState, evaluationEnabled: () => boolean, freezeEnabled: () => boolean,
): void {
	const readLock = createExpressionReader(configuration, 'lock', state);
	const readResult = createExpressionReader(configuration, 'result', state);
	if (readLock) {
		createEffect(() => {
			if (!evaluationEnabled()) return;

			// Let the lock settle with other expressions. Once freeze evaluation resumes, later initialization
			// or reset elsewhere in the document must leave this wic-reroll's held lock alone.
			if (configuration.initializingLock) {
				if (!freezeEnabled()) return Boolean(readLock());
				configuration.initializingLock = false;
			}
			if (configuration.state?.frozen) return;
			const roll = configuration.roll && state.rolls.get(configuration.roll);
			if (!roll?.configuration.readFrozen?.()) return Boolean(readLock());
		}, locked => {
			const roll = configuration.roll && state.rolls.get(configuration.roll);
			if (!roll || locked === undefined || (roll.frozen && !configuration.initializingLock)) return;
			configuration.lockedByExpression = locked;
			applyProvidedState(configuration, 'locked', rerollLocked(roll, configuration));
		}, { name: debugName(configuration, 'Apply wic-reroll lock') });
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
		}, { name: debugName(configuration, 'Validate wic-reroll result') });
	}
}

/**
 * Unregisters a removed wic-roll, unpairs its surviving wic-reroll elements and withdraws all its contributions.
 * @param state Shared wic-roll and counter records.
 * @param configuration The wic-roll being removed.
 * @param removedElements All elements being removed in the same cleanup operation.
 */
export function removeRoll(state: WicState, configuration: RollConfiguration, removedElements: ReadonlySet<Element>): void {
	const roll = state.rolls.get(configuration.element);
	if (!roll) return;
	state.rolls.delete(configuration.element);
	if (configuration.settings?.counter !== undefined) {
		updateCounterContribution(state, roll.resultContribution, configuration.settings.counter);
	}
	withdrawRollTallies(state, roll);
	disposeRollContributionList(state, roll.contributions);

	// Surviving wic-reroll elements lose their pairing permanently, even if WIC later creates another wic-roll.
	const survivingRerolls: Element[] = [];
	for (const { configuration: reroll, contributions } of roll.rerolls.values()) {
		disposeRollContributionList(state, contributions);
		if (reroll.roll !== configuration.element) continue;
		reroll.roll = null;
		if (removedElements.has(reroll.element)) continue;
		applyProvidedState(reroll, 'locked', false);
		applyProvidedState(reroll, 'frozen', false);
		const { originalValue, resolvedValue } = reroll.attributes.get('for')!;
		diagnostics.error({ source: reroll.element, attributeName: 'for', attributeValue: originalValue,
			offendingPart: resolvedValue, reason: 'The paired wic-roll was removed.' });
		applyRerollError(reroll);
		survivingRerolls.push(reroll.element);
	}
	clearRollHistory(roll);
	roll.rerolls.clear();
	for (const reroll of survivingRerolls) publishPairedShows(state, reroll, 0);
}

/**
 * Detaches a removed control and keeps its list if a saved skip can contribute to its count.
 * @param state The live wic-roll registry and shared counter records.
 * @param configuration The wic-reroll being removed.
 */
export function removeReroll(state: WicState, configuration: RerollConfiguration): void {
	const roll = configuration.roll && state.rolls.get(configuration.roll);
	configuration.roll = null;
	if (!roll) return;

	// A zero count can hide skips outside either limit. Only a control without any recorded skip stays at zero forever.
	const reroll = roll.rerolls.get(configuration)!;
	if (reroll.count || roll.skips.includes(reroll)) return;
	roll.rerolls.delete(configuration);
	disposeRollContributionList(state, reroll.contributions);
}

/**
 * Withdraws each included wic-roll's tally contributions during reset, before restoring default states.
 * @param state The WIC lifetime being reset.
 * @param elements The matched subtrees, or undefined for a global reset.
 */
export function resetRollTallyContributions(state: WicState, elements?: ReadonlySet<Element>): void {
	for (const [element, roll] of state.rolls) {
		if (!elements || elements.has(element)) withdrawRollTallies(state, roll);
	}
	if (!elements) clearTallyTotals(state);
}

/**
 * Restores the included wic-roll and wic-reroll elements while reset has paused reactivity.
 * @param state The WIC lifetime being reset.
 * @param elements The matched subtrees, or undefined for a global reset.
 */
export function resetRolls(state: WicState, elements?: ReadonlySet<Element>): void {
	for (const [element, roll] of state.rolls) {
		// Resetting only a wic-reroll keeps the applied history and counts owned by its wic-roll.
		if (elements && !elements.has(element)) {
			for (const reroll of roll.rerolls.keys()) {
				if (reroll.roll !== element || !elements.has(reroll.element)) continue;
				applyProvidedState(reroll, 'locked', initializeRerollLock(roll, reroll));
			}
			continue;
		}

		// Resetting the wic-roll releases removed wic-reroll records, retains live pairings and starts both limits uncapped.
		clearRollHistory(roll);
		resetRollContributionList(roll.contributions);
		for (const { configuration: reroll, contributions } of roll.rerolls.values()) {
			if (reroll.roll === element) {
				reroll.lockedByExpression = false;
				resetRollContributionList(contributions);
			} else {
				disposeRollContributionList(state, contributions);
				roll.rerolls.delete(reroll);
			}
		}
		if (roll.limit !== null) diagnostics.providedStateChange(roll.configuration, 'limit', null);
		if (roll.rerollLimit !== null) diagnostics.providedStateChange(roll.configuration, 'reroll-limit', null);
		roll.limit = null;
		roll.rerollLimit = null;
		for (const tally of roll.tallies) tally.size = null;
		roll.lockedByExpression = false;
		applyRollFrozen(roll, false);
		applyRollLocks(roll);
		publishRollShows(state, roll, 0);
	}
}
