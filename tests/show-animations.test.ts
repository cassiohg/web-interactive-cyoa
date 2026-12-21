import { describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import {
	captureShowAnimation, playShowAnimation, removeShowAnimation, restoreShowAnimation, showAnimationProperties,
	stopShowAnimation, type ShowAnimationState,
} from '../src/show-animations.ts';
import { FakeElement } from './fixtures/show-animations.ts';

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
	test.each(['self', 'ancestor', 'detached'])('updates a non-renderable display silently (%s)', hidden => {
		const state: ShowAnimationState = new WeakMap();
		const show = new FakeElement();
		const parent = new FakeElement();
		show.parentElement = parent;
		if (hidden === 'self') show.display = 'none';
		if (hidden === 'ancestor') parent.display = 'none';
		if (hidden === 'detached') show.isConnected = false;
		const animation = show.addCssAnimation();
		playShowAnimation(state, show.asElement(), showAnimationProperties(1, 2));
		const carrier = show.carrier!;
		playShowAnimation(state, show.asElement(), showAnimationProperties(2, 3));
		expect(animation.plays).toBe(0);
		expect(show.carrier).toBe(carrier);
		expect(carrier.effect.frames[0]).toEqual({ ...showAnimationProperties(2, 3) });

		show.isConnected = true;
		parent.display = show.display = 'block';
		playShowAnimation(state, show.asElement(), showAnimationProperties(3, 4));
		expect(animation.plays).toBe(1);
		expect(carrier.effect.frames[0]).toEqual({ ...showAnimationProperties(3, 4) });
	});

	test('restores a replaced copy at its former time and seeds new copies without playback', () => {
		const state: ShowAnimationState = new WeakMap();
		const source = new FakeElement();
		const oldAnimation = source.addCssAnimation();
		const properties = showAnimationProperties(10, 14);
		playShowAnimation(state, source.asElement(), properties);
		oldAnimation.currentTime = 35;
		const snapshot = captureShowAnimation(state, source.asElement())!;
		const initial = captureShowAnimation(state, source.asElement(), true)!;
		removeShowAnimation(state, source.asElement());
		expect(oldAnimation.canceled).toBe(true);

		const replacement = new FakeElement();
		const resumed = replacement.addCssAnimation();
		restoreShowAnimation(state, replacement.asElement(), snapshot);
		expect(resumed.plays).toBe(1);
		expect(resumed.currentTime).toBe(35);
		expect(replacement.carrier?.effect.frames[0]).toEqual({ ...properties });

		const newCopy = new FakeElement();
		const notPlayed = newCopy.addCssAnimation();
		restoreShowAnimation(state, newCopy.asElement(), initial);
		expect(notPlayed.plays).toBe(0);
		expect(newCopy.carrier?.effect.frames[0]).toEqual({ ...showAnimationProperties(14, 14) });
	});

	test.each(['source', 'replacement'])('does not transfer playback across a hidden %s', hidden => {
		const state: ShowAnimationState = new WeakMap();
		const source = new FakeElement();
		const playing = source.addCssAnimation();
		playShowAnimation(state, source.asElement(), showAnimationProperties(1, 2));
		playing.currentTime = 35;
		if (hidden === 'source') source.display = 'none';
		const snapshot = captureShowAnimation(state, source.asElement())!;
		const replacement = new FakeElement();
		if (hidden === 'replacement') replacement.display = 'none';
		const animation = replacement.addCssAnimation();
		restoreShowAnimation(state, replacement.asElement(), snapshot);
		expect(animation.plays).toBe(0);
		expect(animation.currentTime).toBe(0);
	});

	test('stops only WIC playback for a saved result and keeps the new properties until the next assignment', () => {
		const state: ShowAnimationState = new WeakMap();
		const show = new FakeElement();
		const animation = show.addCssAnimation();
		const other = show.addCssAnimation('running');
		show.cssPlayStates[1] = 'running';
		other.play();
		playShowAnimation(state, show.asElement(), showAnimationProperties(3, 6));
		animation.currentTime = other.currentTime = 35;

		const saved = showAnimationProperties(6, 3);
		stopShowAnimation(state, show.asElement(), saved);
		expect(animation.plays).toBe(1);
		expect(animation.playState).toBe('paused');
		expect(animation.currentTime).toBe(0);
		expect(other.playState).toBe('running');
		expect(other.currentTime).toBe(35);
		expect(show.carrier?.effect.frames[0]).toEqual({ ...saved });

		playShowAnimation(state, show.asElement(), showAnimationProperties(3, 4));
		expect(animation.plays).toBe(2);
		expect(animation.playState).toBe('running');
	});

	test('clears values and stops playback, then permits another assignment', () => {
		const state: ShowAnimationState = new WeakMap();
		const show = new FakeElement();
		const animation = show.addCssAnimation();
		playShowAnimation(state, show.asElement(), showAnimationProperties(1, 2));
		const carrier = show.carrier!;
		stopShowAnimation(state, show.asElement(), null);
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
			const state: ShowAnimationState = new WeakMap();
			playShowAnimation(state, show, showAnimationProperties(1, 2));
			stopShowAnimation(state, show, null);
			removeShowAnimation(state, show);
			expect(captureShowAnimation(state, show)).toBeUndefined();
		} finally {
			await window.happyDOM.close();
		}
	});
});
