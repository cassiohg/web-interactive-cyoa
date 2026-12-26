import type { Page } from 'playwright';
import { expect, test } from 'bun:test';
import { browserFixture, monitor, hash, compare } from '../fixtures/browser';
declare global {
	interface Window {
		nextCandidate?: number;
		detachedShow: HTMLElement;
		testMixedAnimations: CSSAnimation[];
	}
}
const fixture = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>WIC show check</title>
<link rel="icon" href="data:,"><script defer src="/wic.min.js"></script>
<style>
  wic-show.pulse { display: inline-block; animation: pulse 12s linear paused; }
  wic-show.mixed-state { animation: pulse 12s linear paused, pulse 12s linear running; }
  wic-show.mixed-state.swapped { animation-play-state: running, paused; }
  wic-show.color-active { display: inline-block; animation: pulse 12s linear paused; }
  @keyframes pulse { from { opacity: 1 } to { opacity: .4 } }
  @property --displayed-number { syntax: '<integer>'; inherits: false; initial-value: 0; }
  wic-show.fresh-display {
    animation: count-value 12s linear paused forwards;
    counter-reset: rendered-value var(--displayed-number);
    font-size: 0;
  }
  wic-show.fresh-display::after { content: counter(rendered-value); font-size: 16px; }
  /* A newly paused animation on reveal stays in its delay and shows the underlying current number. */
  hidden-card .fresh-display { --displayed-number: var(--wic-current-number, 0); animation-delay: 1ms; }
  @keyframes count-value {
    from { --displayed-number: var(--wic-previous-number, 0); }
    to { --displayed-number: var(--wic-current-number, 0); }
  }
</style></head><body>
<style id="runtime-visibility">#css-hidden { display: none }</style>
<template id="toggle-choice"><button type="button">Toggle</button></template>
<template id="visible-card">
  <wic-show id="visible-show" for="die" class="pulse" animate></wic-show>
  <wic-show id="unrelated" expression="selected('other-gate') ? 1 : 0" class="pulse" animate></wic-show>
</template>
<template id="hidden-card">
  <wic-show id="hidden-show" for="die" class="pulse" animate></wic-show>
  <wic-show id="saved-number" for="die" class="fresh-display" animate></wic-show>
  <wic-show id="hidden-count" for="increment" class="fresh-display" animate></wic-show>
</template>
<template id="host-card">
  <wic-summary id="inner-summary" selector="#source"></wic-summary>
  <wic-picker id="inner-picker" selector="#source" repeatable>Empty</wic-picker>
</template>
<template id="clone-card"><wic-show class="pulse clone-show" expression="7" animate></wic-show></template>
<template id="fresh-card"><wic-show id="fresh-count" for="increment" class="fresh-display" animate></wic-show></template>
<template id="color-card">
  <wic-show id="color-show" expression="colorScore" colors="color-active: colorScore > 0" animate></wic-show>
</template>
<template id="summary-clone"><wic-summary id="late-summary" selector="#fresh-source"></wic-summary></template>
<template id="private-card" selectable>
  <wic-roll id="private-die" animate min="4" max="5" link="private-team">Private die</wic-roll>
  <wic-show id="private-show" for="private-die" class="pulse" animate></wic-show>
</template>

<toggle-choice id="other-gate" selectable></toggle-choice>
<toggle-choice id="hide-roll" selectable></toggle-choice>
<toggle-choice id="reduce-roll" selectable></toggle-choice>
<toggle-choice id="failure" selectable></toggle-choice>
<toggle-choice id="recovery" selectable></toggle-choice>
<toggle-choice id="typed-switch" selectable></toggle-choice>
<wic-roll id="die" min="4" max="5" limit="selected('hide-roll') ? 0 : selected('reduce-roll') ? 2 : 3">Roll</wic-roll>
<wic-reroll id="reroll" for="die">Re-roll</wic-reroll>
<wic-show id="reroll-count" for="reroll" class="pulse" animate></wic-show>
<wic-increment id="increment">Add</wic-increment>
<wic-show id="increment-count" for="increment" class="pulse" animate></wic-show>
<wic-increment id="color-increment" contributions="colorScore += 1">Add color</wic-increment>
<color-card id="color-source" force-select="true"></color-card>
<wic-summary id="color-summary" selector="#color-source"></wic-summary>
<wic-increment id="mixed-increment">Add mixed</wic-increment>
<wic-show id="mixed-show" for="mixed-increment" class="mixed-state" animate></wic-show>
<wic-increment id="special-increment" contributions="special += 1">Add special</wic-increment>
<wic-show id="special-values" class="pulse" animate
  expression='special == 0 ? 5 : special == 1 ? "a\n\\"\\\\b" :
    special == 2 ? 1 / 0 : special == 3 ? -1 / 0 : special == 4 ? 0 / 0 : -1.25'></wic-show>
<wic-increment id="hidden-increment">Add hidden</wic-increment>
<section id="css-hidden"><wic-show id="css-show" for="hidden-increment" class="pulse" animate></wic-show></section>
<wic-roll id="float-die" min="0" max="1" float>Float</wic-roll>
<wic-show id="float-show" for="float-die" class="pulse" animate></wic-show>
<wic-roll id="integer-alone" min="4" max="5" limit="1">Unpaired integer</wic-roll>
<wic-roll id="float-alone" min="0" max="1" float limit="1">Unpaired float</wic-roll>
<visible-card id="source" force-select="true"></visible-card>
<hidden-card id="hidden-source" selectable></hidden-card>
<host-card id="host" force-select="true"></host-card>
<fresh-card id="fresh-source" force-select="true"></fresh-card>
<wic-summary id="summary" selector="#source, #hidden-source"></wic-summary>
<wic-summary id="outer" selector="#host"></wic-summary>
<wic-picker id="slot" selector="#source">Empty</wic-picker>
<wic-picker id="private-picker" template="private-card" independent>Empty</wic-picker>
<wic-picker id="fresh-picker" selector="#fresh-source">Empty</wic-picker>
<wic-roll id="private-trigger" min="4" max="5" link="private-team">Linked roll</wic-roll>
<wic-show id="expression" class="pulse" animate
  expression="selected('recovery') ? 14 : selected('failure') ? selected('missing') : 10"></wic-show>
<wic-show id="typed" class="pulse" animate expression="selected('typed-switch') ? '10' : 10"></wic-show>
<wic-show id="unchanged" class="pulse" animate expression="selected('other-gate') ? 7 : 7"></wic-show>
<wic-show id="resume-unchanged" class="pulse" animate expression="7"></wic-show>
<div id="clone-location"></div>
<wic-cloner id="cloner" template="clone-card" location="#clone-location">Clone</wic-cloner>
<wic-show id="clone-count" for="cloner" class="pulse" animate></wic-show>
<div id="summary-location"></div>
<wic-cloner id="summary-cloner" template="summary-clone" location="#summary-location">Create summary</wic-cloner>
</body></html>`;

const suite = browserFixture();
const { routes, expectedHash } = suite;
routes.set('/fixture.html', { type: 'text/html; charset=utf-8', body: fixture });

async function settle(page: Page) {
	await page.evaluate(() => new Promise<void>(resolve => {
		requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
	}));
}

async function click(page: Page, id: string) {
	await page.evaluate(id => {
		const element = document.getElementById(id);
		if (!element) throw new Error(`Missing click target #${id}`);
		element.click();
	}, id);
	await settle(page);
}

async function inspect(page: Page, ids: string[]) {
	return page.evaluate(ids => ids.map((id: string) => {
		const element = document.getElementById(id);
		if (!element) throw new Error(`Missing display #${id}`);
		const style = getComputedStyle(element);
		const animation = element.getAnimations().find(item => item instanceof CSSAnimation && (item.effect as KeyframeEffect)?.target === element);
		return {
			id, text: element.textContent, error: element.classList.contains('error'),
			style: element.getAttribute('style'), children: element.children.length,
			display: style.display, animation: animation ? { state: animation.playState, time: animation.currentTime } : null,
			values: ['--wic-previous-text', '--wic-current-text', '--wic-previous-number', '--wic-current-number']
				.map(name => style.getPropertyValue(name).trim()),
		};
	}), ids);
}

function values(previousText: string, currentText: string, previousNumber: number | string, currentNumber: number | string) {
	return [JSON.stringify(previousText), JSON.stringify(currentText), String(previousNumber), String(currentNumber)];
}

/** Verify the independently rendered text, CSS properties and playback state of each visible copy. */
function expectShows(
	label: string, shows: Awaited<ReturnType<typeof inspect>>, text: string, cssValues: string[], state: AnimationPlayState = 'running',
) {
	for (const show of shows) {
		const target = `${label} #${show.id}`;

		compare(target + '.text', show.text, text);
		expect(show.error, target + '.error').toBe(false);
		expect(show.style, target + '.inline style').toBeNull();
		expect(show.children, target + '.children').toBe(0);
		compare(target + '.CSS values', show.values, cssValues);
		expect(show.animation?.state, target + '.playback').toBe(state);
	}
}

// The actions share roll history and animation times, so they must run on one uninterrupted page.
async function runChecks(page: Page) {
	const rollShows = [
		'visible-show', 'summary__visible-show', 'inner-summary__visible-show',
		'outer__inner-summary__visible-show', 'slot__visible-show', 'inner-picker__visible-show',
		'outer__inner-picker__visible-show',
	];
	const unrelatedShows = [
		'unrelated', 'summary__unrelated', 'inner-summary__unrelated', 'outer__inner-summary__unrelated',
		'slot__unrelated', 'inner-picker__unrelated', 'outer__inner-picker__unrelated',
	];

	await page.waitForFunction(() => document.getElementById('outer__inner-summary__visible-show'));
	const startup = await inspect(page, ['visible-show', 'summary__visible-show', 'clone-count', 'expression', 'unchanged']);
	for (const show of startup) {

		expect(show.error, 'show.error' + ' #' + show.id).toBe(false);
		compare('show.animation?.state' + ' #' + show.id, show.animation?.state, 'paused');
		expect(show.animation?.time, show.id).toBe(0);
		for (const value of show.values) {
			compare('initialDisplaysAreSilent', value, '');
		}
	}
	compare('initial display text', startup.map(show => show.text), ['', '', '0', '10', '7']);

	await click(page, 'slot');
	await click(page, 'slot__source');
	await click(page, 'inner-picker');
	await page.waitForFunction(() => document.getElementById('outer__inner-picker__visible-show'));
	await click(page, 'other-gate');
	const unchanged = await inspect(page, ['unchanged']);
	compare('unchanged[0]?.text', unchanged[0]?.text, '7');
	compare('unchanged[0]?.animation?.state', unchanged[0]?.animation?.state, 'paused');
	compare('unchanged[0]?.animation?.time', unchanged[0]?.animation?.time, 0);
	for (const value of unchanged[0]!.values) {
		compare('unchangedExpressionDoesNotAnimate', value, '');
	}

	// Set an unrelated animation well into playback. Rebuilding copies must continue it at that position.
	await page.evaluate(ids => ids.forEach(id => {
		const element = document.getElementById(id);
		const animation = element?.getAnimations().find(item => item instanceof CSSAnimation);
		if (!animation || animation.playState !== 'running') throw new Error(`Missing running animation on #${id}`);
		animation.currentTime = 8000;
	}), unrelatedShows);
	await click(page, 'die');
	const first = await inspect(page, rollShows);
	expectShows('firstRollAnimatesOriginalAndAllVisibleCopies', first, '4', values('4', '4', 4, 4));
	for (const show of first) {
		expect(Number(show.animation?.time), show.id).toBeLessThan(4000);
	}
	const unrelated = await inspect(page, unrelatedShows);
	expectShows('unrelatedPlaybackContinuesAcrossCopyRebuild', unrelated, '1', values('0', '1', 0, 1));
	for (const show of unrelated) {
		expect(Number(show.animation?.time), show.id).toBeGreaterThanOrEqual(7500);
	}
	const hidden = await inspect(page, ['summary__hidden-show']);
	compare('hidden[0]?.text', hidden[0]?.text, '4');
	compare('hidden[0]?.animation', hidden[0]?.animation, null);
	compare('hidden[0]?.values', hidden[0]?.values, values('4', '4', 4, 4));

	await page.evaluate(ids => ids.forEach(id => {
		const element = document.getElementById(id);
		const animation = element?.getAnimations().find(item => item instanceof CSSAnimation);
		if (!animation) throw new Error(`Missing CSS animation on #${id}`);
		animation.currentTime = 8000;
	}), rollShows);
	await click(page, 'die');
	const repeated = await inspect(page, rollShows);
	expectShows('equalRollRestartsWhileInProgress', repeated, '4', values('4', '4', 4, 4));
	for (const show of repeated) {
		expect(Number(show.animation?.time), show.id).toBeLessThan(4000);
	}

	const finished = await page.evaluate(ids => ids.map(id => {
		const element = document.getElementById(id);
		const animation = element?.getAnimations().find(item => item instanceof CSSAnimation);
		if (!animation) return { id, missing: true };
		animation.finish();
		return { id, state: animation.playState, listed: element!.getAnimations().includes(animation) };
	}), rollShows);
	for (const item of finished) {
		expect(item.state, 'item').toBe('finished');
		expect(item.listed, 'item.listed').toBe(false);
	}
	await click(page, 'die');
	const replay = await inspect(page, rollShows);
	expectShows('equalRollRestartsAfterNoFillCompletion', replay, '4', values('4', '4', 4, 4));
	for (const show of replay) {
		expect(Number(show.animation?.time), show.id).toBeLessThan(4000);
	}

	// The second four is already saved. Moving back to it must stop playback even though the text stays the same.
	await click(page, 'reduce-roll');
	const equalSaved = await inspect(page, rollShows);
	expectShows('savedEqualRollStopsPlayback', equalSaved, '4', values('4', '4', 4, 4), 'paused');
	for (const show of equalSaved) {
		expect(show.animation?.time, show.id).toBe(0);
	}
	await click(page, 'reduce-roll');

	await click(page, 'hidden-source');
	const revealed = await inspect(page, ['summary__hidden-show']);
	expectShows('hiddenMirrorRevealsLatestValueSilently', revealed, '4', values('4', '4', 4, 4), 'paused');
	compare('revealed[0].animation.time', revealed[0]!.animation!.time, 0);

	// The re-roll makes the wic-roll generate a five, so returning to a saved four also rebuilds the copies.
	await page.evaluate(() => { window.nextCandidate = 1; });
	await click(page, 'reroll');
	const generated = await inspect(page, rollShows);
	expectShows('generatedRerollAnimatesFromSavedValue', generated, '5', values('4', '5', 4, 5));
	const reroll = await inspect(page, ['reroll-count']);
	expectShows('rerollSuppliesItsCount', reroll, '1', values('0', '1', 0, 1));
	await click(page, 'increment');
	const increment = await inspect(page, ['increment-count']);
	expectShows('incrementSuppliesItsCount', increment, '1', values('0', '1', 0, 1));
	await click(page, 'color-increment');
	const colors = await inspect(page, ['color-show', 'color-summary__color-show']);
	expectShows('assignmentPlaysCssAddedByReactiveColors', colors, '1', values('0', '1', 0, 1));

	// Hide one running animation and one completed count together. Chrome recreates both at their paused start.
	await page.evaluate(() => {
		const playing = document.getElementById('summary__hidden-show')!.getAnimations()
			.find(animation => animation instanceof CSSAnimation);
		if (playing?.playState !== 'running') throw new Error('Expected playback before hiding the mirror.');
		playing.currentTime = 8000;
		const show = document.getElementById('summary__hidden-count');
		show!.getAnimations().find(animation => animation instanceof CSSAnimation)!.finish();
	});
	await click(page, 'hidden-source');
	await click(page, 'hidden-source');
	const interrupted = await inspect(page, ['summary__hidden-show']);
	compare('interrupted[0]?.animation?.state', interrupted[0]?.animation?.state, 'paused');
	compare('interrupted[0].animation.time', interrupted[0]!.animation!.time, 0);
	const shownAgain = await page.evaluate(() => {
		const show = document.getElementById('summary__hidden-count');
		const style = getComputedStyle(show!);
		const animation = show!.getAnimations().find(item => item instanceof CSSAnimation);
		return { text: show!.textContent, renderedNumber: style.getPropertyValue('--displayed-number').trim(),
			previous: style.getPropertyValue('--wic-previous-number').trim(),
			current: style.getPropertyValue('--wic-current-number').trim(), state: animation?.playState };
	});
	compare('shownAgain.text', shownAgain.text, '1');
	compare('shownAgain.renderedNumber', shownAgain.renderedNumber, '1');
	compare('shownAgain.previous', shownAgain.previous, '0');
	compare('shownAgain.current', shownAgain.current, '1');
	expect(shownAgain.state, 'shownAgain.state').not.toBe('running');

	await click(page, 'hidden-increment');
	await click(page, 'hidden-increment');
	const cssHidden = await inspect(page, ['css-show']);
	await page.evaluate(() => {
		(document.querySelector<HTMLStyleElement>('#runtime-visibility')!.sheet!.cssRules[0] as CSSStyleRule).style.display = 'block';
	});
	await settle(page);
	const cssRevealed = await inspect(page, ['css-show']);
	compare('cssHidden[0]?.text', cssHidden[0]?.text, '2');
	compare('cssHidden[0]?.animation', cssHidden[0]?.animation, null);
	compare('cssHidden[0]?.values', cssHidden[0]?.values, values('1', '2', 1, 2));
	expectShows('cssomRevealShowsLatestValueSilently', cssRevealed, '2', values('1', '2', 1, 2), 'paused');
	compare('cssRevealed[0].animation.time', cssRevealed[0]!.animation!.time, 0);
	await click(page, 'hidden-increment');
	const next = await inspect(page, ['css-show']);
	expectShows('firstVisibleAssignmentUsesLastHiddenValue', next, '3', values('2', '3', 2, 3));

	// A detached display keeps its assigned text and values, with no deferred playback on reinsertion.
	await page.evaluate(() => {
		window.detachedShow = document.getElementById('css-show')!;
		window.detachedShow.remove();
	});
	await click(page, 'hidden-increment');
	await page.evaluate(() => document.getElementById('css-hidden')!.append(window.detachedShow));
	await settle(page);
	const reattached = await inspect(page, ['css-show']);
	expectShows('reattachedDisplayDoesNotResumeOrReplay', reattached, '4', values('3', '4', 3, 4), 'paused');
	compare('reattached[0].animation.time', reattached[0]!.animation!.time, 0);

	await click(page, 'reduce-roll');
	const saved = await inspect(page, [...rollShows, 'summary__hidden-show']);
	expectShows('savedRollUpdatesPropertiesWithoutPlaybackOnRebuiltCopies', saved, '4', values('5', '4', 5, 4), 'paused');
	for (const show of saved) {
		expect(show.animation?.time, show.id).toBe(0);
	}
	const counters = await page.evaluate(() => ['saved-number', 'summary__saved-number'].map(id => {
		const style = getComputedStyle(document.getElementById(id)!);
		return { id, previous: style.getPropertyValue('--wic-previous-number').trim(), counter: style.counterReset };
	}));
	for (const item of counters) {
		compare('item.previous', item.previous, '5');
		compare('item.counter', item.counter, 'rendered-value 4');
	}

	await click(page, 'hide-roll');
	const cleared = await inspect(page, [...rollShows, 'summary__hidden-show']);
	for (const show of cleared) {

		compare('show.text' + ' #' + show.id, show.text, '');
		expect(show.error, 'show.error' + ' #' + show.id).toBe(false);
		for (const value of show.values) {
			compare('noConsideredRollClearsValuesAndPlayback', value, '');
		}
		expect(show.animation?.state, 'show.animation?.state' + ' #' + show.id).not.toBe('running');
	}
	await click(page, 'hide-roll');
	const restored = await inspect(page, rollShows);
	expectShows('restoredRollAfterEmptyHistoryIsSilent', restored, '4', values('4', '4', 4, 4), 'paused');

	await click(page, 'failure');
	const failure = await inspect(page, ['expression']);
	compare('failure[0]?.text', failure[0]?.text, '');
	expect(failure[0]?.error, 'failure[0]?.error').toBe(true);
	compare('failure[0]?.animation?.state', failure[0]?.animation?.state, 'running');
	compare('failure[0]?.values', failure[0]?.values, values('10', '', 10, 0));
	await click(page, 'recovery');
	const recovery = await inspect(page, ['expression']);
	expectShows('expressionRecoveryUsesEmptyPreviousValue', recovery, '14', values('', '14', 0, 14));
	await click(page, 'typed-switch');
	const typed = await inspect(page, ['typed']);
	expectShows('equalTextStillTracksChangedValueType', typed, '10', values('10', '10', 10, 0));

	await click(page, 'cloner');
	const clone = await page.evaluate(() => {
		const element = document.querySelector('#clone-location .clone-show');
		const animation = element?.getAnimations().find(item => item instanceof CSSAnimation);
		return { text: element?.textContent, state: animation?.playState, time: animation?.currentTime,
			property: element && getComputedStyle(element).getPropertyValue('--wic-current-text').trim(),
			children: element?.children.length, style: element?.getAttribute('style') };
	});
	const cloneCount = await inspect(page, ['clone-count', 'resume-unchanged']);
	compare('clone.text', clone.text, '7');
	expect(clone.state, 'clone').toBe('paused');
	compare('clone.time', clone.time, 0);
	compare('clone.property', clone.property, '');
	compare('clone.children', clone.children, 0);
	compare('clone.style', clone.style, null);
	expectShows('newCloneStartsSilentAndExistingCountAnimates', [cloneCount[0]!], '1', values('0', '1', 0, 1));
	compare('cloneCount[1]?.animation?.state', cloneCount[1]?.animation?.state, 'paused');
	compare('cloneCount[1]?.animation?.time', cloneCount[1]?.animation?.time, 0);
	for (const value of cloneCount[1]!.values!) {
		compare('newCloneStartsSilentAndExistingCountAnimates', value, '');
	}

	await click(page, 'float-die');
	const floating = await inspect(page, ['float-show']);
	expectShows('floatRollWorksWithoutCounterOrTallies', floating, '0', values('0', '0', 0, 0));
	await click(page, 'integer-alone');
	await click(page, 'float-alone');
	const alone = await page.evaluate(() => ['integer-alone', 'float-alone'].map(id => ({
		id, locked: document.getElementById(id)!.classList.contains('locked'),
		error: document.getElementById(id)!.classList.contains('error'),
	})));
	for (const item of alone) {
		expect(item.locked, 'item.locked').toBe(true);
		expect(item.error, 'item.error').toBe(false);
	}

	await click(page, 'fresh-picker');
	await page.waitForFunction(() => document.getElementById('fresh-picker__fresh-count'));
	const fresh = await page.evaluate(() => {
		const element = document.getElementById('fresh-picker__fresh-count');
		const animation = element!.getAnimations().find(item => item instanceof CSSAnimation);
		return { text: element!.textContent,
			renderedNumber: getComputedStyle(element!).getPropertyValue('--displayed-number').trim(),
			counter: getComputedStyle(element!).counterReset,
			pseudo: getComputedStyle(element!, '::after').content, state: animation?.playState, time: animation?.currentTime };
	});
	compare('fresh.text', fresh.text, '1');
	compare('fresh.renderedNumber', fresh.renderedNumber, '1');
	compare('fresh.counter', fresh.counter, 'rendered-value 1');
	compare('fresh.pseudo', fresh.pseudo, 'counter(rendered-value)');
	expect(fresh.state, 'fresh.state').not.toBe('running');
	await click(page, 'summary-cloner');
	await page.waitForFunction(() => document.getElementById('late-summary__fresh-count'));
	const freshMirror = await page.evaluate(() => {
		const element = document.getElementById('late-summary__fresh-count');
		const animation = element!.getAnimations().find(item => item instanceof CSSAnimation);
		return { text: element!.textContent,
			renderedNumber: getComputedStyle(element!).getPropertyValue('--displayed-number').trim(),
			counter: getComputedStyle(element!).counterReset,
			pseudo: getComputedStyle(element!, '::after').content, state: animation?.playState, time: animation?.currentTime };
	});
	compare('freshMirror.text', freshMirror.text, '1');
	compare('freshMirror.renderedNumber', freshMirror.renderedNumber, '1');
	compare('freshMirror.counter', freshMirror.counter, 'rendered-value 1');
	compare('freshMirror.pseudo', freshMirror.pseudo, 'counter(rendered-value)');
	expect(freshMirror.state, 'freshMirror.state').not.toBe('running');

	await click(page, 'private-picker');
	await page.waitForFunction(() => document.getElementById('private-picker__private-show'));
	const privateBefore = await inspect(page, ['private-picker__private-show']);
	await click(page, 'private-trigger');
	const privateAfter = await inspect(page, ['private-picker__private-show']);
	compare('privateBefore[0]?.text', privateBefore[0]?.text, '');
	expect(privateBefore[0]?.error, 'privateBefore[0]?.error').toBe(false);
	expectShows('detachedPickerOriginalUpdatesVisibleCopy', privateAfter, '4', values('4', '4', 4, 4));

	// Two same-name animations exchange their authored paused/running states between assignments.
	const mixedInitial = await page.evaluate(() => {
		const element = document.getElementById('mixed-show');
		window.testMixedAnimations = element!.getAnimations().filter(item => item instanceof CSSAnimation);
		const [paused, running] = window.testMixedAnimations;
		if (!paused || !running) return { missing: true };
		running.currentTime = 8000;
		return { names: [paused.animationName, running.animationName], states: [paused.playState, running.playState] };
	});
	await click(page, 'mixed-increment');
	const mixedFirst = await page.evaluate(() => window.testMixedAnimations.map((animation: CSSAnimation) => ({
		state: animation.playState, time: animation.currentTime,
	})));
	const mixedBefore = await page.evaluate(() => {
		const element = document.getElementById('mixed-show');
		element!.classList.add('swapped');
		const authored = getComputedStyle(element!).animationPlayState;
		window.testMixedAnimations.forEach((animation: CSSAnimation) => { animation.currentTime = 8000; });
		return { authored, animations: window.testMixedAnimations.map((animation: CSSAnimation) => ({
			state: animation.playState, time: animation.currentTime,
		})) };
	});
	await click(page, 'mixed-increment');
	const mixedAfter = await page.evaluate(() => ({
		text: document.getElementById('mixed-show')!.textContent,
		authored: getComputedStyle(document.getElementById('mixed-show')!).animationPlayState,
		animations: window.testMixedAnimations.map((animation: CSSAnimation) => ({ state: animation.playState, time: animation.currentTime })),
	}));
	compare('mixedInitial.names', mixedInitial.names, ['pulse', 'pulse']);
	compare('mixedInitial.states', mixedInitial.states, ['paused', 'running']);
	compare('mixedFirst[0]?.state', mixedFirst[0]?.state, 'running');
	expect(Number(mixedFirst[0]?.time), 'mixedFirst[0]?.time').toBeLessThan(4000);
	expect(Number(mixedFirst[1]?.time), 'mixedFirst[1]?.time').toBeGreaterThanOrEqual(7500);
	compare('mixedBefore.authored', mixedBefore.authored, 'running, paused');
	compare('mixedAfter.authored', mixedAfter.authored, 'running, paused');
	compare('mixedAfter.text', mixedAfter.text, '2');
	compare('mixedAfter.animations[0]?.state', mixedAfter.animations[0]?.state, 'running');
	expect(Number(mixedAfter.animations[0]?.time), 'Number(mixedAfter.animations[0]?.time)').toBeGreaterThanOrEqual(7500);
	compare('mixedAfter.animations[1]?.state', mixedAfter.animations[1]?.state, 'running');
	expect(Number(mixedAfter.animations[1]?.time), 'Number(mixedAfter.animations[1]?.time)').toBeLessThan(4000);

	// The number and text properties must be valid CSS values in Chrome, including escaped strings and non-finite numbers.
	const escaped = '"a\\a \\"\\\\b"';
	const specialCases = [
		{ text: 'a\n"\\b', properties: ['"5"', escaped, '5', '0'] },
		{ text: 'Infinity', properties: [escaped, '"Infinity"', '0', '2147483647'] },
		{ text: '-Infinity', properties: values('Infinity', '-Infinity', 2147483647, -2147483648) },
		{ text: 'NaN', properties: values('-Infinity', 'NaN', -2147483648, 0) },
		{ text: '-1.25', properties: values('NaN', '-1.25', 0, -1.25) },
	];

	for (const { text, properties } of specialCases) {
		await click(page, 'special-increment');
		const shows = await inspect(page, ['special-values']);
		expectShows('CSS conversion ' + text, shows, text, properties);
	}
}

test('show assignments, animated copies and playback transitions', async () => {
	const { browser, origin } = suite;
	const context = await browser.newContext({ serviceWorkers: 'block' });
	try {
		// Each draw uses the lower bound unless the check supplies a different candidate for that draw.
		await context.addInitScript(() => {
			Object.defineProperty(crypto, 'getRandomValues', { value: (array: Uint32Array) => {
				array.fill(0);
				array[1] = window.nextCandidate ?? 0;
				window.nextCandidate = 0;
				return array;
			} });
		});
		const page = await context.newPage();
		const errors = await monitor(page, origin);
		const diagnostics: { type: string; text: string }[] = [];
		page.on('console', message => {
			if (message.type() === 'error' || message.type() === 'warning') {
				diagnostics.push({ type: message.type(), text: message.text() });
			}
		});
		const [response] = await Promise.all([
			page.waitForResponse(`${origin}/wic.min.js`), page.goto(`${origin}/fixture.html`, { waitUntil: 'load' }),
		]);
		expect(hash(await response.body()), 'served bundle').toBe(expectedHash);
		await runChecks(page);
		expect(diagnostics.length, 'diagnostics.length').toBeGreaterThan(0);
		for (const message of diagnostics) {
			expect(message.type, 'expression diagnostic').toBe('error');
			expect(message.text.slice(0, 500)).toContain('wic-show#expression');
			expect(message.text.slice(0, 500)).toContain('selected could not find a target with ID "missing"');
		}
		expect(errors[0]).toBeUndefined();
	} finally {
		await context.close();
	}
}, 90000);

test('animated linked results, copies, repeated results, freeze and CSS replay', async () => {
	const { browser, origin } = suite;
	const page = await browser.newPage();
	try {
		routes.set('/roll-animation.html', { type: 'text/html', body: `<!doctype html>
			<script defer src="/wic.min.js"></script>
			<style> @keyframes blink { to { opacity: .5 } } .pulse { animation: blink 2s paused } </style>
			<template id="my-card"><wic-show for="attack"></wic-show></template>
			<template id="my-choice">Choice</template>
			<my-choice id="choice" selectable force-select="gold > 0" freeze="gold > 0"
				contributions="points += 1"></my-choice>
			<wic-roll id="attack" animate limit="1" min="4" max="5" link="team" counter="gold" tallies="hits">Roll</wic-roll>
			<wic-roll id="other" min="1" max="2" link="team" counter="otherValue">Other</wic-roll>
			<wic-roll id="third" animate min="7" max="8" link="team">Third</wic-roll>
			<wic-show id="thirdValue" for="third" hidden></wic-show>
			<wic-show id="otherResult" for="other"></wic-show>
			<wic-show id="result" class="pulse" for="attack" animate></wic-show>
			<my-card id="card" force-select="true"></my-card>
			<wic-summary id="mirror" selector="#card"></wic-summary>
			<wic-show id="total" expression="gold + otherValue + hits[4] + points"></wic-show>
			<wic-reroll id="again" for="attack">Again</wic-reroll>
			<wic-show id="skips" for="again"></wic-show>
			<wic-increment id="add"></wic-increment><wic-show id="added" for="add"></wic-show>` });
		await page.clock.install({ time: new Date(0) });
		await page.addInitScript(() => {
			Object.defineProperty(crypto, 'getRandomValues', { value: (array: Uint32Array) => array.fill(0) });
		});
		await page.goto(origin + '/roll-animation.html');
		await page.clock.pauseAt(new Date(10000));
		const press = (id: string) => page.evaluate(id => document.getElementById(id)!.click(), id);
		const read = () => page.locator('wic-show').allTextContents();
		await press('attack');
		let previous = '';
		for (let step = 0; step < 10; step++) {
			if (step) await page.clock.runFor(30);
			const values = await read();
			const current = values[2]!;
			expect(current).toMatch(/^[45]$/);
			expect(current).not.toBe(previous);
			previous = current;
			expect(values).toEqual(['', '', current, current, current, '0', '0', '0']);
			await press('add');
		}
		expect((await inspect(page, ['result']))[0]!.animation?.state).toBe('paused');
		expect(await page.locator('#attack').getAttribute('class') ?? '').not.toContain('locked');
		await page.clock.runFor(29);
		expect((await read())[5]).toBe('0');
		await page.clock.runFor(1);
		expect(await read()).toEqual(['7', '1', '4', '4', '4', '6', '0', '0']);
		expect(await page.locator('#attack').getAttribute('class') ?? '').toContain('locked');
		expect(await page.locator('#choice').getAttribute('class')).toContain('frozen');
		await press('again');
		expect((await read())[6]).toBe('0');
		await page.clock.runFor(300);
		expect((await read())[6]).toBe('1');
		expect(await page.locator('#result').evaluate(el => el.getAnimations().some(a =>
			a instanceof CSSAnimation && a.playState === 'running'))).toBe(true);
		expect((await inspect(page, ['result']))[0]!.values).toEqual(values('4', '4', 4, 4));
		await press('add');
		expect((await read())[7]).toBe('1');
	} finally {
		await page.close();
	}
});

test('limit changes animate only newly generated end positions', async () => {
	const { browser, origin } = suite;
	const page = await browser.newPage();
	try {
		routes.set('/animated-limits.html', { type: 'text/html', body: `<!doctype html>
			<script defer src="/wic.min.js"></script>
			<template id="my-switch" selectable>Toggle</template>
			<my-switch id="reduce"></my-switch>
			<my-switch id="restrict"></my-switch>
			<wic-roll id="die" animate min="1" max="6" unique limit="selected('reduce') ? 1 : 3"
				reroll-limit="selected('restrict') ? 0 : 3" contributions="counted += 1">Roll</wic-roll>
			<wic-reroll id="skip" for="die">Skip</wic-reroll>
			<wic-show for="die"></wic-show>
			<wic-show for="skip"></wic-show>
			<wic-show expression="counted"></wic-show>` });
		await page.clock.install({ time: new Date(0) });
		await page.addInitScript(() => {
			Object.defineProperty(crypto, 'getRandomValues', { value: (array: Uint32Array) => array.fill(0) });
		});
		await page.goto(origin + '/animated-limits.html');
		await page.clock.pauseAt(new Date(10000));
		const press = (id: string) => page.evaluate(id => document.getElementById(id)!.click(), id);
		const counts = async () => (await page.locator('wic-show').allTextContents()).slice(1);
		for (let i = 0; i < 3; i++) {
			await press('die');
			await page.clock.runFor(300);
		}
		await press('reduce');
		await press('skip');
		await press('skip');
		expect(await counts()).toEqual(['2', '1']);
		await press('restrict');
		expect(await counts()).toEqual(['0', '1']);
		await press('reduce');
		expect(await counts()).toEqual(['0', '3']);
		await press('restrict');
		await page.clock.runFor(299);
		expect(await counts()).toEqual(['0', '3']);
		await page.clock.runFor(1);
		expect(await counts()).toEqual(['2', '3']);
		await press('reduce');
		expect(await counts()).toEqual(['2', '1']);
		await press('skip');
		expect(await counts()).toEqual(['3', '1']);
		await press('reduce');
		await page.clock.runFor(299);
		expect(await counts()).toEqual(['3', '1']);
		await page.clock.runFor(1);
		expect(await counts()).toEqual(['3', '3']);
	} finally {
		await page.close();
	}
});
