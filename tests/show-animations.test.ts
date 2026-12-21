import { describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import {
	captureShowAnimation, clearShowAnimation, createShowAnimationState, playPendingShowAnimations, playShowAnimation,
	removeShowAnimation, restoreShowAnimation, showAnimationProperties,
} from '../src/show-animations.ts';

class FakeEffect {
	readonly target: FakeElement;
	readonly pseudoElement: string | null;
	frames: Keyframe[] = [];

	constructor(target: FakeElement, pseudoElement: string | null = null) {
		this.target = target;
		this.pseudoElement = pseudoElement;
	}

	setKeyframes(frames: Keyframe[]): void { this.frames = frames; }
}

class FakeAnimation {
	readonly effect: FakeEffect;
	currentTime: number | null = 0;
	playState: AnimationPlayState = 'paused';
	plays = 0;
	canceled = false;

	constructor(target: FakeElement, pseudoElement?: string) { this.effect = new FakeEffect(target, pseudoElement); }
	play(): void { this.plays++; this.playState = 'running'; }
	pause(): void { this.playState = 'paused'; }
	cancel(): void { this.canceled = true; this.playState = 'idle'; }
}

class FakeCssAnimation extends FakeAnimation {
	readonly animationName: string;
	constructor(target: FakeElement, name = 'pop', pseudoElement?: string) {
		super(target, pseudoElement);
		this.animationName = name;
	}
}

class FakeElement {
	readonly ownerDocument = { defaultView: {
		CSSAnimation: FakeCssAnimation,
		CSS: { escape: (name: string) => name },
		getComputedStyle: (element: FakeElement) => ({ display: element.display }),
	} };
	readonly animations: FakeAnimation[] = [];
	readonly cssNames: string[] = [];
	readonly cssPlayStates: string[] = [];
	parentElement: FakeElement | null = null;
	isConnected = true;
	display = 'block';
	carrier?: FakeAnimation;

	getRootNode(): object { return {}; }
	computedStyleMap() {
		return { getAll: (name: string) => name === 'animation-name' ? this.cssNames : this.cssPlayStates };
	}
	getAnimations(): FakeAnimation[] {
		// A completed animation without fill is no longer returned by the browser.
		return this.animations.filter(animation => animation.playState !== 'finished' && animation.playState !== 'idle');
	}
	animate(frames: Keyframe[]): FakeAnimation {
		this.carrier = new FakeAnimation(this);
		this.carrier.effect.setKeyframes(frames);
		this.animations.push(this.carrier);
		return this.carrier;
	}
	addCssAnimation(name?: string, pseudoElement?: string): FakeCssAnimation {
		const animation = new FakeCssAnimation(this, name, pseudoElement);
		this.animations.push(animation);
		if (!pseudoElement) {
			this.cssNames.push(animation.animationName);
			this.cssPlayStates.push('paused');
		}
		return animation;
	}
	asElement(): Element { return this as unknown as Element; }
}

describe('show animation properties', () => {
	test('serializes typed values and CSS strings', () => {
		expect(showAnimationProperties(10, '')).toEqual({
			'--wic-previous-text': '"10"', '--wic-current-text': '""',
			'--wic-previous-number': '10', '--wic-current-number': '0',
		});
		expect(showAnimationProperties('a\n"\\b', Infinity)).toEqual({
			'--wic-previous-text': '"a\\a \\"\\\\b"', '--wic-current-text': '"Infinity"',
			'--wic-previous-number': '0', '--wic-current-number': '2147483647',
		});
		expect(showAnimationProperties(-Infinity, NaN)).toEqual({
			'--wic-previous-text': '"-Infinity"', '--wic-current-text': '"NaN"',
			'--wic-previous-number': '-2147483648', '--wic-current-number': '0',
		});
		expect(showAnimationProperties(true, -1.25)['--wic-previous-number']).toBe('0');
		expect(showAnimationProperties(true, -1.25)['--wic-current-number']).toBe('-1.25');
	});
});

describe('show playback', () => {
	test('restarts its paused CSS animations while leaving other animations alone', () => {
		const state = createShowAnimationState();
		const show = new FakeElement();
		const paused = show.addCssAnimation('same');
		const running = show.addCssAnimation('same');
		show.cssPlayStates[1] = 'running';
		running.play();
		const pseudo = show.addCssAnimation('pseudo', '::before');
		const properties = showAnimationProperties(4, 4);

		playShowAnimation(state, show.asElement(), properties);
		const carrier = show.carrier!;
		expect(paused.plays).toBe(1);
		expect(running.plays).toBe(1);
		expect(pseudo.plays).toBe(0);
		expect(carrier.effect.frames[0]).toEqual({ ...properties });

		playShowAnimation(state, show.asElement(), properties);
		expect(show.carrier).toBe(carrier);
		expect(paused.plays).toBe(2);
		paused.playState = 'finished';
		paused.currentTime = 100;
		playShowAnimation(state, show.asElement(), properties);
		expect(paused.plays).toBe(3);
		expect(paused.currentTime).toBe(0);
		expect(running.plays).toBe(1);
	});

	test('follows changing authored play states including a completed animation with the same name', () => {
		const state = createShowAnimationState();
		const show = new FakeElement();
		const first = show.addCssAnimation('same');
		const second = show.addCssAnimation('same');
		show.cssPlayStates[1] = 'running';
		second.play();
		const properties = showAnimationProperties(1, 2);
		playShowAnimation(state, show.asElement(), properties);
		first.playState = 'finished';
		first.currentTime = 100;
		second.pause();
		show.cssPlayStates.splice(0, 2, 'running', 'paused');

		playShowAnimation(state, show.asElement(), properties);
		expect(first.plays).toBe(1);
		expect(first.currentTime).toBe(100);
		expect(second.plays).toBe(2);
		expect(second.currentTime).toBe(0);
	});

	test('queues only the latest hidden assignment and starts it when rendered', () => {
		const state = createShowAnimationState();
		const show = new FakeElement();
		const parent = new FakeElement();
		show.parentElement = parent;
		parent.display = 'none';
		const animation = show.addCssAnimation();
		playShowAnimation(state, show.asElement(), showAnimationProperties(1, 2));
		playShowAnimation(state, show.asElement(), showAnimationProperties(2, 3));
		expect(animation.plays).toBe(0);
		expect(state.pending.has(show.asElement())).toBe(true);
		expect(show.carrier?.effect.frames[0]).toEqual({ ...showAnimationProperties(2, 3) });

		parent.display = 'block';
		playPendingShowAnimations(state);
		expect(animation.plays).toBe(1);
		expect(animation.currentTime).toBe(0);
		expect(state.pending.size).toBe(0);
	});

	test('does not retain a visible element without paused CSS animations', () => {
		const state = createShowAnimationState();
		const show = new FakeElement();
		playShowAnimation(state, show.asElement(), showAnimationProperties(1, 2));
		expect(state.pending.size).toBe(0);
	});

	test('restores a replaced copy at its former time and seeds new copies without playback', () => {
		const state = createShowAnimationState();
		const source = new FakeElement();
		const oldAnimation = source.addCssAnimation();
		const properties = showAnimationProperties(10, 14);
		playShowAnimation(state, source.asElement(), properties);
		oldAnimation.currentTime = 35;
		const snapshot = captureShowAnimation(state, source.asElement())!;
		removeShowAnimation(state, source.asElement());
		expect(oldAnimation.canceled).toBe(true);

		const replacement = new FakeElement();
		const resumed = replacement.addCssAnimation();
		restoreShowAnimation(state, replacement.asElement(), snapshot, true);
		expect(resumed.plays).toBe(1);
		expect(resumed.currentTime).toBe(35);
		expect(replacement.carrier?.effect.frames[0]).toEqual({ ...properties });

		const newCopy = new FakeElement();
		const notPlayed = newCopy.addCssAnimation();
		restoreShowAnimation(state, newCopy.asElement(), snapshot, false);
		expect(notPlayed.plays).toBe(0);
		expect(newCopy.carrier?.effect.frames[0]).toEqual({ ...showAnimationProperties(14, 14) });
	});

	test('retains pending playback through a detached copy replacement', () => {
		const state = createShowAnimationState();
		const source = new FakeElement();
		source.isConnected = false;
		playShowAnimation(state, source.asElement(), showAnimationProperties(1, 2));
		const snapshot = captureShowAnimation(state, source.asElement())!;
		removeShowAnimation(state, source.asElement());
		const replacement = new FakeElement();
		replacement.isConnected = false;
		const animation = replacement.addCssAnimation();
		restoreShowAnimation(state, replacement.asElement(), snapshot, true);
		playPendingShowAnimations(state);
		expect(animation.plays).toBe(0);
		replacement.isConnected = true;
		playPendingShowAnimations(state);
		expect(animation.plays).toBe(1);
	});

	test('clears values and stops playback, then permits another assignment', () => {
		const state = createShowAnimationState();
		const show = new FakeElement();
		const animation = show.addCssAnimation();
		playShowAnimation(state, show.asElement(), showAnimationProperties(1, 2));
		const carrier = show.carrier!;
		clearShowAnimation(state, show.asElement());
		expect(carrier.canceled).toBe(true);
		expect(animation.playState).toBe('paused');
		expect(animation.currentTime).toBe(0);
		expect(captureShowAnimation(state, show.asElement())).toBeUndefined();
		playShowAnimation(state, show.asElement(), showAnimationProperties(2, 3));
		expect(animation.plays).toBe(2);
	});

	test('handles cancellation of the held properties effect in the source test DOM', async () => {
		const window = new Window();
		try {
			const document = window.document as unknown as Document;
			const show = document.createElement('wic-show');
			document.body.append(show);
			const state = createShowAnimationState();
			playShowAnimation(state, show, showAnimationProperties(1, 2));
			clearShowAnimation(state, show);
			removeShowAnimation(state, show);
			expect(captureShowAnimation(state, show)).toBeUndefined();
		} finally {
			await window.happyDOM.close();
		}
	});
});
