import { expect, test } from 'bun:test';
import { restartCssAnimations, type ShowCssAnimations } from '../src/show-css-animations.ts';
import { FakeElement } from './fixtures/show-animations.ts';

test('restarts its paused CSS animations while leaving other animations alone', () => {
	const entry: ShowCssAnimations = { controlled: new Set() };
	const show = new FakeElement();
	const paused = show.addCssAnimation('same');
	const running = show.addCssAnimation('same');
	show.cssPlayStates[1] = 'running';
	running.play();
	const pseudo = show.addCssAnimation('pseudo', '::before');

	restartCssAnimations(show.asElement(), entry);
	expect(paused.plays).toBe(1);
	expect(running.plays).toBe(1);
	expect(pseudo.plays).toBe(0);

	restartCssAnimations(show.asElement(), entry);
	expect(paused.plays).toBe(2);
	paused.playState = 'finished';
	paused.currentTime = 100;
	restartCssAnimations(show.asElement(), entry);
	expect(paused.plays).toBe(3);
	expect(paused.currentTime).toBe(0);
	expect(running.plays).toBe(1);
});

test('follows changing authored play states including a completed animation with the same name', () => {
	const entry: ShowCssAnimations = { controlled: new Set() };
	const show = new FakeElement();
	const first = show.addCssAnimation('same');
	const second = show.addCssAnimation('same');
	show.cssPlayStates[1] = 'running';
	second.play();
	restartCssAnimations(show.asElement(), entry);
	first.playState = 'finished';
	first.currentTime = 100;
	second.pause();
	show.cssPlayStates.splice(0, 2, 'running', 'paused');

	restartCssAnimations(show.asElement(), entry);
	expect(first.plays).toBe(1);
	expect(first.currentTime).toBe(100);
	expect(second.plays).toBe(2);
	expect(second.currentTime).toBe(0);
});
