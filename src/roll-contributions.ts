import { createEffect, createRoot, createSignal, runWithOwner, untrack } from '@solidjs/signals';
import { debugName } from './diagnostics';
import { createContributionReaders } from './expression-readers';
import type { RerollConfiguration, Roll, RollConfiguration } from './rolls';
import {
	updateCountedCounterContribution, updateCounterContribution, type RollCounterContribution, type WicState,
} from './wic-state';

/** A wic-roll's list and its live amount readers, with the count and amounts last applied together. */
export interface RollContributionList {
	readonly identity: RollCounterContribution;
	readonly readers: readonly (readonly [string, () => number])[];
	readonly setCount: (count: number) => void;
	readonly dispose: () => void;
	appliedCount: number;
	appliedAmounts?: readonly number[];
}

/** The count and amounts for one list, read before any participant changes the game state. */
interface RollContributionUpdate {
	readonly list: RollContributionList;
	readonly count: number;
	readonly amounts: readonly number[] | undefined;
}

/**
 * Registers amount readers with the owning wic-roll's lifetime, independently of the paired control's lifetime.
 * @param state The shared expression readers and counter totals.
 * @param configuration The wic-roll or wic-reroll supplying the list and its saved diagnostic context.
 * @param owner The wic-roll whose reset or removal withdraws the list.
 * @returns The list owned by the wic-roll, or undefined when there are no accepted contributions.
 */
export function setupRollContributionList(
	state: WicState, configuration: RollConfiguration | RerollConfiguration, owner: Element,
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

		// Amounts remain reactive during freeze. A limit change in this update can supersede the count this effect read.
		createEffect(() => evaluationEnabled() ? readListUpdate(list, readCount()) : undefined, update => {
			if (update && update.count === list.appliedCount) applyListUpdate(state, update);
		}, { name: debugName(configuration, 'Apply counted contributions') });
		return list;
	}));
}

/** A zero count withdraws a list and stops tracking its amount expressions until the count becomes positive. */
function readListUpdate(list: RollContributionList, count: number): RollContributionUpdate {
	return { list, count, amounts: count === 0 ? undefined : list.readers.map(([, read]) => read()) };
}

/** A history change and the count signal's effect can both reach the same amount in one update. */
function applyListUpdate(state: WicState, { list, count, amounts }: RollContributionUpdate): void {
	const { identity, readers, appliedCount, appliedAmounts } = list;
	for (const [index, [label]] of readers.entries()) {
		const amount = amounts?.[index];
		if (count === appliedCount && amount === appliedAmounts?.[index]) continue;
		updateCountedCounterContribution(state, identity, label, count, amount ?? 0);
	}
	list.appliedCount = count;
	list.appliedAmounts = amounts;
}

/**
 * Stages the result and counted list contributions for all participating wic-roll elements in one update.
 * @param state The shared counter totals and active contribution records.
 * @param rolls The wic-roll elements whose considered positions and skip counts are up to date.
 */
export function applyRollCounterContributions(state: WicState, rolls: readonly Roll[]): void {
	// Read all amounts from the same game state, without subscribing the limit effect to those amounts.
	const updates: RollContributionUpdate[] = [];
	untrack(() => {
		for (const roll of rolls) {
			if (roll.contributions) updates.push(readListUpdate(roll.contributions, roll.consideredResultPositions.length));
			for (const { contributions, count } of roll.rerolls.values()) {
				if (contributions) updates.push(readListUpdate(contributions, count));
			}
		}
	});

	// Each result and each list has a separate identity, even when they all contribute to the same counter.
	for (const roll of rolls) {
		const counter = roll.configuration.settings?.counter;
		if (counter === undefined) continue;
		const end = roll.consideredResultPositions.at(-1);
		updateCounterContribution(state, roll.resultContribution, counter, end === undefined ? undefined : roll.results[end]);
	}
	for (const update of updates) {
		update.list.setCount(update.count);
		applyListUpdate(state, update);
	}
}

/**
 * Clears a surviving list after reset has withdrawn its owner's counter contributions.
 * @param list The wic-roll or wic-reroll list, if present.
 */
export function resetRollContributionList(list: RollContributionList | undefined): void {
	if (!list) return;
	list.setCount(0);
	list.appliedCount = 0;
	list.appliedAmounts = undefined;
}

/**
 * Releases a list's readers and withdraws any amounts still owned by its wic-roll.
 * @param state The shared counter totals and active contribution records.
 * @param list The wic-roll or wic-reroll list, if present.
 */
export function disposeRollContributionList(state: WicState, list: RollContributionList | undefined): void {
	if (!list) return;
	list.dispose();
	for (const [label] of list.readers) updateCounterContribution(state, list.identity, label);
}
