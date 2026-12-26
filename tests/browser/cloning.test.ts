import type { Page, JSHandle } from 'playwright';
import { expect, test } from 'bun:test';
import { browserFixture, monitor, hash, compare } from '../fixtures/browser';

const fixture = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>WIC cloning check</title>
<link rel="icon" href="data:,"><script defer src="/wic.min.js"></script>
<style>wic-cloner,wic-cloner-remover,wic-reset{display:block;padding:8px}</style></head><body>
<template id="clone-choice" force-select="true" contributions="gold += 1">
  <nested-choice force-select="true" contributions="gold += 2"></nested-choice>
  <wic-show expression="gold"><missing-choice></missing-choice><wic-cloner template="missing"></wic-cloner></wic-show>
</template>
<template id="nested-choice"><span>Nested choice</span></template>
<wic-cloner id="create" template="clone-choice" location="#destination" order="before" limit="3">Create</wic-cloner>
<wic-cloner-remover id="first" for="create" order="first">Remove first</wic-cloner-remover>
<wic-cloner-remover id="last" for="create">Remove last</wic-cloner-remover>
<wic-cloner-remover id="clear" for="create" count="'all'">Remove all</wic-cloner-remover>
<div id="destination"></div><wic-show id="total" expression="gold"></wic-show>
<wic-reset id="reset">Reset</wic-reset>
<template id="guard-choice"><span>Guard clone</span></template>
<wic-cloner id="child-create" template="guard-choice" location="#child-target">Child create</wic-cloner>
<wic-cloner id="sibling-create" template="guard-choice" location="#sibling-target" mode="sibling">Sibling create</wic-cloner>
<div id="guard-targets"><div id="child-target"></div><div id="sibling-target"></div></div>
<wic-cloner id="retry-create" template="guard-choice" location="#summary__mirrored-placement, #fallback-placement"
  lock="selected('freeze-live')">Retry create</wic-cloner>
<wic-summary id="summary" selector="#guard-source"></wic-summary>
<template id="guard-source-choice"><div id="mirrored-placement"></div></template>
<guard-source-choice id="guard-source" force-select="true"></guard-source-choice>
<template id="live-control"><placeholder for="label"></placeholder></template>
<template id="live-choice" force-select="true" contributions="liveClones += 1"><span>Live clone</span></template>
<live-control id="raise-limit" selectable contributions="extraCapacity += 2">
  <replacement for="label">Raise limit</replacement>
</live-control>
<live-control id="freeze-live" selectable><replacement for="label">Freeze cloner</replacement></live-control>
<wic-cloner id="live-create" template="live-choice" location="#live-destination" limit="2 + extraCapacity"
  freeze="selected('freeze-live')">Create with live limit</wic-cloner>
<wic-cloner-remover id="live-remove" for="live-create">Remove live clone</wic-cloner-remover>
<div id="live-destination"></div><wic-show id="live-total" expression="liveClones"></wic-show>
</body></html>`;
const suite = browserFixture();
const { routes, expectedHash } = suite;
routes.set('/fixture.html', { type: 'text/html; charset=utf-8', body: fixture });

async function state(page: Page, references?: JSHandle) {
	return page.evaluate(references => ({
		total: document.getElementById('total')!.textContent,
		clones: document.querySelectorAll('#destination > clone-choice').length,
		nested: document.querySelectorAll('#destination nested-choice').length,
		createLocked: document.getElementById('create')!.classList.contains('locked'),
		firstLocked: document.getElementById('first')!.classList.contains('locked'),
		lastLocked: document.getElementById('last')!.classList.contains('locked'),
		remainingIsMiddle: references ? document.querySelector('#destination > clone-choice') === references.middle : null,
	}), references);
}
async function liveLimitState(page: Page) {
	return page.evaluate(() => {
		const cloner = document.getElementById('live-create');
		const remover = document.getElementById('live-remove');
		return {
			clones: [...document.querySelectorAll<HTMLElement>('#live-destination > live-choice')].map(clone => clone.dataset.creationOrder),
			total: document.getElementById('live-total')!.textContent,
			createLocked: cloner!.classList.contains('locked'),
			removeLocked: remover!.classList.contains('locked'),
			createFrozen: cloner!.classList.contains('frozen'),
			removeFrozen: remover!.classList.contains('frozen'),
		};
	});
}
test('cloner limits, placement, removal order and reset', async () => {
	const { browser, origin } = suite;
	const context = await browser.newContext({ serviceWorkers: 'block' });
	try {
		const page = await context.newPage();
		const errors = await monitor(page, origin, true);
		const [response] = await Promise.all([
			page.waitForResponse(`${origin}/wic.min.js`), page.goto(`${origin}/fixture.html`, { waitUntil: 'load' }),
		]);
		expect(hash(await response.body()), 'served bundle').toBe(expectedHash);

		await page.waitForFunction(() => document.getElementById('total')!.textContent === '0');
		const initial = await state(page);
		for (let index = 0; index < 3; index++) {
			await page.locator('#create').click();
			await page.waitForFunction(total => document.getElementById('total')!.textContent === String(total), (index + 1) * 3);
		}
		const full = await state(page);
		const references = await page.evaluateHandle(() => {
			// Before insertion reverses DOM order; removal must still use creation order.
			const [, middle, oldest] = document.querySelectorAll('#destination > clone-choice');
			oldest!.remove();
			return { middle };
		});
		await page.waitForFunction(() => !document.getElementById('create')!.classList.contains('locked'));
		const externallyDetached = await state(page, references);
		await page.locator('#create').click();
		await page.waitForFunction(() => document.getElementById('total')!.textContent === '12');
		const createdAfterDetachment = await state(page, references);
		await page.locator('#first').click();
		await page.waitForFunction(() => document.getElementById('total')!.textContent === '9');
		const firstRemoved = await state(page, references);
		await page.evaluate(() => document.querySelector('#destination > clone-choice')!.remove());
		await page.locator('#last').click();
		await page.waitForFunction(() => document.getElementById('total')!.textContent === '6');
		const lastDetachedRemoved = await state(page, references);
		await page.locator('#last').click();
		await page.waitForFunction(() => document.getElementById('total')!.textContent === '3');
		const lastRemoved = await state(page, references);
		await page.locator('#reset').click();
		await page.waitForFunction(() => document.getElementById('total')!.textContent === '0');
		const reset = await state(page);
		await page.locator('#create').click();
		await page.waitForFunction(() => document.getElementById('total')!.textContent === '3');
		const afterReset = await state(page);
		const counterChildrenSkipped = await page.evaluate(() =>
			[...document.querySelectorAll('#destination wic-show')].every(counter =>
				counter.children.length === 0 && counter.textContent === '3'));
		await page.locator('#create').click();
		await page.waitForFunction(() => document.getElementById('total')!.textContent === '6');
		await page.locator('#clear').click();
		await page.waitForFunction(() => document.getElementById('total')!.textContent === '0');
		const cleared = await state(page);

		// Keep both resolved targets connected while moving them inside a genuine mirror.
		await page.waitForFunction(() => document.querySelector('#summary > #summary__guard-source'));
		const guardReferences = await page.evaluateHandle(() => {
			const mirror = document.getElementById('summary__guard-source');
			const child = document.getElementById('child-target');
			const sibling = document.getElementById('sibling-target');
			mirror!.append(child!, sibling!);
			document.getElementById('child-create')!.click();
			document.getElementById('sibling-create')!.click();
			return { child, sibling, blocked: {
				clones: mirror!.querySelectorAll('guard-choice').length,
				targetsConnectedInMirror: child!.isConnected && sibling!.isConnected && mirror!.contains(child) && mirror!.contains(sibling),
				unlocked: ['child-create', 'sibling-create'].every(id => !document.getElementById(id)!.classList.contains('locked')),
				bothHaveErrors: ['child-create', 'sibling-create'].every(id => document.getElementById(id)!.classList.contains('error')),
			} };
		});
		const mirrorGuard = await guardReferences.evaluate(({ blocked }) => blocked);
		await guardReferences.evaluate(({ child, sibling }) => document.getElementById('guard-targets')!.append(child!, sibling!));
		await page.locator('#child-create').click();
		await page.locator('#sibling-create').click();
		await page.waitForFunction(() => document.querySelectorAll('#guard-targets guard-choice').length === 2);
		const guardRecovery = await page.evaluate(() => ({
			child: document.querySelectorAll('#child-target > guard-choice').length,
			sibling: document.getElementById('sibling-target')!.nextElementSibling?.localName,
			usableAndUnlocked: ['child-create', 'sibling-create'].every(id =>
				!document.getElementById(id)!.matches('.error, .locked')),
		}));
		await page.locator('#retry-create').click();
		const onlyMirrorTarget = await page.evaluate(() => ({
			locked: document.getElementById('retry-create')!.classList.contains('locked'),
			error: document.getElementById('retry-create')!.classList.contains('error'),
			clones: document.querySelectorAll('#summary guard-choice').length,
		}));
		await page.evaluate(() => {
			const fallback = document.createElement('div');
			fallback.id = 'fallback-placement';
			document.body.append(fallback);
		});
		await page.locator('#retry-create').click();
		await page.waitForFunction(() => document.querySelector('#fallback-placement > guard-choice'));
		const retryWithFallback = await page.evaluate(() => ({
			usableAndUnlocked: !document.getElementById('retry-create')!.matches('.error, .locked'),
			fallbackClones: document.querySelectorAll('#fallback-placement > guard-choice').length,
			mirrorClones: document.querySelectorAll('#summary guard-choice').length,
		}));
		await page.locator('#freeze-live').click();
		await page.waitForFunction(() => document.querySelector('#retry-create.locked'));
		await page.locator('#retry-create').click();
		const retryWhileLocked = await page.evaluate(() => ({
			lockedWithoutError: Boolean(document.querySelector('#retry-create.locked:not(.error)')),
			fallbackClones: document.querySelectorAll('#fallback-placement > guard-choice').length,
		}));
		await page.locator('#freeze-live').click();
		await page.waitForFunction(() => !document.getElementById('retry-create')!.matches('.error, .locked'));
		await page.locator('#retry-create').click();
		await page.waitForFunction(() => document.querySelectorAll('#fallback-placement > guard-choice').length === 2);
		const retryAfterUnlock = await page.evaluate(() => ({
			usableAndUnlocked: !document.getElementById('retry-create')!.matches('.error, .locked'),
			fallbackClones: document.querySelectorAll('#fallback-placement > guard-choice').length,
		}));
		await page.locator('#raise-limit').click();
		for (let count = 1; count <= 4; count++) {
			await page.locator('#live-create').click();
			await page.waitForFunction(total => document.getElementById('live-total')!.textContent === String(total), count);
		}
		const fullLiveLimit = await liveLimitState(page);
		await page.evaluate(() => {
			const clones = [...document.querySelectorAll<HTMLElement>('#live-destination > live-choice')];
			clones.forEach((clone, index) => { clone.dataset.creationOrder = String(index + 1); });
			const [oldest, , third, newest] = clones;
			newest!.remove();
			oldest!.after(third!); // The newest connected clone is now between the other two in DOM order.
		});
		await page.waitForFunction(() => !document.getElementById('live-create')!.classList.contains('locked'));
		await page.locator('#freeze-live').click();
		await page.locator('#raise-limit').click();
		const frozenLiveLimit = await liveLimitState(page);
		await page.locator('#live-create').click();
		const frozenLiveCreate = await liveLimitState(page);
		await page.locator('#live-remove').click();
		const frozenLiveRemove = await liveLimitState(page);
		await page.locator('#freeze-live').click();
		await page.waitForFunction(() => document.getElementById('live-total')!.textContent === '3');
		const thawedLiveLimit = await liveLimitState(page);

		compare('initial.total', initial.total, '0');
		expect(initial.firstLocked, 'initialLocks').toBeTruthy();
		expect(initial.lastLocked, 'initialLocks').toBeTruthy();
		expect(initial.createLocked, 'initialLocks').toBeFalsy();
		compare('full.total', full.total, '9');
		compare('full.clones', full.clones, 3);
		compare('full.nested', full.nested, 3);
		expect(full.createLocked, 'creationAndLimit').toBeTruthy();
		compare('externallyDetached.total', externallyDetached.total, '9');
		compare('externallyDetached.clones', externallyDetached.clones, 2);
		expect(externallyDetached.createLocked, 'externalRemovalPreservesContributionsAndFreesCapacity').toBeFalsy();
		compare('createdAfterDetachment.clones', createdAfterDetachment.clones, 3);
		expect(createdAfterDetachment.createLocked, 'externalRemovalPreservesContributionsAndFreesCapacity').toBeTruthy();
		compare('firstRemoved.total', firstRemoved.total, '9');
		compare('firstRemoved.clones', firstRemoved.clones, 3);
		expect(firstRemoved.createLocked, 'firstUsesCreationOrder').toBeTruthy();
		compare('lastDetachedRemoved.total', lastDetachedRemoved.total, '6');
		compare('lastDetachedRemoved.clones', lastDetachedRemoved.clones, 2);
		compare('lastRemoved.total', lastRemoved.total, '3');
		compare('lastRemoved.clones', lastRemoved.clones, 1);
		expect(lastRemoved.remainingIsMiddle, 'lastUsesCreationOrder').toBeTruthy();
		compare('reset.total', reset.total, '0');
		compare('reset.clones', reset.clones, 0);
		expect(reset.firstLocked, 'resetRemovesClonesAndContributions').toBeTruthy();
		expect(reset.lastLocked, 'resetRemovesClonesAndContributions').toBeTruthy();
		expect(reset.createLocked, 'resetRemovesClonesAndContributions').toBeFalsy();
		compare('afterReset.total', afterReset.total, '3');
		compare('afterReset.clones', afterReset.clones, 1);
		compare('afterReset.nested', afterReset.nested, 1);
		compare('cleared.clones', cleared.clones, 0);
		compare('cleared.nested', cleared.nested, 0);
		compare('cleared.total', cleared.total, '0');
		expect(cleared.firstLocked, 'countAllRemovesRetainedClonesTogether').toBeTruthy();
		expect(cleared.lastLocked, 'countAllRemovesRetainedClonesTogether').toBeTruthy();
		expect(counterChildrenSkipped, 'counterChildrenSkipped').toBeTruthy();
		compare('mirrorGuard.clones', mirrorGuard.clones, 0);
		expect(mirrorGuard.unlocked, 'retainedChildAndSiblingMirrorGuard').toBeTruthy();
		expect(mirrorGuard.bothHaveErrors, 'retainedChildAndSiblingMirrorGuard').toBeTruthy();
		expect(mirrorGuard.targetsConnectedInMirror, 'retainedChildAndSiblingMirrorGuard').toBeTruthy();
		compare('guardRecovery.child', guardRecovery.child, 1);
		compare('guardRecovery.sibling', guardRecovery.sibling, 'guard-choice');
		expect(guardRecovery.usableAndUnlocked, 'retainedTargetsRecover').toBeTruthy();
		expect(onlyMirrorTarget.error, 'locationRetrySkipsMirrorMatches').toBeTruthy();
		expect(onlyMirrorTarget.locked, 'locationRetrySkipsMirrorMatches').toBeFalsy();
		compare('onlyMirrorTarget.clones', onlyMirrorTarget.clones, 0);
		expect(retryWithFallback.usableAndUnlocked, 'locationRetrySkipsMirrorMatches').toBeTruthy();
		compare('retryWithFallback.fallbackClones', retryWithFallback.fallbackClones, 1);
		compare('retryWithFallback.mirrorClones', retryWithFallback.mirrorClones, 0);
		expect(retryWhileLocked.lockedWithoutError, 'lockExpressionControlsCreationWithoutCap').toBeTruthy();
		compare('retryWhileLocked.fallbackClones', retryWhileLocked.fallbackClones, 1);
		expect(retryAfterUnlock.usableAndUnlocked, 'lockExpressionControlsCreationWithoutCap').toBeTruthy();
		compare('retryAfterUnlock.fallbackClones', retryAfterUnlock.fallbackClones, 2);
		compare('fullLiveLimit.clones.length', fullLiveLimit.clones.length, 4);
		compare('fullLiveLimit.total', fullLiveLimit.total, '4');
		expect(fullLiveLimit.createLocked, 'liveLimitIncreasesCapacity').toBeTruthy();
		expect(fullLiveLimit.removeLocked, 'liveLimitIncreasesCapacity').toBeFalsy();
		for (const [phase, snapshot] of Object.entries({
			frozenLiveLimit, frozenLiveCreate, frozenLiveRemove,
		})) {
			compare(phase, snapshot, {
				createFrozen: true, removeFrozen: true, createLocked: false, removeLocked: false,
				clones: ['1', '3', '2'], total: '4',
			});
		}
		expect(thawedLiveLimit.createFrozen, 'thawPrunesNewestConnectedClone').toBeFalsy();
		expect(thawedLiveLimit.removeFrozen, 'thawPrunesNewestConnectedClone').toBeFalsy();
		expect(thawedLiveLimit.createLocked, 'thawPrunesNewestConnectedClone').toBeTruthy();
		expect(thawedLiveLimit.removeLocked, 'thawPrunesNewestConnectedClone').toBeFalsy();
		compare('thawedLiveLimit.clones', thawedLiveLimit.clones, ['1', '2']);
		compare('thawedLiveLimit.total', thawedLiveLimit.total, '3');
		expect(errors[0]).toBeUndefined();
	} finally {
		await context.close();
	}
}, 90000);
