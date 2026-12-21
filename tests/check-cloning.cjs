const { chromium } = require('playwright');
const { CHROME_VERSION, ensureChrome } = require('./fixtures/setup-chrome.cjs');
const { printBrowserReport } = require('./fixtures/browser-report.cjs');
const { createServer } = require('node:http');
const { createHash } = require('node:crypto');
const { mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const outputDirectory = mkdtempSync(join(tmpdir(), 'wic-check-cloning-'));
const bundlePath = join(__dirname, '..', 'dist', 'wic.min.js');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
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
writeFileSync(join(outputDirectory, 'fixture.html'), fixture);
const routes = new Map();
const report = {
	outputDirectory, bundlePath, observations: {}, pageErrors: [], console: [], failedRequests: [],
	externalRequests: [], errors: [],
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
let browser;
let context;
async function state(page, references) {
	return page.evaluate(references => ({
		total: document.getElementById('total').textContent,
		clones: document.querySelectorAll('#destination > clone-choice').length,
		nested: document.querySelectorAll('#destination nested-choice').length,
		createLocked: document.getElementById('create').classList.contains('locked'),
		firstLocked: document.getElementById('first').classList.contains('locked'),
		lastLocked: document.getElementById('last').classList.contains('locked'),
		remainingIsMiddle: references ? document.querySelector('#destination > clone-choice') === references.middle : null,
	}), references);
}
async function liveLimitState(page) {
	return page.evaluate(() => {
		const cloner = document.getElementById('live-create');
		const remover = document.getElementById('live-remove');
		return {
			clones: [...document.querySelectorAll('#live-destination > live-choice')].map(clone => clone.dataset.creationOrder),
			total: document.getElementById('live-total').textContent,
			createLocked: cloner.classList.contains('locked'),
			removeLocked: remover.classList.contains('locked'),
			createFrozen: cloner.classList.contains('frozen'),
			removeFrozen: remover.classList.contains('frozen'),
		};
	});
}
(async () => {
	try {
		const bundle = readFileSync(bundlePath);
		report.bundleHash = hash(bundle);
		routes.set('/fixture.html', { type: 'text/html; charset=utf-8', body: fixture });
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
		const page = await context.newPage();
		page.setDefaultTimeout(10000);
		page.on('pageerror', error => report.pageErrors.push(error.message));
		page.on('console', message => report.console.push({ type: message.type(), text: message.text() }));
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
		await page.waitForFunction(() => document.getElementById('total').textContent === '0');
		report.observations.initial = await state(page);
		for (let index = 0; index < 3; index++) {
			await page.locator('#create').click();
			await page.waitForFunction(total => document.getElementById('total').textContent === String(total), (index + 1) * 3);
		}
		report.observations.full = await state(page);
		const references = await page.evaluateHandle(() => {
			// Before insertion reverses DOM order; removal must still use creation order.
			const [, middle, oldest] = document.querySelectorAll('#destination > clone-choice');
			oldest.remove();
			return { middle };
		});
		await page.waitForFunction(() => !document.getElementById('create').classList.contains('locked'));
		report.observations.externallyDetached = await state(page, references);
		await page.locator('#create').click();
		await page.waitForFunction(() => document.getElementById('total').textContent === '12');
		report.observations.createdAfterDetachment = await state(page, references);
		await page.locator('#first').click();
		await page.waitForFunction(() => document.getElementById('total').textContent === '9');
		report.observations.firstRemoved = await state(page, references);
		await page.evaluate(() => document.querySelector('#destination > clone-choice').remove());
		await page.locator('#last').click();
		await page.waitForFunction(() => document.getElementById('total').textContent === '6');
		report.observations.lastDetachedRemoved = await state(page, references);
		await page.locator('#last').click();
		await page.waitForFunction(() => document.getElementById('total').textContent === '3');
		report.observations.lastRemoved = await state(page, references);
		await page.locator('#reset').click();
		await page.waitForFunction(() => document.getElementById('total').textContent === '0');
		report.observations.reset = await state(page);
		await page.locator('#create').click();
		await page.waitForFunction(() => document.getElementById('total').textContent === '3');
		report.observations.afterReset = await state(page);
		report.observations.counterChildrenSkipped = await page.evaluate(() =>
			[...document.querySelectorAll('#destination wic-show')].every(counter =>
				counter.children.length === 0 && counter.textContent === '3'));
		await page.locator('#create').click();
		await page.waitForFunction(() => document.getElementById('total').textContent === '6');
		await page.locator('#clear').click();
		await page.waitForFunction(() => document.getElementById('total').textContent === '0');
		report.observations.cleared = await state(page);

		// Keep both resolved targets connected while moving them inside a genuine mirror.
		await page.waitForFunction(() => document.querySelector('#summary > #summary__guard-source'));
		const guardReferences = await page.evaluateHandle(() => {
			const mirror = document.getElementById('summary__guard-source');
			const child = document.getElementById('child-target');
			const sibling = document.getElementById('sibling-target');
			mirror.append(child, sibling);
			document.getElementById('child-create').click();
			document.getElementById('sibling-create').click();
			return { child, sibling, blocked: {
				clones: mirror.querySelectorAll('guard-choice').length,
				targetsConnectedInMirror: child.isConnected && sibling.isConnected && mirror.contains(child) && mirror.contains(sibling),
				unlocked: ['child-create', 'sibling-create'].every(id => !document.getElementById(id).classList.contains('locked')),
				bothHaveErrors: ['child-create', 'sibling-create'].every(id => document.getElementById(id).classList.contains('error')),
			} };
		});
		report.observations.mirrorGuard = await guardReferences.evaluate(({ blocked }) => blocked);
		await guardReferences.evaluate(({ child, sibling }) => document.getElementById('guard-targets').append(child, sibling));
		await page.locator('#child-create').click();
		await page.locator('#sibling-create').click();
		await page.waitForFunction(() => document.querySelectorAll('#guard-targets guard-choice').length === 2);
		report.observations.guardRecovery = await page.evaluate(() => ({
			child: document.querySelectorAll('#child-target > guard-choice').length,
			sibling: document.getElementById('sibling-target').nextElementSibling?.localName,
			usableAndUnlocked: ['child-create', 'sibling-create'].every(id =>
				!document.getElementById(id).matches('.error, .locked')),
		}));
		await page.locator('#retry-create').click();
		report.observations.onlyMirrorTarget = await page.evaluate(() => ({
			locked: document.getElementById('retry-create').classList.contains('locked'),
			error: document.getElementById('retry-create').classList.contains('error'),
			clones: document.querySelectorAll('#summary guard-choice').length,
		}));
		await page.evaluate(() => {
			const fallback = document.createElement('div');
			fallback.id = 'fallback-placement';
			document.body.append(fallback);
		});
		await page.locator('#retry-create').click();
		await page.waitForFunction(() => document.querySelector('#fallback-placement > guard-choice'));
		report.observations.retryWithFallback = await page.evaluate(() => ({
			usableAndUnlocked: !document.getElementById('retry-create').matches('.error, .locked'),
			fallbackClones: document.querySelectorAll('#fallback-placement > guard-choice').length,
			mirrorClones: document.querySelectorAll('#summary guard-choice').length,
		}));
		await page.locator('#freeze-live').click();
		await page.waitForFunction(() => document.querySelector('#retry-create.locked'));
		await page.locator('#retry-create').click();
		report.observations.retryWhileLocked = await page.evaluate(() => ({
			lockedWithoutError: Boolean(document.querySelector('#retry-create.locked:not(.error)')),
			fallbackClones: document.querySelectorAll('#fallback-placement > guard-choice').length,
		}));
		await page.locator('#freeze-live').click();
		await page.waitForFunction(() => !document.getElementById('retry-create').matches('.error, .locked'));
		await page.locator('#retry-create').click();
		await page.waitForFunction(() => document.querySelectorAll('#fallback-placement > guard-choice').length === 2);
		report.observations.retryAfterUnlock = await page.evaluate(() => ({
			usableAndUnlocked: !document.getElementById('retry-create').matches('.error, .locked'),
			fallbackClones: document.querySelectorAll('#fallback-placement > guard-choice').length,
		}));
		await page.locator('#raise-limit').click();
		for (let count = 1; count <= 4; count++) {
			await page.locator('#live-create').click();
			await page.waitForFunction(total => document.getElementById('live-total').textContent === String(total), count);
		}
		report.observations.fullLiveLimit = await liveLimitState(page);
		await page.evaluate(() => {
			const clones = [...document.querySelectorAll('#live-destination > live-choice')];
			clones.forEach((clone, index) => { clone.dataset.creationOrder = String(index + 1); });
			const [oldest, , third, newest] = clones;
			newest.remove();
			oldest.after(third); // The newest connected clone is now between the other two in DOM order.
		});
		await page.waitForFunction(() => !document.getElementById('live-create').classList.contains('locked'));
		await page.locator('#freeze-live').click();
		await page.locator('#raise-limit').click();
		report.observations.frozenLiveLimit = await liveLimitState(page);
		await page.locator('#live-create').click();
		report.observations.frozenLiveCreate = await liveLimitState(page);
		await page.locator('#live-remove').click();
		report.observations.frozenLiveRemove = await liveLimitState(page);
		await page.locator('#freeze-live').click();
		await page.waitForFunction(() => document.getElementById('live-total').textContent === '3');
		report.observations.thawedLiveLimit = await liveLimitState(page);
		const o = report.observations;
		report.behaviorChecks = {
			initialLocks: o.initial.total === '0' && o.initial.firstLocked && o.initial.lastLocked && !o.initial.createLocked,
			creationAndLimit: o.full.total === '9' && o.full.clones === 3 && o.full.nested === 3 && o.full.createLocked,
			externalRemovalPreservesContributionsAndFreesCapacity: o.externallyDetached.total === '9' &&
				o.externallyDetached.clones === 2 && !o.externallyDetached.createLocked &&
				o.createdAfterDetachment.clones === 3 && o.createdAfterDetachment.createLocked,
			firstUsesCreationOrder: o.firstRemoved.total === '9' && o.firstRemoved.clones === 3 && o.firstRemoved.createLocked,
			lastUsesCreationOrder: o.lastDetachedRemoved.total === '6' && o.lastDetachedRemoved.clones === 2 &&
				o.lastRemoved.total === '3' && o.lastRemoved.clones === 1 && o.lastRemoved.remainingIsMiddle,
			resetRemovesClonesAndContributions: o.reset.total === '0' && o.reset.clones === 0 &&
				o.reset.firstLocked && o.reset.lastLocked && !o.reset.createLocked,
			creationResumesAfterReset: o.afterReset.total === '3' && o.afterReset.clones === 1 && o.afterReset.nested === 1,
			countAllRemovesRetainedClonesTogether: o.cleared.clones === 0 && o.cleared.nested === 0 &&
				o.cleared.total === '0' && o.cleared.firstLocked && o.cleared.lastLocked,
			counterChildrenSkipped: o.counterChildrenSkipped,
			retainedChildAndSiblingMirrorGuard: o.mirrorGuard.clones === 0 && o.mirrorGuard.unlocked &&
				o.mirrorGuard.bothHaveErrors && o.mirrorGuard.targetsConnectedInMirror,
			retainedTargetsRecover: o.guardRecovery.child === 1 && o.guardRecovery.sibling === 'guard-choice' &&
				o.guardRecovery.usableAndUnlocked,
			locationRetrySkipsMirrorMatches: o.onlyMirrorTarget.error && !o.onlyMirrorTarget.locked &&
				o.onlyMirrorTarget.clones === 0 && o.retryWithFallback.usableAndUnlocked &&
				o.retryWithFallback.fallbackClones === 1 && o.retryWithFallback.mirrorClones === 0,
			lockExpressionControlsCreationWithoutCap: o.retryWhileLocked.lockedWithoutError &&
				o.retryWhileLocked.fallbackClones === 1 && o.retryAfterUnlock.usableAndUnlocked &&
				o.retryAfterUnlock.fallbackClones === 2,
			liveLimitIncreasesCapacity: o.fullLiveLimit.clones.length === 4 && o.fullLiveLimit.total === '4' &&
				o.fullLiveLimit.createLocked && !o.fullLiveLimit.removeLocked,
			freezeHoldsLiveLimitAndBlocksClicks: [o.frozenLiveLimit, o.frozenLiveCreate, o.frozenLiveRemove].every(state =>
				state.createFrozen && state.removeFrozen && !state.createLocked && !state.removeLocked &&
				state.clones.join(',') === '1,3,2' && state.total === '4'),
			thawPrunesNewestConnectedClone: !o.thawedLiveLimit.createFrozen && !o.thawedLiveLimit.removeFrozen &&
				o.thawedLiveLimit.createLocked && !o.thawedLiveLimit.removeLocked &&
				o.thawedLiveLimit.clones.join(',') === '1,2' && o.thawedLiveLimit.total === '3',
		};
	} catch (error) { report.errors.push(error.stack); }
	finally {
		const closeServer = () => server.listening && new Promise((resolve, reject) => {
			server.close(error => error ? reject(error) : resolve());
		});
		for (const close of [() => context?.close(), () => browser?.close(), closeServer]) {
			try { await close(); } catch (error) { report.errors.push(error.stack); }
		}
		try { report.finalBundleHash = hash(readFileSync(bundlePath)); } catch (error) { report.errors.push(error.stack); }
		report.checks = {
			correctBrowser: report.browserVersion === CHROME_VERSION,
			noExperimentalFlags: Boolean(report.commandLine) && !report.commandLine.some(argument =>
				/^--(enable-features|enable-blink-features|js-flags|enable-experimental)/.test(argument)),
			behavior: Boolean(report.behaviorChecks) && Object.values(report.behaviorChecks).every(Boolean),
			exactUnchangedBundle: Boolean(report.bundleHash) && report.bundleHash === report.servedBundleHash &&
				report.bundleHash === report.finalBundleHash,
			noRuntimeOrHarnessErrors: report.errors.length === 0 && report.pageErrors.length === 0 &&
				!report.console.some(item => item.type === 'error'),
			noFailedOrExternalRequests: report.failedRequests.length === 0 && report.externalRequests.length === 0,
		};
		report.passed = Object.values(report.checks).every(Boolean);
		if (!report.passed) process.exitCode = 1;
		writeFileSync(join(outputDirectory, 'report.json'), JSON.stringify(report, null, 2) + '\n');
		printBrowserReport(report);
	}
})();
