import { createEffect, createRoot, createSignal, runWithOwner, untrack } from '@solidjs/signals';
import { removeElements } from './cloning';
import type { WicElementConfiguration } from './configuration-data';
import { debugName, diagnostics } from './diagnostics';
import { requestShowUpdate } from './display-copies';
import type { ExpressionValue } from './expression-evaluation';
import { getExpressionSource, registerExpressionEffect } from './expression-readers';
import type { RerollConfiguration } from './rolls';
import { removeShowAnimation } from './show-animations';
import type { WicState } from './wic-state';

/** A prepared wic-show retains its pairing or its last expression result. */
export type ShowConfiguration = WicElementConfiguration & {
	readonly kind: 'show';
	/** A nonblank for selects pairing even when its saved reference cannot be resolved. */
	readonly paired: boolean;
	readonly animate: boolean;
	target: Element | null;
	initializing: boolean;
	/** Expression receivers compare results across pauses, including a failure that assigns empty text. */
	value?: ExpressionValue;
	error?: boolean;
};

type Playback = 'start' | 'stop' | 'keep';

interface PairedValue {
	/** A wic-roll's end index or the count supplied by one of the other targets. */
	readonly key: number | undefined;
	readonly value: number | undefined;
	readonly playback: Playback;
}

/** A target shares delivery of its applied value while at least one prepared wic-show follows it. */
export interface PairedShows {
	readonly receivers: Set<ShowConfiguration>;
	readonly dispose: () => void;
	/** Increments already have a count signal. The other owners publish to this signal when their value changes. */
	readonly publication?: { current: PairedValue; readonly set: (value: PairedValue) => void };
}

/** Registers the local expression of a wic-show while ordinary evaluation is paused. */
export function setupShowExpressionReactivity(
	configuration: ShowConfiguration, state: WicState, evaluationEnabled: () => boolean,
): void {
	if (configuration.paired) return;
	registerExpressionEffect(
		state, state.expressionReaders.showText, getExpressionSource(configuration, 'expression'),
		evaluationEnabled, result => result ?? null,
		(result, previous) => {
			const error = result === null;
			const value = result ?? '';
			// An inline expression reader can rerun its effect with the same result. Only changed results are assignments.
			const unchanged = configuration.error === error &&
				(configuration.value === value || Object.is(configuration.value, value));
			if (unchanged && previous !== undefined) return;
			// When evaluation resumes, WIC restores the contents of the wic-show silently if the result is unchanged.
			assignShow(state, configuration, value, error, unchanged ? 'keep' : 'start');
		}, debugName(configuration, 'Update wic-show text'),
	);
}

/** Attaches new pairings after the batch's targets have been registered and before ordinary evaluation resumes. */
export function initializePairedShows(state: WicState, configurations: readonly ShowConfiguration[]): void {
	for (const configuration of configurations) {
		if (!configuration.paired) continue;
		const { target } = configuration;
		if (!target) {
			assignShow(state, configuration, '', true);
			continue;
		}
		const existing = state.showTargets.get(target);
		if (existing) {
			existing.receivers.add(configuration);
			// A new receiver needs the earlier target's value even when the shared effect has no new application.
			assignShow(state, configuration, readPairedValue(state, target).value, false);
			continue;
		}
		registerPairedShows(state, target, configuration);
	}
}

/** Reads the current value at pairing time, independently of the target's counter contributions or own error class. */
function readPairedValue(state: WicState, target: Element): PairedValue {
	const roll = state.rolls.get(target);
	if (roll) {
		const key = roll.consideredResultPositions.at(-1);
		return { key, value: key === undefined ? undefined : roll.results[key]!, playback: 'keep' };
	}
	const increment = state.increments.get(target);
	const cloner = state.cloners.get(target);
	let count: number;
	if (increment) count = untrack(increment.readCount);
	else if (cloner) count = cloner.roots.size;
	else {
		// Reference resolution accepted a prepared wic-reroll. An unpaired wic-reroll has no considered skips.
		const reroll = state.preparedElements.get(target) as RerollConfiguration;
		const owner = reroll.roll ? state.rolls.get(reroll.roll) : undefined;
		count = owner?.rerolls.get(reroll)?.count ?? 0;
	}
	return { key: count, value: count, playback: 'keep' };
}

/** Owns one shared delivery effect by the target's pairing lifetime. */
function registerPairedShows(state: WicState, target: Element, configuration: ShowConfiguration): void {
	const receivers = new Set([configuration]);
	runWithOwner(null, () => createRoot(dispose => {
		// A count already tracked by Solid can notify the group directly, including during a reset.
		const increment = state.increments.get(target);
		if (increment) {
			state.showTargets.set(target, { receivers, dispose });
			createEffect(increment.readCount, count => deliverPairedValue(state, receivers, target, count),
				{ name: 'Display increment count' });
			return;
		}

		// Histories of wic-roll elements and retained clone roots use plain records.
		// Their owners stage publications with the game update.
		const current = readPairedValue(state, target);
		const [read, set] = createSignal(current, { name: `Display paired value (${target.localName})` });
		const publication = { current, set };
		state.showTargets.set(target, { receivers, dispose, publication });
		createEffect(read, reading => {
			if (publication.current === reading) deliverPairedValue(state, receivers, target, reading.value, reading.playback);
		}, { name: 'Apply paired wic-show value' });
	}));
}

/**
 * Stages a target's new value for publication in Solid's effect phase.
 * @param state The WIC lifetime owning the target and its paired wic-show elements.
 * @param target Prepared value source.
 * @param key Current end index for a wic-roll, or the current count. Undefined means no considered result.
 * @param value Number displayed for this key. Counts supply their own key as the value.
 * @param playback Counts start playback. A roll can also stop or preserve existing playback.
 */
export function publishPairedShows(
	state: WicState, target: Element, key: number | undefined, value: number | undefined = key,
	playback: Playback = 'start',
): void {
	const publication = state.showTargets.get(target)?.publication;
	if (!publication || publication.current.key === key) return;
	publication.current = { key, value, playback };
	publication.set(publication.current);
}

/** Applies a settled value to each receiver still following this target. */
function deliverPairedValue(
	state: WicState, receivers: ReadonlySet<ShowConfiguration>, target: Element, value: number | undefined,
	playback: Playback = 'start',
): void {
	for (const configuration of receivers) {
		if (configuration.target === target) assignShow(state, configuration, value, false, playback);
	}
}

/** Applies a value, an absent wic-roll result, or an error through the same text and playback handling. */
function assignShow(
	state: WicState, configuration: ShowConfiguration, value: ExpressionValue | undefined, error: boolean,
	playback: Playback = 'start',
): void {
	const { element, target } = configuration;
	// Later insertions can introduce prepared children. Their cleanup can also remove this wic-show or its paired target.
	const hadElements = !!element.firstElementChild;
	if (hadElements) removeElements(state, element.children);
	if (state.preparedElements.get(element) !== configuration || configuration.target !== target) return;

	// Equal assignments still reach playback. Avoid replacing identical plain text solely to create a DOM mutation.
	if (!configuration.paired) {
		configuration.value = value;
		configuration.error = error;
	}
	const text = value === undefined ? '' : String(value);
	const textChanged = element.childNodes.length !== (text ? 1 : 0) ||
		(!!text && (element.firstChild?.nodeType !== 3 || element.firstChild.nodeValue !== text));
	const errorChanged = element.classList.contains('error') !== error;
	if (textChanged) element.textContent = text;
	if (errorChanged) element.classList.toggle('error', error);

	requestShowUpdate(state, element, hadElements || textChanged || errorChanged,
		configuration.animate && !configuration.initializing ? playback : 'keep');
}

type RemovedPairing = readonly [ShowConfiguration, Element];

/** Unregisters removed wic-show elements and targets before their prepared records or owner values are discarded. */
export function removeShowPairings(state: WicState, elements: ReadonlySet<Element>): RemovedPairing[] {
	for (const element of elements) {
		const configuration = state.preparedElements.get(element);
		if (typeof configuration !== 'object' || configuration.kind !== 'show') continue;
		const { target } = configuration;
		const group = target && state.showTargets.get(target);
		if (group) {
			group.receivers.delete(configuration);
			if (!group.receivers.size) {
				state.showTargets.delete(target!);
				group.dispose();
			}
		}
		configuration.target = null;
		if (configuration.animate) removeShowAnimation(state.showAnimations, element);
	}

	// Only surviving wic-show elements paired with the removed targets need an error assignment after removal finishes.
	const surviving: RemovedPairing[] = [];
	for (const target of elements) {
		const group = state.showTargets.get(target);
		if (!group) continue;
		state.showTargets.delete(target);
		group.dispose();
		for (const configuration of group.receivers) {
			configuration.target = null;
			surviving.push([configuration, target]);
		}
		group.receivers.clear();
	}
	return surviving;
}

/** Reports the permanent pairing error to surviving wic-show elements after the complete removal batch. */
export function applyRemovedShowTargets(state: WicState, pairings: readonly RemovedPairing[]): void {
	for (const [configuration, target] of pairings) {
		if (state.preparedElements.get(configuration.element) !== configuration) continue;
		const { originalValue, resolvedValue } = configuration.attributes.get('for')!;
		diagnostics.error({
			source: configuration.element, attributeName: 'for', attributeValue: originalValue, offendingPart: resolvedValue,
			reason: `The paired ${target.localName} was removed.`,
		});
		assignShow(state, configuration, '', true);
	}
}
