import { describe, expect, test } from 'bun:test';
import {
	captureShowAnimation, playShowAnimation, removeShowAnimation, restoreShowAnimation,
	stopShowAnimation, type ShowAnimationState,
} from '../src/show-animations.ts';
import { FakeElement } from './fixtures/show-animations.ts';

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
		playShowAnimation(state, show.asElement());
		playShowAnimation(state, show.asElement());
		expect(animation.plays).toBe(0);

		show.isConnected = true;
		parent.display = show.display = 'block';
		playShowAnimation(state, show.asElement());
		expect(animation.plays).toBe(1);
	});

	test('restores a replaced copy at its former time without restarting playback', () => {
		const state: ShowAnimationState = new WeakMap();
		const source = new FakeElement();
		const oldAnimation = source.addCssAnimation();
		playShowAnimation(state, source.asElement());
		oldAnimation.currentTime = 35;
		const snapshot = captureShowAnimation(state, source.asElement())!;
		removeShowAnimation(state, source.asElement());
		expect(oldAnimation.canceled).toBe(true);

		const replacement = new FakeElement();
		const resumed = replacement.addCssAnimation();
		if (snapshot) restoreShowAnimation(state, replacement.asElement(), snapshot);
		expect(resumed.plays).toBe(1);
		expect(resumed.currentTime).toBe(35);
	});

	test.each(['source', 'replacement'])('does not transfer playback across a hidden %s', hidden => {
		const state: ShowAnimationState = new WeakMap();
		const source = new FakeElement();
		const playing = source.addCssAnimation();
		playShowAnimation(state, source.asElement());
		playing.currentTime = 35;
		if (hidden === 'source') source.display = 'none';
		const snapshot = captureShowAnimation(state, source.asElement())!;
		const replacement = new FakeElement();
		if (hidden === 'replacement') replacement.display = 'none';
		const animation = replacement.addCssAnimation();
		if (snapshot) restoreShowAnimation(state, replacement.asElement(), snapshot);
		expect(animation.plays).toBe(0);
		expect(animation.currentTime).toBe(0);
	});

	test('stops only WIC playback for a saved result', () => {
		const state: ShowAnimationState = new WeakMap();
		const show = new FakeElement();
		const animation = show.addCssAnimation();
		const other = show.addCssAnimation('running');
		show.cssPlayStates[1] = 'running';
		other.play();
		playShowAnimation(state, show.asElement());
		animation.currentTime = other.currentTime = 35;

		stopShowAnimation(state, show.asElement());
		expect(animation.plays).toBe(1);
		expect(animation.playState).toBe('paused');
		expect(animation.currentTime).toBe(0);
		expect(other.playState).toBe('running');
		expect(other.currentTime).toBe(35);

		playShowAnimation(state, show.asElement());
		expect(animation.plays).toBe(2);
		expect(animation.playState).toBe('running');
	});

	test('stops playback, then permits another assignment', () => {
		const state: ShowAnimationState = new WeakMap();
		const show = new FakeElement();
		const animation = show.addCssAnimation();
		playShowAnimation(state, show.asElement());
		stopShowAnimation(state, show.asElement());
		expect(animation.playState).toBe('paused');
		expect(animation.currentTime).toBe(0);
		expect(captureShowAnimation(state, show.asElement())?.[0]?.playState).toBe('paused');
		playShowAnimation(state, show.asElement());
		expect(animation.plays).toBe(2);
	});
});
