const { createHash } = require('node:crypto');
const { createServer } = require('node:http');
const { mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { chromium } = require('playwright');
const { CHROME_VERSION, ensureChrome } = require('./fixtures/setup-chrome.cjs');
const { printBrowserReport } = require('./fixtures/browser-report.cjs');

const outputDirectory = mkdtempSync(join(tmpdir(), 'wic-check-shows-'));
const bundlePath = join(__dirname, '..', 'dist', 'wic.min.js');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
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
  <wic-roll id="private-die" min="4" max="5" link="private-team">Private die</wic-roll>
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
  expression='special == 0 ? 5 : special == 1 ? "a\\n\\"\\\\b" :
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

writeFileSync(join(outputDirectory, 'fixture.html'), fixture);
const routes = new Map([['/fixture.html', { type: 'text/html; charset=utf-8', body: fixture }]]);
const report = {
	outputDirectory, bundlePath, behaviorChecks: {}, failures: [], diagnostics: [], pageErrors: [],
	failedRequests: [], externalRequests: [], errors: [],
};
const server = createServer((request, response) => {
	const route = routes.get(request.url);
	response.writeHead(route ? 200 : 404, { 'Content-Type': route?.type ?? 'text/plain', 'Cache-Control': 'no-store' });
	response.end(route?.body ?? 'Not found');
});
const launchArgs = [
	'--headless=new', '--remote-debugging-pipe', '--no-startup-window',
	`--user-data-dir=${join(outputDirectory, 'profile')}`,
	'--enable-automation', '--no-first-run', '--no-default-browser-check',
	'--disable-background-networking', '--disable-component-update', '--disable-default-apps',
	'--disable-extensions', '--disable-sync', '--disable-dev-shm-usage',
];

function check(name, passed, actual) {
	report.behaviorChecks[name] = Boolean(passed);
	if (!passed) report.failures.push({ name, actual });
}

async function settle(page) {
	await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function click(page, id) {
	await page.evaluate(id => {
		const element = document.getElementById(id);
		if (!element) throw new Error(`Missing click target #${id}`);
		element.click();
	}, id);
	await settle(page);
}

async function inspect(page, ids) {
	return page.evaluate(ids => ids.map(id => {
		const element = document.getElementById(id);
		if (!element) return { id, missing: true };
		const style = getComputedStyle(element);
		const animation = element.getAnimations().find(item => item instanceof CSSAnimation && item.effect?.target === element);
		return {
			id, text: element.textContent, error: element.classList.contains('error'),
			style: element.getAttribute('style'), children: element.children.length,
			display: style.display, animation: animation ? { state: animation.playState, time: animation.currentTime } : null,
			values: ['--wic-previous-text', '--wic-current-text', '--wic-previous-number', '--wic-current-number']
				.map(name => style.getPropertyValue(name).trim()),
		};
	}), ids);
}

function values(previousText, currentText, previousNumber, currentNumber) {
	return [JSON.stringify(previousText), JSON.stringify(currentText), String(previousNumber), String(currentNumber)];
}

function allShowsMatch(shows, text, cssValues, animationState = 'running') {
	return shows.every(show => !show.missing && show.text === text && !show.error &&
		show.style === null && show.children === 0 && JSON.stringify(show.values) === JSON.stringify(cssValues) &&
		show.animation?.state === animationState);
}

async function runChecks(page) {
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
	check('initialDisplaysAreSilent', startup.every(show => !show.missing && !show.error &&
		show.animation?.state === 'paused' && show.animation.time === 0 && show.values.every(value => value === '')) &&
		startup.map(show => show.text).join('|') === '||0|10|7', startup);

	await click(page, 'slot');
	await click(page, 'slot__source');
	await click(page, 'inner-picker');
	await page.waitForFunction(() => document.getElementById('outer__inner-picker__visible-show'));
	await click(page, 'other-gate');
	const unchanged = await inspect(page, ['unchanged']);
	check('unchangedExpressionDoesNotAnimate', unchanged[0]?.text === '7' && unchanged[0]?.animation?.state === 'paused' &&
		unchanged[0]?.animation?.time === 0 && unchanged[0]?.values.every(value => value === ''), unchanged);

	// Set an unrelated animation well into playback. Rebuilding copies must continue it at that position.
	await page.evaluate(ids => ids.forEach(id => {
		const element = document.getElementById(id);
		const animation = element?.getAnimations().find(item => item instanceof CSSAnimation);
		if (!animation || animation.playState !== 'running') throw new Error(`Missing running animation on #${id}`);
		animation.currentTime = 8000;
	}), unrelatedShows);
	await click(page, 'die');
	const first = await inspect(page, rollShows);
	check('firstRollAnimatesOriginalAndAllVisibleCopies', allShowsMatch(first, '4', values('4', '4', 4, 4)) &&
		first.every(show => show.animation.time < 4000), first);
	const unrelated = await inspect(page, unrelatedShows);
	check('unrelatedPlaybackContinuesAcrossCopyRebuild', allShowsMatch(unrelated, '1', values('0', '1', 0, 1)) &&
		unrelated.every(show => show.animation.time >= 7500), unrelated);
	const hidden = await inspect(page, ['summary__hidden-show']);
	check('hiddenMirrorRetainsLatestValues', hidden[0]?.text === '4' && hidden[0]?.animation === null &&
		JSON.stringify(hidden[0]?.values) === JSON.stringify(values('4', '4', 4, 4)), hidden);

	await page.evaluate(ids => ids.forEach(id => {
		const element = document.getElementById(id);
		const animation = element?.getAnimations().find(item => item instanceof CSSAnimation);
		if (!animation) throw new Error(`Missing CSS animation on #${id}`);
		animation.currentTime = 8000;
	}), rollShows);
	await click(page, 'die');
	const repeated = await inspect(page, rollShows);
	check('equalRollRestartsWhileInProgress', allShowsMatch(repeated, '4', values('4', '4', 4, 4)) &&
		repeated.every(show => show.animation.time < 4000), repeated);

	const finished = await page.evaluate(ids => ids.map(id => {
		const element = document.getElementById(id);
		const animation = element?.getAnimations().find(item => item instanceof CSSAnimation);
		if (!animation) return { id, missing: true };
		animation.finish();
		return { id, state: animation.playState, listed: element.getAnimations().includes(animation) };
	}), rollShows);
	check('noFillAnimationsFinishAndLeaveAnimationList',
		finished.every(item => item.state === 'finished' && !item.listed), finished);
	await click(page, 'die');
	const replay = await inspect(page, rollShows);
	check('equalRollRestartsAfterNoFillCompletion', allShowsMatch(replay, '4', values('4', '4', 4, 4)) &&
		replay.every(show => show.animation.time < 4000), replay);

	// The second four is already saved. Moving back to it must stop playback even though the text stays the same.
	await click(page, 'reduce-roll');
	const equalSaved = await inspect(page, rollShows);
	check('savedEqualRollStopsPlayback', allShowsMatch(equalSaved, '4', values('4', '4', 4, 4), 'paused') &&
		equalSaved.every(show => show.animation.time === 0), equalSaved);
	await click(page, 'reduce-roll');

	await click(page, 'hidden-source');
	const revealed = await inspect(page, ['summary__hidden-show']);
	check('hiddenMirrorRevealsLatestValueSilently', allShowsMatch(revealed, '4', values('4', '4', 4, 4), 'paused') &&
		revealed[0].animation.time === 0, revealed);

	// The re-roll makes the wic-roll generate a five, so returning to a saved four also rebuilds the copies.
	await page.evaluate(() => { window.nextCandidate = 1; });
	await click(page, 'reroll');
	const generated = await inspect(page, rollShows);
	check('generatedRerollAnimatesFromSavedValue', allShowsMatch(generated, '5', values('4', '5', 4, 5)), generated);
	const reroll = await inspect(page, ['reroll-count']);
	check('rerollSuppliesItsCount', allShowsMatch(reroll, '1', values('0', '1', 0, 1)), reroll);
	await click(page, 'increment');
	const increment = await inspect(page, ['increment-count']);
	check('incrementSuppliesItsCount', allShowsMatch(increment, '1', values('0', '1', 0, 1)), increment);
	await click(page, 'color-increment');
	const colors = await inspect(page, ['color-show', 'color-summary__color-show']);
	check('assignmentPlaysCssAddedByReactiveColors', allShowsMatch(colors, '1', values('0', '1', 0, 1)), colors);

	// Hide one running animation and one completed count together. Chrome recreates both at their paused start.
	await page.evaluate(() => {
		const playing = document.getElementById('summary__hidden-show').getAnimations()
			.find(animation => animation instanceof CSSAnimation);
		if (playing?.playState !== 'running') throw new Error('Expected playback before hiding the mirror.');
		playing.currentTime = 8000;
		const show = document.getElementById('summary__hidden-count');
		show.getAnimations().find(animation => animation instanceof CSSAnimation).finish();
	});
	await click(page, 'hidden-source');
	await click(page, 'hidden-source');
	const interrupted = await inspect(page, ['summary__hidden-show']);
	check('revealingMirrorDoesNotResumeInterruptedPlayback',
		interrupted[0]?.animation?.state === 'paused' && interrupted[0].animation.time === 0, interrupted);
	const shownAgain = await page.evaluate(() => {
		const show = document.getElementById('summary__hidden-count');
		const style = getComputedStyle(show);
		const animation = show.getAnimations().find(item => item instanceof CSSAnimation);
		return { text: show.textContent, renderedNumber: style.getPropertyValue('--displayed-number').trim(),
			previous: style.getPropertyValue('--wic-previous-number').trim(),
			current: style.getPropertyValue('--wic-current-number').trim(), state: animation?.playState };
	});
	check('revealingCompletedMirrorKeepsItsValueAndProperties', shownAgain.text === '1' &&
		shownAgain.renderedNumber === '1' && shownAgain.previous === '0' && shownAgain.current === '1' &&
		shownAgain.state !== 'running', shownAgain);

	await click(page, 'hidden-increment');
	await click(page, 'hidden-increment');
	const cssHidden = await inspect(page, ['css-show']);
	await page.evaluate(() => { document.getElementById('runtime-visibility').sheet.cssRules[0].style.display = 'block'; });
	await settle(page);
	const cssRevealed = await inspect(page, ['css-show']);
	check('cssomRevealShowsLatestValueSilently', cssHidden[0]?.text === '2' && cssHidden[0]?.animation === null &&
		JSON.stringify(cssHidden[0]?.values) === JSON.stringify(values('1', '2', 1, 2)) &&
		allShowsMatch(cssRevealed, '2', values('1', '2', 1, 2), 'paused') && cssRevealed[0].animation.time === 0,
		{ cssHidden, cssRevealed });
	await click(page, 'hidden-increment');
	const next = await inspect(page, ['css-show']);
	check('firstVisibleAssignmentUsesLastHiddenValue', allShowsMatch(next, '3', values('2', '3', 2, 3)), next);

	// A detached display keeps its assigned text and values, with no deferred playback on reinsertion.
	await page.evaluate(() => {
		window.detachedShow = document.getElementById('css-show');
		window.detachedShow.remove();
	});
	await click(page, 'hidden-increment');
	await page.evaluate(() => document.getElementById('css-hidden').append(window.detachedShow));
	await settle(page);
	const reattached = await inspect(page, ['css-show']);
	check('reattachedDisplayDoesNotResumeOrReplay', allShowsMatch(reattached, '4', values('3', '4', 3, 4), 'paused') &&
		reattached[0].animation.time === 0, reattached);

	await click(page, 'reduce-roll');
	const saved = await inspect(page, [...rollShows, 'summary__hidden-show']);
	check('savedRollUpdatesPropertiesWithoutPlaybackOnRebuiltCopies',
		allShowsMatch(saved, '4', values('5', '4', 5, 4), 'paused') && saved.every(show => show.animation.time === 0), saved);
	const counters = await page.evaluate(() => ['saved-number', 'summary__saved-number'].map(id => {
		const style = getComputedStyle(document.getElementById(id));
		return { id, previous: style.getPropertyValue('--wic-previous-number').trim(), counter: style.counterReset };
	}));
	check('pausedCountersShowSavedNumber', counters.every(item =>
		item.previous === '5' && item.counter === 'rendered-value 4'), counters);

	await click(page, 'hide-roll');
	const cleared = await inspect(page, [...rollShows, 'summary__hidden-show']);
	check('noConsideredRollClearsValuesAndPlayback', cleared.every(show => !show.missing && show.text === '' && !show.error &&
		show.values.every(value => value === '') && show.animation?.state !== 'running'), cleared);
	await click(page, 'hide-roll');
	const restored = await inspect(page, rollShows);
	check('restoredRollAfterEmptyHistoryIsSilent', allShowsMatch(restored, '4', values('4', '4', 4, 4), 'paused'), restored);

	await click(page, 'failure');
	const failure = await inspect(page, ['expression']);
	check('expressionFailureAnimatesEmptyString', failure[0]?.text === '' && failure[0]?.error &&
		failure[0]?.animation?.state === 'running' &&
		JSON.stringify(failure[0]?.values) === JSON.stringify(values('10', '', 10, 0)), failure);
	await click(page, 'recovery');
	const recovery = await inspect(page, ['expression']);
	check('expressionRecoveryUsesEmptyPreviousValue', allShowsMatch(recovery, '14', values('', '14', 0, 14)), recovery);
	await click(page, 'typed-switch');
	const typed = await inspect(page, ['typed']);
	check('equalTextStillTracksChangedValueType', allShowsMatch(typed, '10', values('10', '10', 10, 0)), typed);

	await click(page, 'cloner');
	const clone = await page.evaluate(() => {
		const element = document.querySelector('#clone-location .clone-show');
		const animation = element?.getAnimations().find(item => item instanceof CSSAnimation);
		return { text: element?.textContent, state: animation?.playState, time: animation?.currentTime,
			property: element && getComputedStyle(element).getPropertyValue('--wic-current-text').trim(),
			children: element?.children.length, style: element?.getAttribute('style') };
	});
	const cloneCount = await inspect(page, ['clone-count', 'resume-unchanged']);
	check('newCloneStartsSilentAndExistingCountAnimates', clone.text === '7' && clone.state === 'paused' && clone.time === 0 &&
		clone.property === '' && clone.children === 0 && clone.style === null &&
		allShowsMatch([cloneCount[0]], '1', values('0', '1', 0, 1)) && cloneCount[1]?.animation?.state === 'paused' &&
		cloneCount[1]?.animation?.time === 0 && cloneCount[1]?.values.every(value => value === ''),
		{ clone, cloneCount });

	await click(page, 'float-die');
	const floating = await inspect(page, ['float-show']);
	check('floatRollWorksWithoutCounterOrTallies', allShowsMatch(floating, '0', values('0', '0', 0, 0)), floating);
	await click(page, 'integer-alone');
	await click(page, 'float-alone');
	const alone = await page.evaluate(() => ['integer-alone', 'float-alone'].map(id => ({
		id, locked: document.getElementById(id).classList.contains('locked'),
		error: document.getElementById(id).classList.contains('error'),
	})));
	check('integerAndFloatRollsWorkWithoutOutputs', alone.every(item => item.locked && !item.error), alone);

	await click(page, 'fresh-picker');
	await page.waitForFunction(() => document.getElementById('fresh-picker__fresh-count'));
	const fresh = await page.evaluate(() => {
		const element = document.getElementById('fresh-picker__fresh-count');
		const animation = element.getAnimations().find(item => item instanceof CSSAnimation);
		return { text: element.textContent,
			renderedNumber: getComputedStyle(element).getPropertyValue('--displayed-number').trim(),
			counter: getComputedStyle(element).counterReset,
			pseudo: getComputedStyle(element, '::after').content, state: animation?.playState, time: animation?.currentTime };
	});
	check('newCopyShowsCurrentAnimatedNumberSilently', fresh.text === '1' && fresh.renderedNumber === '1' &&
		fresh.counter === 'rendered-value 1' && fresh.pseudo === 'counter(rendered-value)' && fresh.state !== 'running', fresh);
	await click(page, 'summary-cloner');
	await page.waitForFunction(() => document.getElementById('late-summary__fresh-count'));
	const freshMirror = await page.evaluate(() => {
		const element = document.getElementById('late-summary__fresh-count');
		const animation = element.getAnimations().find(item => item instanceof CSSAnimation);
		return { text: element.textContent,
			renderedNumber: getComputedStyle(element).getPropertyValue('--displayed-number').trim(),
			counter: getComputedStyle(element).counterReset,
			pseudo: getComputedStyle(element, '::after').content, state: animation?.playState, time: animation?.currentTime };
	});
	check('newMirrorShowsCurrentAnimatedNumberSilently', freshMirror.text === '1' && freshMirror.renderedNumber === '1' &&
		freshMirror.counter === 'rendered-value 1' && freshMirror.pseudo === 'counter(rendered-value)' &&
		freshMirror.state !== 'running', freshMirror);

	await click(page, 'private-picker');
	await page.waitForFunction(() => document.getElementById('private-picker__private-show'));
	const privateBefore = await inspect(page, ['private-picker__private-show']);
	await click(page, 'private-trigger');
	const privateAfter = await inspect(page, ['private-picker__private-show']);
	check('detachedPickerOriginalUpdatesVisibleCopy', privateBefore[0]?.text === '' && !privateBefore[0]?.error &&
		allShowsMatch(privateAfter, '4', values('4', '4', 4, 4)), { privateBefore, privateAfter });

	// Two same-name animations exchange their authored paused/running states between assignments.
	const mixedInitial = await page.evaluate(() => {
		const element = document.getElementById('mixed-show');
		window.testMixedAnimations = element.getAnimations().filter(item => item instanceof CSSAnimation);
		const [paused, running] = window.testMixedAnimations;
		if (!paused || !running) return { missing: true };
		running.currentTime = 8000;
		return { names: [paused.animationName, running.animationName], states: [paused.playState, running.playState] };
	});
	await click(page, 'mixed-increment');
	const mixedFirst = await page.evaluate(() => window.testMixedAnimations.map(animation => ({
		state: animation.playState, time: animation.currentTime,
	})));
	const mixedBefore = await page.evaluate(() => {
		const element = document.getElementById('mixed-show');
		element.classList.add('swapped');
		const authored = getComputedStyle(element).animationPlayState;
		window.testMixedAnimations.forEach(animation => { animation.currentTime = 8000; });
		return { authored, animations: window.testMixedAnimations.map(animation => ({
			state: animation.playState, time: animation.currentTime,
		})) };
	});
	await click(page, 'mixed-increment');
	const mixedAfter = await page.evaluate(() => ({
		text: document.getElementById('mixed-show').textContent,
		authored: getComputedStyle(document.getElementById('mixed-show')).animationPlayState,
		animations: window.testMixedAnimations.map(animation => ({ state: animation.playState, time: animation.currentTime })),
	}));
	check('authoredPauseStateSwapSelectsOnlyTheNewlyPausedAnimation',
		JSON.stringify(mixedInitial.names) === JSON.stringify(['pulse', 'pulse']) &&
		JSON.stringify(mixedInitial.states) === JSON.stringify(['paused', 'running']) &&
		mixedFirst[0]?.state === 'running' && mixedFirst[0]?.time < 4000 && mixedFirst[1]?.time >= 7500 &&
		mixedBefore.authored === 'running, paused' && mixedAfter.authored === 'running, paused' &&
		mixedAfter.text === '2' && mixedAfter.animations[0]?.state === 'running' && mixedAfter.animations[0]?.time >= 7500 &&
		mixedAfter.animations[1]?.state === 'running' && mixedAfter.animations[1]?.time < 4000,
		{ mixedInitial, mixedFirst, mixedBefore, mixedAfter });

	// The number and text properties must be valid CSS values in Chrome, including escaped strings and non-finite numbers.
	const escaped = '"a\\a \\"\\\\b"';
	const specialCases = [
		{ text: 'a\n"\\b', properties: ['"5"', escaped, '5', '0'] },
		{ text: 'Infinity', properties: [escaped, '"Infinity"', '0', '2147483647'] },
		{ text: '-Infinity', properties: values('Infinity', '-Infinity', 2147483647, -2147483648) },
		{ text: 'NaN', properties: values('-Infinity', 'NaN', -2147483648, 0) },
		{ text: '-1.25', properties: values('NaN', '-1.25', 0, -1.25) },
	];
	const specialObservations = [];
	for (const { text, properties } of specialCases) {
		await click(page, 'special-increment');
		const shows = await inspect(page, ['special-values']);
		specialObservations.push({ expected: { text, properties }, shows, passed: allShowsMatch(shows, text, properties) });
	}
	check('cssTextEscapingAndNumericConversions', specialObservations.every(item => item.passed), specialObservations);
}

(async () => {
	let browser;
	let context;
	try {
		const bundle = readFileSync(bundlePath);
		report.bundleHash = hash(bundle);
		routes.set('/wic.min.js', { type: 'application/javascript; charset=utf-8', body: bundle });
		report.browserExecutable = await ensureChrome();
		await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
		const origin = `http://127.0.0.1:${server.address().port}`;
		browser = await chromium.launch({
			executablePath: report.browserExecutable, ignoreDefaultArgs: true, args: launchArgs, timeout: 20000,
		});
		report.browserVersion = browser.version();
		const cdp = await browser.newBrowserCDPSession();
		report.commandLine = (await cdp.send('Browser.getBrowserCommandLine')).arguments;
		await cdp.detach();
		context = await browser.newContext({ serviceWorkers: 'block' });
		// Each draw uses the lower bound unless the check supplies a different candidate for that draw.
		await context.addInitScript(() => {
			Object.defineProperty(crypto, 'getRandomValues', { value: array => {
				array.fill(0);
				array[1] = window.nextCandidate ?? 0;
				window.nextCandidate = 0;
				return array;
			} });
		});
		const page = await context.newPage();
		page.setDefaultTimeout(10000);
		page.on('pageerror', error => report.pageErrors.push(error.message));
		page.on('console', message => {
			if (message.type() === 'error' || message.type() === 'warning') {
				report.diagnostics.push({ type: message.type(), text: message.text() });
			}
		});
		page.on('requestfailed', request => report.failedRequests.push(request.url()));
		await page.route('**/*', route => {
			if (new URL(route.request().url()).origin === origin) return route.continue();
			report.externalRequests.push(route.request().url());
			return route.abort();
		});
		const [response] = await Promise.all([
			page.waitForResponse(`${origin}/wic.min.js`), page.goto(`${origin}/fixture.html`, { waitUntil: 'load' }),
		]);
		report.servedBundleHash = hash(await response.body());
		await runChecks(page);
		check('onlyExpectedExpressionDiagnostic', report.diagnostics.length > 0 && report.diagnostics.every(message =>
			message.type === 'error' && message.text.includes('wic-show#expression') &&
			message.text.includes('selected could not find a target with ID "missing"')), report.diagnostics);
	} catch (error) { report.errors.push(error.stack); }
	finally {
		const closeServer = () => server.listening && new Promise((resolve, reject) =>
			server.close(error => error ? reject(error) : resolve()));
		for (const close of [() => context?.close(), () => browser?.close(), closeServer]) {
			try { await close(); } catch (error) { report.errors.push(error.stack); }
		}
		try { report.finalBundleHash = hash(readFileSync(bundlePath)); } catch (error) { report.errors.push(error.stack); }
		report.checks = {
			correctBrowser: report.browserVersion === CHROME_VERSION,
			noExperimentalFlags: Boolean(report.commandLine) && !report.commandLine.some(argument =>
				/^--(enable-features|enable-blink-features|js-flags|enable-experimental)/.test(argument)),
			behavior: Object.keys(report.behaviorChecks).length === 35 && Object.values(report.behaviorChecks).every(Boolean),
			exactUnchangedBundle: Boolean(report.bundleHash) && report.bundleHash === report.servedBundleHash &&
				report.bundleHash === report.finalBundleHash,
			noRuntimeOrHarnessErrors: report.errors.length === 0 && report.pageErrors.length === 0,
			noFailedOrExternalRequests: report.failedRequests.length === 0 && report.externalRequests.length === 0,
		};
		report.passed = Object.values(report.checks).every(Boolean);
		if (!report.passed) process.exitCode = 1;
		writeFileSync(join(outputDirectory, 'report.json'), JSON.stringify(report, null, 2) + '\n');
		printBrowserReport(report);
	}
})();
