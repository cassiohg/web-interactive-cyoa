const { chromium } = require('playwright');
const { CHROME_VERSION, ensureChrome } = require('./fixtures/setup-chrome.cjs');
const { printBrowserReport } = require('./fixtures/browser-report.cjs');
const { createServer } = require('node:http');
const { mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');

// Check the distributed script itself; keep generated fixtures and reports outside the checkout.
const repo = resolve(__dirname, '..');
const root = mkdtempSync(join(tmpdir(), 'wic-check-runtime-'));
const bundlePath = join(repo, 'dist/wic.min.js');
const bundle = readFileSync(bundlePath);
const hash = value => createHash('sha256').update(value).digest('hex');
const expectedHash = hash(bundle);
const headScripts = {
	'inline-head': `<script data-wic-loaded>\n${bundle}\n</script>`,
	'external-head': '<script src="/wic.min.js"></script>',
	'render-blocking-head': '<script async blocking="render" src="/wic.min.js"></script>',
};
const cases = ['parser', 'deferred', ...Object.keys(headScripts), 'during-dcl', 'after-dcl', 'after-load'];
const closingMarkup = '\n\t</body>\n</html>';
const authoredDebug = [
	{ element: 'first', keep: ' t ' },
	{ element: 'later', keep: 'false' },
];
const initializedDebug = [{ element: 'first', keep: 't' }];
const editedDebug = [
	{ element: 'first', keep: 'false' },
	{ element: 'added', keep: 'true' },
];
const indexToken = '👩‍💻';

// Insert the unchanged artifact synchronously inside native DCL without exposing WIC internals.
function installDuringDcl(source) {
	document.addEventListener('DOMContentLoaded', () => {
		const script = document.createElement('script');
		script.textContent = source;
		document.head.append(script);
	}, { once: true });
}

function observeHeadStartup() {
	document.addEventListener('load', event => {
		if (event.target.getAttribute?.('src') === '/wic.min.js') event.target.dataset.wicLoaded = 'true';
	}, true);
	const observer = new MutationObserver(() => {
		if (document.querySelector('#runtime-instance button strong')?.textContent !== 'Authored title'
			|| document.getElementById('runtime-total')?.textContent !== '5:0') return;
		performance.mark('wic-fixture-initialized');
		observer.disconnect();
	});
	observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true });
}

function fixture(name) {
	const headScript = headScripts[name];
	const headMarkup = headScript ? `
		<script>(${observeHeadStartup.toString()})();</script>
		${headScript}
		<link rel="stylesheet" href="/style-gate.css?case=${name}" />
		<script defer src="/script-gate.js?case=${name}"></script>` : '';
	let scripts = '';
	if (name === 'parser' || name === 'deferred') {
		const defer = name === 'deferred' ? ' defer' : '';
		const references = defer ? `		<script>
			const fixtureInstance = document.getElementById('runtime-instance');
			const fixtureFirstChild = fixtureInstance.firstElementChild;
		</script>\n` : '';
		// The load marker belongs to the fixture. The following blocked script keeps native DCL pending.
		scripts = `${references}		<script${defer} src="/wic.min.js" onload="document.body.dataset.wicLoaded='true'"></script>
		<script${defer} src="/script-gate.js?case=${name}"></script>`;
	} else if (name === 'during-dcl') {
		const code = JSON.stringify(bundle.toString()).replace(/</g, '\\u003c');
		scripts = `		<script>(${installDuringDcl.toString()})(${code});</script>`;
	}
	return `<!doctype html>
<html lang="en"${headScript ? ' style="color: black; display: block !important"' : ''}>
	<head>
		<meta charset="utf-8" />
		<link rel="icon" href="data:," />
		<title>WIC initialization: ${name}</title>${headMarkup}
	</head>
	<body>
		<wic-debug data-fixture="first" keep-configurations=" t "></wic-debug>
		<wic-debug data-fixture="later" keep-configurations="false"></wic-debug>
		<wic-settings $="${indexToken}"></wic-settings>
		<wic-settings $="🪙"></wic-settings>
		<template id="runtime-choice" ${indexToken}>
			<button type="button" id="pick${indexToken}" wic-dynamic="id"><placeholder for="title">Pick</placeholder></button>
		</template>
		<div index>
			<runtime-choice id="runtime-instance" selectable contributions="gold += 3; picks += 1">
				<replacement for="title"><strong>Authored title</strong></replacement>
			</runtime-choice>
			<runtime-choice id="runtime-forced" force-select="true" contributions="gold += 5"></runtime-choice>
		</div>
		<wic-show id="runtime-total" expression="gold + ':' + picks"></wic-show>
		<wic-reset><button type="button" id="runtime-reset">Reset</button></wic-reset>
		<wic-roll id="runtime-roll" counter="rolled" min="1" max="6"><button type="button">Roll</button></wic-roll>
		<wic-reroll id="runtime-reroll" for="runtime-roll" contributions="retries += 1">
			<button type="button">Re-roll</button>
		</wic-reroll>
		<wic-show id="runtime-roll-total" expression="rolled + ':' + retries"></wic-show>
${scripts}
		<img src="/image-gate.png?case=${name}" alt="" />${closingMarkup}`;
}

const image = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
	'base64',
);
const gateResources = {
	script: { path: '/script-gate.js', type: 'application/javascript', body: '/* fixture parser/defer gate */' },
	style: { path: '/style-gate.css', type: 'text/css', body: 'html { background: white; }' },
	image: { path: '/image-gate.png', type: 'image/png', body: image },
};
const gates = new Map();
const sendGate = (response, kind) => {
	if (kind === 'html') {
		response.end(closingMarkup);
		return;
	}
	const { type, body } = gateResources[kind];
	response.writeHead(200, {
		'Content-Type': type,
		'Cache-Control': 'no-store',
	});
	response.end(body);
};
const release = (name, kind) => {
	const gate = gates.get(name)[kind];
	gate.open = true;
	for (const response of gate.responses) if (!response.destroyed) sendGate(response, kind);
	gate.responses.length = 0;
};

// Fixture gates control native event ordering while the harness observes document state.
const serverRequests = [];
const server = createServer((request, response) => {
	const url = new URL(request.url, 'http://fixture');
	serverRequests.push(url.pathname + url.search);
	const kind = Object.keys(gateResources).find(kind => gateResources[kind].path === url.pathname);
	if (kind) {
		const gate = gates.get(url.searchParams.get('case'))?.[kind];
		if (gate?.open) sendGate(response, kind);
		else if (gate) gate.responses.push(response);
		else { response.writeHead(404); response.end(); }
		return;
	}
	const name = cases.find(name => url.pathname === `/${name}.html`);
	const body = name ? fixture(name) : url.pathname === '/wic.min.js' ? bundle : null;
	response.writeHead(body === null ? 404 : 200, {
		'Content-Type': name ? 'text/html; charset=utf-8' : 'application/javascript; charset=utf-8',
		'Cache-Control': 'no-store',
	});
	if (headScripts[name]) {
		// Leave the response open after streaming the authored body so visibility can be checked before parsing finishes.
		response.write(body.slice(0, -closingMarkup.length));
		gates.get(name).html.responses.push(response);
	} else {
		response.end(body ?? 'Not found');
	}
});

const launchArgs = [
	'--headless=new', '--remote-debugging-pipe', '--no-startup-window',
	`--user-data-dir=${join(root, 'profile')}`,
	'--enable-automation', '--no-first-run', '--no-default-browser-check',
	'--disable-background-networking', '--disable-component-update', '--disable-default-apps',
	'--disable-extensions', '--disable-sync', '--disable-dev-shm-usage',
];
const report = {
	outputDirectory: root, bundlePath, bundleBytes: bundle.length, bundleHash: expectedHash,
	launchArgs, cases: [], cleanupErrors: [],
	playwright: require('playwright/package.json').version,
};
let browser;

async function snapshot(page, references = null) {
	return page.evaluate(references => {
		const instance = document.getElementById('runtime-instance');
		const child = instance.firstElementChild;
		const later = document.getElementById('later-choice');
		return {
			debug: [...document.querySelectorAll('wic-debug')].map(element => ({
				element: element.getAttribute('data-fixture'),
				keep: element.getAttribute('keep-configurations'),
			})),
			settings: [...document.querySelectorAll('wic-settings')].map(element => element.getAttribute('$')),
			template: {
				tag: child.localName, id: child.getAttribute('id'), title: child.textContent.trim(),
				sameInstance: references ? instance === references.instance : null,
				sameFirstChild: references ? child === references.firstChild : null,
			},
			forcedButtonId: document.querySelector('#runtime-forced button')?.id ?? null,
			later: later ? { tag: later.firstElementChild.localName, title: later.textContent.trim() } : null,
		};
	}, references);
}

async function snapshotStartup(page) {
	return page.evaluate(() => {
		const root = document.documentElement;
		const navigation = performance.getEntriesByType('navigation')[0];
		const stylesheet = document.querySelector('link[rel="stylesheet"]');
		return {
			readyState: document.readyState,
			nativeDclStarted: navigation.domContentLoadedEventStart > 0,
			nativeLoadStarted: navigation.loadEventStart > 0,
			hidden: root.hasAttribute('hidden'),
			display: root.style.getPropertyValue('display'),
			displayPriority: root.style.getPropertyPriority('display'),
			color: root.style.color,
			computedDisplay: getComputedStyle(root).display,
			stylesheetPending: stylesheet !== null && stylesheet.sheet === null,
			total: document.getElementById('runtime-total').textContent,
			firstContentfulPaint: performance.getEntriesByName('first-contentful-paint', 'paint')[0]?.startTime ?? null,
		};
	});
}

async function snapshotSelection(page) {
	return page.evaluate(() => ({
		total: document.getElementById('runtime-total').textContent,
		selected: document.getElementById('runtime-instance').classList.contains('selected'),
	}));
}

async function observePublications(page) {
	return page.evaluateHandle(() => {
		const values = [];
		const observer = new MutationObserver(records => {
			// Record every published text node, including writes delivered together in one callback.
			for (const record of records) {
				for (const node of record.addedNodes) values.push(node.textContent);
			}
		});
		observer.observe(document.getElementById('runtime-total'), { childList: true });
		return { observer, values };
	});
}

async function checkCase(context, origin, name) {
	const page = await context.newPage();
	page.setDefaultTimeout(10000);
	const result = { name, console: [], pageErrors: [], failedRequests: [], externalRequests: [] };
	report.cases.push(result);
	page.on('console', message => result.console.push({ type: message.type(), text: message.text() }));
	page.on('pageerror', error => result.pageErrors.push(String(error)));
	page.on('requestfailed', request => result.failedRequests.push(request.url()));
	await page.route('**/*', route => {
		if (new URL(route.request().url()).origin === origin) return route.continue();
		result.externalRequests.push(route.request().url());
		return route.abort();
	});
	gates.set(name, {
		html: { open: false, responses: [] },
		script: { open: false, responses: [] },
		style: { open: false, responses: [] },
		image: { open: name === 'after-load', responses: [] },
	});
	try {
		const parser = name === 'parser';
		const deferred = name === 'deferred';
		const renderBlocking = Boolean(headScripts[name]);
		const stillParsing = parser || renderBlocking;
		const beforeNativeDcl = deferred || renderBlocking;
		const afterLoad = name === 'after-load';
		let authoredReferences;
		await page.goto(`${origin}/${name}.html`, {
			waitUntil: parser || beforeNativeDcl ? 'commit' : afterLoad ? 'load' : 'domcontentloaded',
		});
		if (stillParsing) {
			// WIC has executed while the next parser script or the end of the HTML is held.
			await page.waitForFunction(renderBlocking => renderBlocking
				? document.querySelector('script[data-wic-loaded]') && document.getElementById('runtime-total')
				: document.body?.dataset.wicLoaded === 'true', renderBlocking);
			authoredReferences = await page.evaluateHandle(() => {
				const instance = document.getElementById('runtime-instance');
				return { instance, firstChild: instance.firstElementChild };
			});
			result.beforeParseCompletion = await snapshot(page, authoredReferences);
			result.whileParsing = await snapshotStartup(page);
			await page.evaluate(async () => {
				document.dispatchEvent(new Event('readystatechange'));
				document.dispatchEvent(new Event('DOMContentLoaded', { bubbles: true }));
				window.dispatchEvent(new Event('load'));
				await Promise.resolve();
			});
			result.afterSyntheticEvents = await snapshot(page, authoredReferences);
			release(name, renderBlocking ? 'html' : 'script');
			if (parser) await page.waitForLoadState('domcontentloaded');
		} else if (deferred) {
			await page.waitForFunction(() => document.body?.dataset.wicLoaded === 'true');
			authoredReferences = await page.evaluateHandle(() => ({ instance: fixtureInstance, firstChild: fixtureFirstChild }));
		} else if (name !== 'during-dcl') {
			// This document's real DCL has already happened; adding WIC must not wait for it again.
			authoredReferences = await page.evaluateHandle(() => {
				const instance = document.getElementById('runtime-instance');
				return { instance, firstChild: instance.firstElementChild };
			});
			result.beforeLateEntry = await snapshot(page, authoredReferences);
			await page.addScriptTag({ url: `${origin}/wic.min.js` });
		}

		// Wait for the prepared template and initial reactive display while the image keeps native load pending.
		await page.waitForFunction(() => {
			return document.querySelector('#runtime-instance button strong')?.textContent === 'Authored title'
				&& document.getElementById('runtime-total').textContent === '5:0';
		});
		result.initialized = await snapshot(page, authoredReferences);
		result.startup = await snapshotStartup(page);
		result.processedWithLoadHeld = !afterLoad && !gates.get(name).image.open && !result.startup.nativeLoadStarted;
		const choice = page.locator('#runtime-instance button');
		const total = page.locator('#runtime-total');
		if (renderBlocking) {
			result.stylesheetRequestHeld = serverRequests.includes(`${gateResources.style.path}?case=${name}`)
				&& !gates.get(name).style.open;
			// Dispatch clicks before native DCL while the stylesheet and deferred script are still held.
			result.totalsBeforeDcl = [await total.textContent()];
			for (const expected of ['8:1', '5:0']) {
				await choice.evaluate(button => button.click());
				await page.waitForFunction(value => document.getElementById('runtime-total').textContent === value,
					expected, { polling: 20 });
				result.totalsBeforeDcl.push(await total.textContent());
			}
			release(name, 'style');
			await page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint', 'paint').length > 0);
			result.paint = await page.evaluate(() => ({
				initialized: performance.getEntriesByName('wic-fixture-initialized', 'mark')[0]?.startTime ?? null,
				firstContentful: performance.getEntriesByName('first-contentful-paint', 'paint')[0].startTime,
			}));
		}
		const preparedReferences = await page.evaluateHandle(() => {
			const instance = document.getElementById('runtime-instance');
			return { instance, firstChild: instance.firstElementChild };
		});

		// Later authored changes must survive the pending native events and a subsequent task checkpoint.
		await page.evaluate(() => {
			document.querySelector('wic-debug').setAttribute('keep-configurations', 'false');
			const added = document.createElement('wic-debug');
			added.setAttribute('data-fixture', 'added');
			added.setAttribute('keep-configurations', 'true');
			document.body.append(added);
			// The title edit exposes re-expansion; the ordinary insertion must remain authored.
			document.querySelector('#runtime-instance button').textContent = 'Edited title';
			const later = document.createElement('runtime-choice');
			later.id = 'later-choice';
			later.innerHTML = '<replacement for="title"><strong>Later authored title</strong></replacement>';
			document.body.append(later);
		});
		if (beforeNativeDcl) release(name, 'script');
		release(name, 'image');
		await page.waitForLoadState('load');
		await page.evaluate(() => new Promise(resolve => {
			const channel = new MessageChannel();
			channel.port1.onmessage = () => {
				channel.port1.close();
				channel.port2.close();
				resolve();
			};
			channel.port2.postMessage(null);
		}));
		result.afterEditsAndLoad = await snapshot(page, preparedReferences);

		// A trusted pointer click exercises the delegated handler and Chrome's native DOM publication.
		const publications = await observePublications(page);
		await choice.click();
		await page.waitForFunction(() => document.getElementById('runtime-total').textContent === '8:1');
		result.afterClick = await snapshotSelection(page);
		result.publications = await publications.evaluate(({ observer, values }) => {
			observer.disconnect();
			return values;
		});
		await publications.dispose();

		// One loading mode also exercises the real browser crypto API through a wic-roll and its paired wic-reroll.
		if (parser) {
			await page.locator('#runtime-roll button').click();
			await page.waitForFunction(() => /^[1-6]:0$/.test(document.getElementById('runtime-roll-total').textContent));
			result.nativeRoll = await page.locator('#runtime-roll-total').textContent();
			await page.locator('#runtime-reroll button').click();
			await page.waitForFunction(() => /^[1-6]:1$/.test(document.getElementById('runtime-roll-total').textContent));
			result.nativeReroll = await page.locator('#runtime-roll-total').textContent();
		}

		await page.locator('#runtime-reset').click();
		await page.waitForFunction(() => document.getElementById('runtime-total').textContent === '5:0');
		result.afterReset = await snapshotSelection(page);
		if (parser) result.rollAfterReset = await page.locator('#runtime-roll-total').textContent();
		await choice.click();
		await page.waitForFunction(() => document.getElementById('runtime-total').textContent === '8:1');
		result.afterResetAndClick = await snapshotSelection(page);

		// The same small fixture exposes early, completed and repeated initialization in every loading mode.
		const stillAuthored = value => isDeepStrictEqual(value.debug, authoredDebug)
			&& isDeepStrictEqual(value.settings, [indexToken, '🪙'])
			&& isDeepStrictEqual(value.template, {
				tag: 'replacement', id: null, title: 'Authored title', sameInstance: true, sameFirstChild: true,
			}) && value.forcedButtonId === null && value.later === null;
		const selected = { total: '8:1', selected: true };
		result.checks = {
			unchangedWhileParsing: !stillParsing || (
				result.whileParsing.readyState === 'loading' && stillAuthored(result.beforeParseCompletion)
			),
			syntheticEventsDoNotInitialize: !stillParsing || stillAuthored(result.afterSyntheticEvents),
			initializedBeforeNativeDcl: !beforeNativeDcl || (
				result.startup.readyState === 'interactive' && !result.startup.nativeDclStarted
				&& result.startup.total === '5:0'
			),
			ordinaryStartupLeavesPageVisible: (!parser || (
				!result.whileParsing.hidden && result.whileParsing.computedDisplay !== 'none'
			)) && (!deferred || (
				!result.startup.hidden && result.startup.computedDisplay !== 'none'
			)),
			renderBlockingHeadHidesWhileParsing: !renderBlocking || (
				result.whileParsing.hidden && result.whileParsing.display === 'none'
				&& result.whileParsing.displayPriority === 'important' && result.whileParsing.computedDisplay === 'none'
				&& result.whileParsing.firstContentfulPaint === null
			),
			renderBlockingHeadRestoresAuthoredRoot: !renderBlocking || (
				!result.startup.hidden && result.startup.display === 'block'
				&& result.startup.displayPriority === 'important'
				&& result.startup.computedDisplay === 'block' && result.startup.color === 'black'
			),
			initializesAndWiresClicksWithStylesheetPending: !renderBlocking || (
				result.stylesheetRequestHeld && result.startup.stylesheetPending
				&& isDeepStrictEqual(result.totalsBeforeDcl, ['5:0', '8:1', '5:0'])
			),
			firstContentfulPaintFollowsInitialization: !renderBlocking || (
				result.paint.initialized !== null && result.paint.firstContentful >= result.paint.initialized
			),
			lateFixtureStillAuthored: !result.beforeLateEntry || stillAuthored(result.beforeLateEntry),
			initialDebugProcessed: isDeepStrictEqual(result.initialized.debug, initializedDebug),
			substitutionSettingsReadBeforeExpansion: isDeepStrictEqual(result.initialized.settings, [indexToken])
				&& result.initialized.forcedButtonId === 'pick1',
			initialTemplateExpanded: isDeepStrictEqual(result.initialized.template, {
				tag: 'button', id: 'pick0', title: 'Authored title',
				sameInstance: authoredReferences ? true : null, sameFirstChild: authoredReferences ? false : null,
			}),
			initialStateSettled: result.startup.total === '5:0',
			doesNotWaitForWindowLoad: afterLoad || result.processedWithLoadHeld,
			noSecondPassAfterEditsAndLoad: isDeepStrictEqual(result.afterEditsAndLoad.debug, editedDebug)
				&& isDeepStrictEqual(result.afterEditsAndLoad.settings, [indexToken]),
			noSecondTemplatePassAfterEditsAndLoad: isDeepStrictEqual(result.afterEditsAndLoad.template, {
				tag: 'button', id: 'pick0', title: 'Edited title', sameInstance: true, sameFirstChild: true,
			}) && isDeepStrictEqual(result.afterEditsAndLoad.later, {
				tag: 'replacement', title: 'Later authored title',
			}),
			nativeClickPublishesDisplay: isDeepStrictEqual(result.afterClick, selected)
				&& result.publications.length > 0 && result.publications.every(value => value === selected.total),
			nativeBrowserRollIsInRange: !parser || /^[1-6]:0$/.test(result.nativeRoll),
			nativeBrowserRerollIsInRange: !parser || /^[1-6]:1$/.test(result.nativeReroll),
			resetRestoresInitialState: isDeepStrictEqual(result.afterReset, { total: '5:0', selected: false })
				&& (!parser || result.rollAfterReset === '0:0'),
			clicksResumeAfterReset: isDeepStrictEqual(result.afterResetAndClick, selected),
			noRuntimeErrors: result.pageErrors.length === 0 && !result.console.some(message => message.type === 'error'),
			noFailedOrExternalRequests: result.failedRequests.length === 0 && result.externalRequests.length === 0,
		};
		result.passed = Object.values(result.checks).every(Boolean);
	} catch (error) {
		result.error = { message: error.message, stack: error.stack };
		result.passed = false;
	} finally {
		for (const kind of Object.keys(gates.get(name))) release(name, kind);
		await page.close();
	}
}

(async () => {
	try {
		// Prepare the pinned browser before starting fixture resources.
		report.browserExecutable = await ensureChrome();

		// Preserve the exact HTML used by each case before starting its isolated loopback server/browser.
		for (const name of cases) writeFileSync(join(root, `${name}.html`), fixture(name));
		await new Promise((resolve, reject) => {
			server.once('error', reject);
			server.listen(0, '127.0.0.1', resolve);
		});
		const origin = `http://127.0.0.1:${server.address().port}`;
		report.origin = origin;
		browser = await chromium.launch({
			executablePath: report.browserExecutable, ignoreDefaultArgs: true, args: launchArgs, timeout: 20000,
		});
		report.browserVersion = browser.version();
		const cdp = await browser.newBrowserCDPSession();
		report.commandLine = (await cdp.send('Browser.getBrowserCommandLine')).arguments;
		const context = await browser.newContext({ serviceWorkers: 'block' });
		try {
			for (const name of cases) await checkCase(context, origin, name);
		} finally {
			await context.close();
		}
	} catch (error) {
		report.harnessError = { message: error.message, stack: error.stack };
	} finally {
		// Close resources and retain failures even if setup or a page check never completes.
		try { if (browser) await browser.close(); }
		catch (error) { report.cleanupErrors.push(String(error)); }
		for (const pair of gates.values()) {
			for (const gate of Object.values(pair)) for (const response of gate.responses) response.destroy();
		}
		try { if (server.listening) await new Promise(resolve => server.close(resolve)); }
		catch (error) { report.cleanupErrors.push(String(error)); }
		report.finalBundleHash = hash(readFileSync(bundlePath));
		report.serverRequests = serverRequests;
		report.checks = {
			correctBrowser: report.browserVersion === CHROME_VERSION,
			noExperimentalFlags: Boolean(report.commandLine) && !report.commandLine.some(argument =>
				/^--(enable-features|enable-blink-features|js-flags|enable-experimental)/.test(argument)),
			allCasesPassed: report.cases.length === cases.length && report.cases.every(item => item.passed),
			unchangedBundle: report.finalBundleHash === expectedHash,
			noHarnessOrCleanupErrors: !report.harnessError && report.cleanupErrors.length === 0,
		};
		report.passed = Object.values(report.checks).every(Boolean);
		if (!report.passed) process.exitCode = 1;
		writeFileSync(join(root, 'report.json'), JSON.stringify(report, null, 2) + '\n');
		printBrowserReport(report);
	}
})();
