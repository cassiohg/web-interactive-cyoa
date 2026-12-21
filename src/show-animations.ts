import type { ExpressionValue } from './expression-evaluation';

/** Values supplied to the designer's CSS for one displayed assignment. */
export interface ShowAnimationProperties {
	readonly '--wic-previous-text': string;
	readonly '--wic-current-text': string;
	readonly '--wic-previous-number': string;
	readonly '--wic-current-number': string;
}

interface SavedPlayback {
	readonly name: string;
	readonly currentTime: CSSNumberish | null;
	readonly playState: AnimationPlayState;
}

type PendingPlayback = { readonly kind: 'play' } | {
	readonly kind: 'restore';
	readonly animations: readonly SavedPlayback[];
};

interface ShowAnimationEntry {
	properties?: ShowAnimationProperties;
	carrier?: Animation;
	readonly controlled: Set<CSSAnimation>;
	/** Declaration order within each CSS animation name, including finished animations omitted by getAnimations. */
	animationSlots?: ReadonlyMap<string, readonly (CSSAnimation | undefined)[]>;
	pending?: PendingPlayback;
}

/** Animation resources and pending playback for one WIC lifetime. */
export interface ShowAnimationState {
	readonly entries: WeakMap<Element, ShowAnimationEntry>;
	readonly supplied: Set<Element>;
	readonly pending: Set<Element>;
	cancelPendingFrame?: () => void;
}

const snapshotData: unique symbol = Symbol('show animation snapshot');

/** A display's animation state, kept opaque to copy renderers. */
export interface ShowAnimationSnapshot {
	readonly [snapshotData]: {
		readonly properties: ShowAnimationProperties;
		readonly pending?: PendingPlayback;
		readonly animations: readonly SavedPlayback[];
	};
}

export function createShowAnimationState(): ShowAnimationState {
	return { entries: new WeakMap(), supplied: new Set(), pending: new Set() };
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

/** Converts the typed values to the four CSS values for one assignment. */
export function showAnimationProperties(previous: ExpressionValue, current: ExpressionValue): ShowAnimationProperties {
	return {
		'--wic-previous-text': cssString(String(previous)),
		'--wic-current-text': cssString(String(current)),
		'--wic-previous-number': cssNumber(previous),
		'--wic-current-number': cssNumber(current),
	};
}

function entryFor(state: ShowAnimationState, element: Element): ShowAnimationEntry {
	let entry = state.entries.get(element);
	if (!entry) {
		entry = { controlled: new Set() };
		state.entries.set(element, entry);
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

function supportsCssAnimations(element: Element): boolean {
	return typeof element.getAnimations === 'function' &&
		typeof element.ownerDocument.defaultView?.CSSAnimation === 'function';
}

/** Walks the ancestry that can hide a display, including slots and shadow hosts. */
function displayParent(element: Element): Element | null {
	const parent = element.assignedSlot ?? element.parentElement;
	if (parent) return parent;
	const root = element.getRootNode();
	return 'host' in root ? (root as ShadowRoot).host : null;
}

/** CSS animations are not generated in disconnected or display:none subtrees. */
function isRenderable(element: Element): boolean {
	if (!element.isConnected) return false;
	const view = element.ownerDocument.defaultView;
	if (!view || typeof view.getComputedStyle !== 'function') return true;
	for (let current: Element | null = element; current; current = displayParent(current)) {
		if (view.getComputedStyle(current).display === 'none') return false;
	}
	return true;
}

/** WIC visibility and attachment changes already trigger the shared display pass. */
function needsFrameCheck(element: Element): boolean {
	if (!element.isConnected) return false;
	for (let current: Element | null = element; current; current = displayParent(current)) {
		// WIC hides a subtree with an inline important display override, including in nested copies.
		const style = (current as HTMLElement).style;
		if (style?.getPropertyValue('display') === 'none' && style.getPropertyPriority('display') === 'important') {
			return false;
		}
	}
	return true;
}

/** Finds CSS animations on this element alone, not descendants or pseudo-elements. */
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

	// A completed animation without fill may disappear from getAnimations while its CSS declaration is still active.
	// Merge those handles using the last known positions and preserve the live handles' order.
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
		// Prefer the prior position, then a slot matching the browser's initial paused state.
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
function discoverAnimations(element: Element, entry: ShowAnimationEntry): CSSAnimation[] {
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
		const available = new Map<string, CSSAnimation[]>();
		for (const animation of current) {
			const name = view.CSS.escape(animation.animationName);
			let animations = available.get(name);
			if (!animations) available.set(name, animations = []);
			animations.push(animation);
		}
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

function setPending(
	state: ShowAnimationState, element: Element, entry: ShowAnimationEntry, pending?: PendingPlayback,
): void {
	entry.pending = pending;
	if (pending) state.pending.add(element);
	else state.pending.delete(element);
}

function restartAnimations(element: Element, entry: ShowAnimationEntry): void {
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

function resumeAnimations(element: Element, entry: ShowAnimationEntry, saved: readonly SavedPlayback[]): void {
	const available = discoverAnimations(element, entry);
	for (const previous of saved) {
		const index = available.findIndex(animation => animation.animationName === previous.name);
		if (index < 0) continue;
		const animation = available.splice(index, 1)[0]!;
		try {
			if (previous.currentTime !== null) animation.currentTime = previous.currentTime;
			if (previous.playState === 'running') animation.play();
			else animation.pause();
			entry.controlled.add(animation);
		} catch {
			// Changed CSS may no longer support the old animation's time or timeline.
		}
	}
}

function applyPending(state: ShowAnimationState, element: Element, entry: ShowAnimationEntry): void {
	const pending = entry.pending;
	if (!pending) return;
	if (!supportsCssAnimations(element)) {
		setPending(state, element, entry);
		return;
	}
	if (!isRenderable(element)) return;
	setPending(state, element, entry);
	if (pending.kind === 'play') restartAnimations(element, entry);
	else resumeAnimations(element, entry, pending.animations);
}

/** Supplies a new assignment and starts or queues the display's own paused CSS animations. */
export function playShowAnimation(state: ShowAnimationState, element: Element, properties: ShowAnimationProperties): void {
	const entry = entryFor(state, element);
	applyProperties(element, entry, properties);
	state.supplied.add(element);
	setPending(state, element, entry, { kind: 'play' });
	applyPending(state, element, entry);
}

/** Removes values and stops playback when a paired roll has no considered result. */
export function clearShowAnimation(state: ShowAnimationState, element: Element): void {
	const entry = state.entries.get(element);
	if (!entry) return;
	setPending(state, element, entry);
	cancelAnimation(entry.carrier);
	entry.carrier = undefined;
	entry.properties = undefined;
	state.supplied.delete(element);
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

/** Releases all animation resources when WIC disposes a display. */
export function removeShowAnimation(state: ShowAnimationState, element: Element): void {
	const entry = state.entries.get(element);
	if (!entry) return;
	setPending(state, element, entry);
	state.supplied.delete(element);
	cancelAnimation(entry.carrier);
	for (const animation of entry.controlled) cancelAnimation(animation);
	state.entries.delete(element);
}

/** Captures the properties and current playback before a display copy is replaced. */
export function captureShowAnimation(state: ShowAnimationState, element: Element): ShowAnimationSnapshot | undefined {
	const entry = state.entries.get(element);
	if (!entry?.properties) return;
	const controlled = discoverAnimations(element, entry).filter(animation => entry.controlled.has(animation));
	const animations = controlled.map(animation => ({
		name: animation.animationName, currentTime: animation.currentTime, playState: animation.playState,
	})).filter(animation => animation.playState !== 'idle');
	return { [snapshotData]: { properties: entry.properties, pending: entry.pending, animations } };
}

/** Preserves already started playback before WIC's display override cancels CSS animations in a subtree. */
export function preserveShowPlayback(state: ShowAnimationState, root: Element): void {
	for (const element of state.supplied) {
		if (!root.contains(element)) continue;
		const entry = state.entries.get(element)!;
		// A pending assignment already has its own playback rule. Keep its latest values for the reveal.
		if (entry.pending) continue;
		const saved = captureShowAnimation(state, element)?.[snapshotData];
		if (saved?.animations.length) setPending(state, element, entry, { kind: 'restore', animations: saved.animations });
	}
}

/** Restores a replaced copy, or supplies a newly created copy's current value without playback. */
export function restoreShowAnimation(
	state: ShowAnimationState, element: Element, snapshot: ShowAnimationSnapshot, continuePlayback: boolean,
): void {
	const entry = entryFor(state, element);
	const saved = snapshot[snapshotData];
	const properties = saved.properties;
	// A new copy has no preceding displayed value. Both endpoints must show its current value at the paused frame.
	applyProperties(element, entry, continuePlayback ? properties : {
		...properties,
		'--wic-previous-text': properties['--wic-current-text'],
		'--wic-previous-number': properties['--wic-current-number'],
	});
	state.supplied.add(element);
	let pending: PendingPlayback | undefined;
	if (continuePlayback) {
		pending = saved.pending;
		if (!pending && saved.animations.length) pending = { kind: 'restore', animations: saved.animations };
	}
	setPending(state, element, entry, pending);
	applyPending(state, element, entry);
}

/** Retries pending playback, restricting frame checks to visibility changes CSS can cause without a DOM mutation. */
function retryPendingShows(state: ShowAnimationState, frameOnly: boolean): void {
	for (const element of state.pending) {
		if (frameOnly && !needsFrameCheck(element)) continue;
		const entry = state.entries.get(element);
		if (entry) applyPending(state, element, entry);
		else state.pending.delete(element);
	}

	// A stylesheet edit, media query or CSS state can reveal a display without a MutationObserver record.
	// One frame callback serves all such pending displays. Detached and WIC-hidden subtrees need no polling.
	if (state.cancelPendingFrame) return;
	for (const element of state.pending) {
		const view = element.ownerDocument.defaultView;
		if (!view?.requestAnimationFrame || !needsFrameCheck(element)) continue;
		const frame = view.requestAnimationFrame(() => {
			state.cancelPendingFrame = undefined;
			retryPendingShows(state, true);
		});
		state.cancelPendingFrame = () => view.cancelAnimationFrame(frame);
		break;
	}
}

/** Retries hidden and detached displays after the shared display pass changes visibility or attachment. */
export function playPendingShowAnimations(state: ShowAnimationState): void {
	retryPendingShows(state, false);
}
