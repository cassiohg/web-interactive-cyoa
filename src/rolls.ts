import { createEffect, createRoot, createSignal, runWithOwner, untrack } from '@solidjs/signals';
import type { CapturedAttributes, ResolvedListEntry, WicElementConfiguration } from './configuration-data';
import { MAX_COUNTER_CONTRIBUTION } from './constants';
import { debugName, diagnostics } from './diagnostics';
import type { ExpressionValue } from './expression-evaluation';
import {
	createContributionReaders, createExpressionReader, createExpressionValueReader, getExpressionSource,
} from './expression-readers';
import { readListLabel } from './label-validation';
import {
	applyProvidedState, initializeProvidedStates, settleReactivity, validLimit, type ProvidedStates,
} from './reactivity';
import {
	clearUniqueRollPool, createUniqueRollPool, drawRollResult, type RollGenerationSettings, type UniqueRollPool,
} from './roll-generation';
import { clearTallyTotals, countTallyResults, updateTallyContribution, type RollTally } from './tallies';
import { getOptionalAttribute, rejectSavedAttribute } from './wic-elements-with-targets';
import {
	updateCountedCounterContribution, updateCounterContribution, type RollCounterContribution, type WicState,
} from './wic-state';

interface RollSettings extends RollGenerationSettings {
	readonly counter: string | undefined;
	readonly unique: boolean;
}

export type RollConfiguration = WicElementConfiguration & ProvidedStates & {
	readonly kind: 'roll';
	/** Output validity is finalized after WIC prepares the tally list. */
	settings: RollSettings | null;
};

export type RerollConfiguration = WicElementConfiguration & ProvidedStates & {
	readonly kind: 'reroll';
	roll: Element | null;
	lockedByExpression: boolean;
	result?: number;
	resultError: boolean;
};

/** A roll-owned list and its live amount readers, with the count and amounts last applied together. */
interface RollContributionList {
	readonly identity: RollCounterContribution;
	readonly readers: readonly (readonly [string, () => number])[];
	readonly setCount: (count: number) => void;
	readonly dispose: () => void;
	appliedCount: number;
	appliedAmounts?: readonly number[];
}

/** Amounts read before a roll history update stages any new game-state values. */
interface RollContributionUpdate {
	readonly list: RollContributionList;
	readonly count: number;
	readonly amounts: number[] | undefined;
}

/** The roll retains this record even when WIC removes the paired reroll control. */
interface Reroll {
	readonly configuration: RerollConfiguration;
	contributions?: RollContributionList;
	count: number;
}

/** A prepared roll's saved history, applied limits and considered results and skips. */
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
 * Validates any nonempty counter label and both bounds, determining the roll's effective generation mode.
 * @param element The source element used for diagnostics.
 * @param attributes The captured values after dynamic substitution.
 * @returns The captured roll settings, or null settings when a required bound failed validation.
 */
export function readRollSettings(
	element: Element, attributes: CapturedAttributes,
): Pick<RollConfiguration, 'kind' | 'settings'> {
	const counter = getOptionalAttribute(attributes, 'counter');
	const label = counter && readListLabel('contributions', counter.resolvedValue.trim());
	if (counter && label && 'reason' in label) rejectSavedAttribute(element, 'counter', counter, label.reason);
	const min = readRollBound(element, attributes, 'min');
	const max = readRollBound(element, attributes, 'max');
	if (min === undefined || max === undefined) return { kind: 'roll', settings: null };
	if (min >= max) {
		rejectSavedAttribute(element, 'max', attributes.get('max')!, 'The wic-roll max attribute must be greater than min.');
		return { kind: 'roll', settings: null };
	}
	const float = attributes.has('float') || !Number.isInteger(min) || !Number.isInteger(max);
	return {
		kind: 'roll', settings: {
			counter: label && 'label' in label ? label.label : undefined, min, max, float,
			unique: attributes.has('unique'), different: attributes.has('different'),
		},
	};
}

/** Returns the accepted tally entries that an integer roll will use. */
function getRollTallyEntries(configuration: RollConfiguration): readonly ResolvedListEntry[] | undefined {
	if (!configuration.settings || configuration.settings.float) return;
	const attribute = configuration.attributes.get('tallies')?.resolved;
	if (attribute?.kind === 'tallies') return attribute.items;
}

/**
 * Finalizes the roll's required outputs after WIC has prepared its tally configuration.
 * @param configuration Saved roll configuration whose settings are cleared if its output requirement fails.
 */
export function validateRollOutputs(configuration: RollConfiguration): void {
	const { settings, attributes, element } = configuration;
	if (!settings || settings.counter !== undefined || getRollTallyEntries(configuration)?.length) return;
	configuration.settings = null;
	const counter = attributes.get('counter');
	const reason = settings.float ? 'A floating-point wic-roll requires a valid counter label.' :
		'An integer wic-roll requires a valid counter label or at least one valid tally.';
	if (!counter) diagnostics.error({ source: element, attributeName: 'counter', attributeValue: null, reason });
	else if (!counter.rejected) rejectSavedAttribute(element, 'counter', counter, reason);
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
		roll.contributions = setupRollContributionList(state, configuration, configuration.element, () => {
			return roll.consideredResultPositions.length;
		});
		initializeProvidedStates(configuration, { locked: false, frozen: false });
		applyProvidedState(configuration, 'locked', false);
		applyProvidedState(configuration, 'frozen', false);
		configuration.element.classList.toggle('error', configuration.settings === null);
	}

	// A new reroll can pair with an earlier roll and takes its current freeze and considered counts into account.
	for (const configuration of rerolls) {
		const roll = configuration.roll && state.rolls.get(configuration.roll);
		if (roll) {
			const reroll: Reroll = { configuration, count: 0 };
			roll.rerolls.set(configuration, reroll);
			reroll.contributions = setupRollContributionList(state, configuration, roll.configuration.element, () => reroll.count);
		} else configuration.roll = null;

		const locked = Boolean(roll && rerollLocked(roll, configuration));
		const frozen = roll?.frozen ?? false;
		initializeProvidedStates(configuration, { locked, frozen });
		applyProvidedState(configuration, 'locked', locked);
		applyProvidedState(configuration, 'frozen', frozen);
		configuration.resultError = !!configuration.attributes.get('result')?.rejected;
		applyRerollError(configuration);
	}
}

/** Sets up a list in its roll's lifetime so removing a reroll control cannot stop its amount readers. */
function setupRollContributionList(
	state: WicState, configuration: RollConfiguration | RerollConfiguration, owner: Element, getCount: () => number,
): RollContributionList | undefined {
	const attribute = configuration.attributes.get('contributions')?.resolved;
	if (attribute?.kind !== 'contributions' || !attribute.items.length) return;
	return runWithOwner(null, () => createRoot(dispose => {
		const readers = [...createContributionReaders(configuration, state)];
		const [readCount, setCount] = createSignal(0, { name: debugName(configuration, 'Considered count') });
		const list: RollContributionList = {
			identity: { configuration, owner, attributeName: 'contributions' }, readers, setCount, dispose, appliedCount: 0,
		};
		const { evaluationEnabled } = state.reactivity!;

		// Amounts remain reactive during freeze. A zero count withdraws the amounts and stops reading their expressions.
		createEffect(() => {
			if (!evaluationEnabled()) return;
			const count = readCount();
			return { count, amounts: readRollContributionAmounts(list, count) };
		}, result => {
			// A limit effect in this update may have already applied a different count and its corresponding amounts.
			if (result && result.count === getCount()) applyRollContributionAmounts(state, list, result.count, result.amounts);
		}, { name: debugName(configuration, 'Apply counted contributions') });
		return list;
	}));
}

/** Reads the current amounts per click for a list with a positive considered count. */
function readRollContributionAmounts(list: RollContributionList, count: number): number[] | undefined {
	return count === 0 ? undefined : list.readers.map(([, read]) => read());
}

/** Applies each list amount once for the current count and value, whether history or a live expression changed. */
function applyRollContributionAmounts(
	state: WicState, list: RollContributionList, count: number, amounts: readonly number[] | undefined,
): void {
	const { identity, readers, appliedCount, appliedAmounts } = list;
	for (const [index, [label]] of readers.entries()) {
		const amount = amounts?.[index];
		// History publication and the count signal's effect can both reach the same amount in one reactive update.
		if (count === appliedCount && amount === appliedAmounts?.[index]) continue;
		updateCountedCounterContribution(state, identity, label, count, amount ?? 0);
	}
	list.appliedCount = count;
	list.appliedAmounts = amounts;
}

/** Releases one list's readers and withdraws any amounts still owned by its roll. */
function disposeRollContributionList(state: WicState, list: RollContributionList | undefined): void {
	if (!list) return;
	list.dispose();
	const { identity } = list;
	for (const [label] of list.readers) updateCounterContribution(state, identity, label);
}

/** Generates one result, preserves its position and logs the generation even if its number repeats. */
function generateResult(roll: Roll, settings: RollSettings): void {
	const { configuration, results, skips } = roll;
	const result = drawRollResult(configuration.element.ownerDocument.defaultView!.crypto, settings, results.at(-1), roll.pool);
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

/** Fills the minimum saved history length and computes the considered results and skips from that history. */
function updateConsideredHistory(roll: Roll): void {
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
}

/** Reads the current list amounts for the complete considered history of one roll. */
function readRollContributionUpdates(roll: Roll): RollContributionUpdate[] {
	const updates: RollContributionUpdate[] = [];
	if (roll.contributions) {
		const count = roll.consideredResultPositions.length;
		updates.push({ list: roll.contributions, count, amounts: readRollContributionAmounts(roll.contributions, count) });
	}
	for (const { contributions: list, count } of roll.rerolls.values()) {
		if (list) updates.push({ list, count, amounts: readRollContributionAmounts(list, count) });
	}
	return updates;
}

/** Stages the result, list and tally contributions from a freshly considered history. */
function applyRollContributions(state: WicState, roll: Roll, contributions: readonly RollContributionUpdate[]): void {
	const { configuration: { settings }, results } = roll;
	if (settings?.counter !== undefined) {
		const end = roll.consideredResultPositions.at(-1);
		updateCounterContribution(state, roll.resultContribution, settings.counter, end === undefined ? undefined : results[end]);
	}
	for (const { list, count, amounts } of contributions) {
		list.setCount(count);
		applyRollContributionAmounts(state, list, count, amounts);
	}
	applyRollTallies(state, roll);
}

/** Computes every participating roll's history and publishes their game-state changes in one update. */
function applyRollHistories(state: WicState, rolls: readonly Roll[]): void {
	for (const roll of rolls) updateConsideredHistory(roll);

	// Read list amounts from the same game state before publishing any of the participants' contributions or locks.
	const contributions = untrack(() => rolls.map(readRollContributionUpdates));
	for (const [index, roll] of rolls.entries()) applyRollContributions(state, roll, contributions[index]!);
	for (const roll of rolls) applyRollLocks(roll);
}

/** Publishes each tally from its roll's considered result positions and current applied size. */
function applyRollTallies(state: WicState, roll: Roll): void {
	for (const tally of roll.tallies) {
		const counts = countTallyResults(roll.results, roll.consideredResultPositions, tally.size);
		updateTallyContribution(state, roll.configuration, tally, counts);
	}
}

/** Determines whether a live roll can participate in an ordinary click using its settled settings and states. */
function canRollAct(roll: Roll): boolean {
	return roll.configuration.settings !== null && !roll.frozen && !rollLocked(roll);
}

/** Collects the clicked roll and each eligible live roll sharing a label directly with it. */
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
 * Accepts one ordinary click, generating once for the clicked roll and its directly linked eligible rolls.
 * @param state Shared state that owns the live rolls and their contributions.
 * @param configuration The clicked roll's saved configuration.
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
		for (const participant of participants) {
			generateResult(participant, participant.configuration.settings!);
			participant.rollClicks++;
		}
		applyRollHistories(state, participants);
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
		applyRollHistories(state, [roll]);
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
		// A size-only update can use the existing considered positions without rebuilding the roll history.
		if (limitChanged || rerollLimitChanged) applyRollHistories(state, [roll]);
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

/** Applies freeze to the roll and all rerolls still paired with it. */
function applyRollFrozen(roll: Roll, frozen: boolean): void {
	roll.frozen = frozen;
	applyProvidedState(roll.configuration, 'frozen', frozen);
	for (const reroll of roll.rerolls.keys()) {
		if (reroll.roll === roll.configuration.element) applyProvidedState(reroll, 'frozen', frozen);
	}
}

/**
 * Registers a roll's reactive limits, tally sizes, lock and freeze while expression evaluation is paused.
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
		}, { name: debugName(configuration, 'Apply roll freeze') });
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
		}, { name: debugName(configuration, 'Apply roll limits and tally sizes') });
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
	if (roll.pool) clearUniqueRollPool(roll.pool);
	for (const reroll of roll.rerolls.values()) reroll.count = 0;
}

/**
 * Unregisters a removed roll, unpairs its surviving rerolls and withdraws all its contributions.
 * @param state Shared roll and counter records.
 * @param configuration The roll being removed.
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

	// Rerolls outside the removed subtrees lose their pairing permanently, even if WIC later creates another roll.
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

/** Withdraws the previous tally occurrence counts for a single roll. */
function withdrawRollTallies(state: WicState, roll: Roll): void {
	for (const tally of roll.tallies) {
		if (tally.counts.size) updateTallyContribution(state, roll.configuration, tally, new Map());
	}
}

/**
 * Withdraws each included roll's tally contributions during reset, before restoring default states.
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
		if (roll.contributions) {
			roll.contributions.setCount(0);
			applyRollContributionAmounts(state, roll.contributions, 0, undefined);
		}
		for (const { configuration: reroll, contributions } of roll.rerolls.values()) {
			if (reroll.roll === element) {
				reroll.lockedByExpression = false;
				if (contributions) {
					contributions.setCount(0);
					applyRollContributionAmounts(state, contributions, 0, undefined);
				}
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
	}
}
