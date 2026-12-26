import {
	captureCssPlayback, isRenderable, resetCssAnimations, restartCssAnimations, restoreCssPlayback,
	type SavedPlayback, type ShowCssAnimations,
} from './show-css-animations';

/** Each display owns its CSS handles until WIC withdraws it. */
export type ShowAnimationState = WeakMap<Element, ShowCssAnimations>;
export type ShowAnimationSnapshot = readonly SavedPlayback[];

function entryFor(state: ShowAnimationState, element: Element): ShowCssAnimations {
	let entry = state.get(element);
	if (!entry) {
		entry = { controlled: new Set() };
		state.set(element, entry);
	}
	return entry;
}

/**
 * Starts paused CSS animations on a renderable display.
 * @param state CSS handles for this WIC lifetime.
 * @param element The original or copied wic-show.
 */
export function playShowAnimation(state: ShowAnimationState, element: Element): void {
	if (isRenderable(element)) restartCssAnimations(element, entryFor(state, element));
}

/**
 * Stops WIC playback when a roll supplies a saved result or no result.
 * @param state CSS handles for this WIC lifetime.
 * @param element The original or copied wic-show.
 */
export function stopShowAnimation(state: ShowAnimationState, element: Element): void {
	const entry = state.get(element);
	if (entry?.controlled.size) resetCssAnimations(element, entry);
}

/**
 * Releases all animation resources when WIC disposes a wic-show.
 * @param state Animation records for the current WIC lifetime.
 * @param element The removed original or withdrawn copy.
 */
export function removeShowAnimation(state: ShowAnimationState, element: Element): void {
	const entry = state.get(element);
	if (!entry) return;
	for (const animation of entry.controlled) {
		// Canceling playback can reject the animation's current finished promise.
		void animation.finished?.catch(() => {});
		animation.cancel();
	}
	state.delete(element);
}

/**
 * Captures playback before WIC withdraws a copy.
 * @param state CSS handles for this WIC lifetime.
 * @param element The outgoing wic-show.
 * @returns Playback that can continue in a replacement.
 */
export function captureShowAnimation(state: ShowAnimationState, element: Element): ShowAnimationSnapshot | undefined {
	const entry = state.get(element);
	if (!entry?.controlled.size || !isRenderable(element)) return;
	const saved = captureCssPlayback(element, entry);
	if (saved.length) return saved;
}

/**
 * Continues the outgoing copy's playback if the replacement can render.
 * @param state CSS handles for this WIC lifetime.
 * @param element The mounted replacement.
 * @param snapshot The outgoing display's playback positions and states.
 */
export function restoreShowAnimation(state: ShowAnimationState, element: Element, snapshot: ShowAnimationSnapshot): void {
	if (isRenderable(element)) restoreCssPlayback(element, entryFor(state, element), snapshot);
}
