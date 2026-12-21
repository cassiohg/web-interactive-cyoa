import type { ExpressionValue } from './expression-evaluation';
import {
	captureCssPlayback, isRenderable, resetCssAnimations, restartCssAnimations, restoreCssPlayback,
	type SavedPlayback, type ShowCssAnimations,
} from './show-css-animations';

/** Values supplied to the designer's CSS for one displayed assignment. */
export interface ShowAnimationProperties {
	readonly '--wic-previous-text': string;
	readonly '--wic-current-text': string;
	readonly '--wic-previous-number': string;
	readonly '--wic-current-number': string;
}

interface ShowAnimationEntry extends ShowCssAnimations {
	properties?: ShowAnimationProperties;
	carrier?: Animation;
}

/** Each wic-show owns its animation resources for as long as WIC retains the element. */
export type ShowAnimationState = WeakMap<Element, ShowAnimationEntry>;

/** Only a renderable copy being replaced can pass playback positions to its replacement. */
export interface ShowAnimationSnapshot {
	readonly properties: ShowAnimationProperties;
	readonly animations?: readonly SavedPlayback[];
}

/** Serializes text as a CSS string rather than a JavaScript string literal. */
function cssString(value: string): string {
	return '"' + value.replace(/["\\\u0000-\u001f\u007f]/g, character => {
		if (character === '"' || character === '\\') return '\\' + character;
		// CSS replaces a null code point when parsing a string.
		const point = character.charCodeAt(0) || 0xfffd;
		return '\\' + point.toString(16) + ' ';
	}) + '"';
}

function cssNumber(value: ExpressionValue): string {
	if (typeof value !== 'number' || Number.isNaN(value)) return '0';
	if (value === Infinity) return '2147483647';
	if (value === -Infinity) return '-2147483648';
	return String(value);
}

/**
 * Converts the typed values for one assignment before text conversion loses their types.
 * @param previous The preceding value or the current one when there was no preceding value.
 * @param current The value being assigned.
 * @returns Both values as CSS strings and numbers.
 */
export function showAnimationProperties(previous: ExpressionValue, current: ExpressionValue): ShowAnimationProperties {
	return {
		'--wic-previous-text': cssString(String(previous)),
		'--wic-current-text': cssString(String(current)),
		'--wic-previous-number': cssNumber(previous),
		'--wic-current-number': cssNumber(current),
	};
}

function entryFor(state: ShowAnimationState, element: Element): ShowAnimationEntry {
	let entry = state.get(element);
	if (!entry) {
		entry = { controlled: new Set() };
		state.set(element, entry);
	}
	return entry;
}

/** Canceling playback can reject its current finished promise, including a paused properties effect. */
function cancelAnimation(animation: Animation | undefined): void {
	if (!animation) return;
	void animation.finished?.catch(() => {});
	animation.cancel();
}

/** Supplies the custom properties without mutating the copied DOM or its inline style. */
function applyProperties(element: Element, entry: ShowAnimationEntry, properties: ShowAnimationProperties): void {
	entry.properties = properties;
	try {
		// Equal keyframes hold all four properties at the same values regardless of the effect's time.
		const frame: Keyframe = { ...properties };
		const effect = entry.carrier?.effect as KeyframeEffect | null | undefined;
		if (effect && typeof effect.setKeyframes === 'function') {
			effect.setKeyframes([frame, frame]);
		} else {
			cancelAnimation(entry.carrier);
			entry.carrier = undefined;
			if (typeof element.animate !== 'function') return;
			entry.carrier = element.animate([frame, frame], { duration: 1, fill: 'both' });
		}
		entry.carrier!.currentTime = 0;
		entry.carrier!.pause();
	} catch {
		// Non-browser DOM implementations may expose only part of the Web Animations API.
		cancelAnimation(entry.carrier);
		entry.carrier = undefined;
	}
}

/**
 * Supplies the assignment to one wic-show and plays its CSS animations only if it can render now.
 * @param state Animation records for the current WIC lifetime.
 * @param element The original or copied wic-show receiving the assignment.
 * @param properties Previous and current values shared by the original and all its copies.
 */
export function playShowAnimation(state: ShowAnimationState, element: Element, properties: ShowAnimationProperties): void {
	const entry = entryFor(state, element);
	applyProperties(element, entry, properties);
	if (isRenderable(element)) restartCssAnimations(element, entry);
}

/**
 * Stops playback when a wic-roll returns to a saved result or has no considered result.
 * @param state Animation records for the current WIC lifetime.
 * @param element The original or copied wic-show that stays paired with the wic-roll.
 * @param properties The previous and saved values, or null when the wic-roll has no considered result.
 */
export function stopShowAnimation(
	state: ShowAnimationState, element: Element, properties: ShowAnimationProperties | null,
): void {
	// A newly mounted copy needs the saved values even though it has no previous animation to stop.
	const entry = properties ? entryFor(state, element) : state.get(element);
	if (!entry) return;
	if (properties) applyProperties(element, entry, properties);
	else {
		cancelAnimation(entry.carrier);
		entry.carrier = undefined;
		entry.properties = undefined;
	}
	if (entry.controlled.size) resetCssAnimations(element, entry);
}

/**
 * Releases all animation resources when WIC disposes a wic-show.
 * @param state Animation records for the current WIC lifetime.
 * @param element The removed original or withdrawn copy.
 */
export function removeShowAnimation(state: ShowAnimationState, element: Element): void {
	const entry = state.get(element);
	if (!entry) return;
	cancelAnimation(entry.carrier);
	for (const animation of entry.controlled) cancelAnimation(animation);
	state.delete(element);
}

/**
 * Captures the values a copy will need after mounting.
 * @param state Animation records for the current WIC lifetime.
 * @param element The original wic-show for a new copy, or the outgoing wic-show for a replacement.
 * @param newCopy Whether the copy has no previous playback of its own.
 * @returns The current properties and any uninterrupted playback, if WIC has supplied values.
 */
export function captureShowAnimation(
	state: ShowAnimationState, element: Element, newCopy = false,
): ShowAnimationSnapshot | undefined {
	const entry = state.get(element);
	if (!entry?.properties) return;
	const { properties } = entry;
	// A new copy has no previous displayed value. Its paused first frame uses the current value at both endpoints.
	if (newCopy) return { properties: {
		...properties,
		'--wic-previous-text': properties['--wic-current-text'],
		'--wic-previous-number': properties['--wic-current-number'],
	} };
	return { properties, animations: isRenderable(element) ? captureCssPlayback(element, entry) : undefined };
}

/**
 * Applies a copy's properties and continues uninterrupted playback across an unrelated rebuild.
 * @param state Animation records for the current WIC lifetime.
 * @param element The newly mounted wic-show.
 * @param snapshot Properties for a new copy or the outgoing copy's properties and any saved playback.
 */
export function restoreShowAnimation(state: ShowAnimationState, element: Element, snapshot: ShowAnimationSnapshot): void {
	const entry = entryFor(state, element);
	applyProperties(element, entry, snapshot.properties);
	if (snapshot.animations?.length && isRenderable(element)) restoreCssPlayback(element, entry, snapshot.animations);
}
