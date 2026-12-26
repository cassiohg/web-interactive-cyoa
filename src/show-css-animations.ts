/** WIC tracks the animations it has played and the declaration order of all animations with each name. */
export interface ShowCssAnimations {
	readonly controlled: Set<CSSAnimation>;
	animationSlots?: ReadonlyMap<string, readonly (CSSAnimation | undefined)[]>;
}

export interface SavedPlayback {
	readonly name: string;
	readonly currentTime: CSSNumberish | null;
	readonly playState: AnimationPlayState;
}

/** Walks the ancestry that can hide a wic-show, including slots and shadow hosts. */
function displayParent(element: Element): Element | null {
	const parent = element.assignedSlot ?? element.parentElement;
	if (parent) return parent;
	const root = element.getRootNode();
	return 'host' in root ? (root as ShadowRoot).host : null;
}

/**
 * Checks whether the wic-show can play its CSS animations.
 * @param element The original or copied wic-show.
 * @returns Whether the element is connected and neither it nor an ancestor has display: none.
 */
export function isRenderable(element: Element): boolean {
	if (!element.isConnected) return false;
	const view = element.ownerDocument.defaultView;
	if (!view || typeof view.getComputedStyle !== 'function') return true;
	for (let current: Element | null = element; current; current = displayParent(current)) {
		if (view.getComputedStyle(current).display === 'none') return false;
	}
	return true;
}

/** Selects only CSS animations that target the wic-show itself. */
function cssAnimations(element: Element): CSSAnimation[] {
	const constructor = element.ownerDocument.defaultView?.CSSAnimation;
	if (!constructor || typeof element.getAnimations !== 'function') return [];
	return element.getAnimations().filter((animation): animation is CSSAnimation => {
		if (!(animation instanceof constructor)) return false;
		const effect = animation.effect as KeyframeEffect | null;
		return effect?.target === element && !effect.pseudoElement;
	});
}

/** Matches animations of the same name to their declaration order, retaining finished handles. */
function matchAnimationSlots(
	current: readonly CSSAnimation[], paused: readonly boolean[], previous?: readonly (CSSAnimation | undefined)[],
): (CSSAnimation | undefined)[] {
	if (current.length === paused.length) return [...current];
	const previousPositions = new Map<CSSAnimation, number>();
	for (const [index, animation] of previous?.entries() ?? []) {
		// CSS cancels its own animation if the declaration or its rendered subtree disappears.
		if (animation && animation.playState !== 'idle') previousPositions.set(animation, index);
	}

	// Chrome can omit a completed animation without fill from getAnimations() while its declaration still applies.
	// WIC merges those handles at their last known positions while preserving the live handles' order.
	const observed = [...current];
	for (const [animation, position] of previousPositions) {
		if (observed.includes(animation) || observed.length >= paused.length) continue;
		const before = observed.findIndex(other => (previousPositions.get(other) ?? Infinity) > position);
		observed.splice(before < 0 ? observed.length : before, 0, animation);
	}
	const slots: (CSSAnimation | undefined)[] = Array(paused.length).fill(undefined);
	let next = 0;
	for (const [index, animation] of observed.entries()) {
		const last = paused.length - (observed.length - index);
		if (last < next) break;
		let position = previousPositions.get(animation) ?? -1;
		// When an authored running animation finished before WIC first read the CSS, its slot may be unknown.
		// WIC prefers the prior position, then a slot matching the browser's initial paused state.
		if (position < next || position > last) {
			position = next;
			const actualPaused = animation.playState === 'paused';
			while (position <= last && paused[position] !== actualPaused) position++;
			if (position > last) position = next;
		}
		slots[position] = animation;
		next = position + 1;
	}
	return slots;
}

/** Reads current authored CSS play states even after WIC has overridden playback with play(). */
function discoverAnimations(element: Element, entry: ShowCssAnimations): CSSAnimation[] {
	const current = cssAnimations(element);
	const view = element.ownerDocument.defaultView;
	const result: CSSAnimation[] = [];
	if (typeof element.computedStyleMap === 'function' && view?.CSS?.escape) {
		// Typed OM reads the actual animation lists, including escaped names containing a comma.
		const style = element.computedStyleMap();
		const names = style.getAll('animation-name').map(String);
		const states = style.getAll('animation-play-state').map(String);
		const declarations = new Map<string, boolean[]>();
		for (const [index, name] of names.entries()) {
			let paused = declarations.get(name);
			if (!paused) declarations.set(name, paused = []);
			paused.push(states[index % states.length] === 'paused');
		}
		// The browser exposes handles in declaration order but can omit finished animations of the same name.
		const available = new Map<string, CSSAnimation[]>();
		for (const animation of current) {
			const name = view.CSS.escape(animation.animationName);
			let animations = available.get(name);
			if (!animations) available.set(name, animations = []);
			animations.push(animation);
		}
		// WIC matches each handle to the play state in the stylesheet, even if play() changed its current state.
		const slots = new Map<string, (CSSAnimation | undefined)[]>();
		for (const [name, paused] of declarations) {
			const matched = matchAnimationSlots(available.get(name) ?? [], paused, entry.animationSlots?.get(name));
			slots.set(name, matched);
			for (const [index, animation] of matched.entries()) {
				if (animation && paused[index]) result.push(animation);
			}
		}
		entry.animationSlots = slots;
	} else {
		// Test DOM implementations may supply animation handles without CSS Typed OM.
		for (const animation of entry.controlled) if (animation.playState !== 'idle') result.push(animation);
		for (const animation of current) {
			if (animation.playState === 'paused' && !entry.controlled.has(animation)) result.push(animation);
		}
	}
	// Authored CSS can remove a paused declaration or change it to running between assignments.
	for (const animation of entry.controlled) if (!result.includes(animation)) entry.controlled.delete(animation);
	return result;
}

/**
 * Restarts the animations declared paused, including those already playing.
 * @param element The renderable wic-show receiving the assignment.
 * @param entry The element's record of CSS animations WIC controls.
 */
export function restartCssAnimations(element: Element, entry: ShowCssAnimations): void {
	for (const animation of discoverAnimations(element, entry)) {
		try {
			animation.currentTime = 0;
			animation.play();
			entry.controlled.add(animation);
		} catch {
			// A page may change or cancel an animation while an assignment is being applied.
			entry.controlled.delete(animation);
		}
	}
}

/**
 * Captures playback before WIC withdraws a renderable copy.
 * @param element The outgoing wic-show.
 * @param entry The element's animation handles and their declaration positions.
 * @returns The names, times and play states of animations WIC still controls, in order within each name.
 */
export function captureCssPlayback(element: Element, entry: ShowCssAnimations): SavedPlayback[] {
	const saved: SavedPlayback[] = [];
	for (const animation of discoverAnimations(element, entry)) {
		if (!entry.controlled.has(animation) || animation.playState === 'idle') continue;
		saved.push({ name: animation.animationName, currentTime: animation.currentTime, playState: animation.playState });
	}
	return saved;
}

/**
 * Matches the previous copy's playback to the replacement's own CSS declarations.
 * @param element The mounted, renderable replacement wic-show.
 * @param entry The replacement's record of CSS animations WIC controls.
 * @param saved Playback captured from the outgoing wic-show, in order within each name.
 */
export function restoreCssPlayback(element: Element, entry: ShowCssAnimations, saved: readonly SavedPlayback[]): void {
	const available = discoverAnimations(element, entry);
	for (const previous of saved) {
		const index = available.findIndex(animation => animation.animationName === previous.name);
		if (index < 0) continue;
		const animation = available.splice(index, 1)[0]!;
		try {
			if (previous.currentTime !== null) animation.currentTime = previous.currentTime;
			if (previous.playState === 'running') animation.play();
			else if (previous.playState === 'finished') animation.finish();
			else animation.pause();
			entry.controlled.add(animation);
		} catch {
			// Changed CSS may no longer support the old animation's time or timeline.
		}
	}
}

/**
 * Returns controlled animations to their paused start when the paired wic-roll supplies a saved result or no result.
 * @param element The original or copied wic-show whose playback must stop.
 * @param entry The element's record of CSS animations WIC controls.
 */
export function resetCssAnimations(element: Element, entry: ShowCssAnimations): void {
	discoverAnimations(element, entry);
	for (const animation of entry.controlled) {
		try {
			if (animation.playState !== 'idle') {
				animation.pause();
				animation.currentTime = 0;
			}
		} catch {
			entry.controlled.delete(animation);
		}
	}
}
