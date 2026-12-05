const { chromium } = require('playwright');
const { CHROME_VERSION, ensureChrome } = require('./setup-chrome.cjs');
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
const cases = ['parser', 'deferred', 'during-dcl', 'after-dcl', 'after-load'];
const authored = [
	{ element: 'first', keep: ' t ', state: ' 1 ' },
	{ element: 'later', keep: 'false', state: 'false' },
];
const initialized = [{ element: 'first', keep: 't', state: '1' }];
const edited = [
	{ element: 'first', keep: 'false', state: 'false' },
	{ element: 'added', keep: null, state: 'true' },
];
const authoredContent = [
	{ tag: 'replacement', attributes: { for: 'title' }, children: [
		{ tag: 'strong', attributes: {}, children: ['Authored title'] },
	] },
	{ tag: 'b', attributes: { 'data-fixture': 'authored-only' }, children: ['Authored only'] },
];
const expandedContent = [
	{ tag: 'h2', attributes: {}, children: [{ tag: 'strong', attributes: {}, children: ['Authored title'] }] },
	{ tag: 'p', attributes: {}, children: ['Default detail'] },
	{ tag: 'span', attributes: { id: '_runtime_instance_label', 'wic-dynamic': 'id' }, children: ['Scoped label'] },
];
const editedContent = [
	{ tag: 'h2', attributes: {}, children: ['Edited title'] },
	...expandedContent.slice(1),
];
const indexToken = '👩‍💻';
const indexedMarkup = `
		<template id="indexed-choice" ${indexToken}="template-marker" hide="10${indexToken} < 1">
			<span id="label${indexToken}" wic-dynamic="id"></span>
		</template>
		<div index="9" id="numbered">
			<indexed-choice id="choice${indexToken}"></indexed-choice>
			<indexed-choice id="choice${indexToken}" ${indexToken}="old-marker"></indexed-choice>
		</div>`;

// Insert the unchanged artifact synchronously inside native DCL without exposing WIC internals.
function installDuringDcl(source) {
	document.addEventListener('DOMContentLoaded', () => {
		const script = document.createElement('script');
		script.textContent = source;
		document.head.append(script);
	}, { once: true });
}

function fixture(name) {
	let scripts = '';
	if (name === 'parser' || name === 'deferred') {
		const defer = name === 'deferred' ? ' defer' : '';
		// The load marker belongs to the fixture. The following blocked script keeps native DCL pending.
		scripts = `		<script${defer} src="/wic.min.js" onload="document.body.dataset.wicLoaded='true'"></script>
		<script${defer} src="/script-gate.js?case=${name}"></script>`;
	} else if (name === 'during-dcl') {
		const code = JSON.stringify(bundle.toString()).replace(/</g, '\\u003c');
		scripts = `		<script>(${installDuringDcl.toString()})(${code});</script>`;
	}
	return `<!doctype html>
<html lang="en">
	<head>
		<meta charset="utf-8" />
		<link rel="icon" href="data:," />
		<title>WIC initialization: ${name}</title>
	</head>
	<body>
		<wic-debug data-fixture="first" keep-configurations=" t " state-change=" 1 "></wic-debug>
		<wic-debug data-fixture="later" keep-configurations="false" state-change="false"></wic-debug>
		<wic-settings @="§" $="${indexToken}"></wic-settings>
		<wic-settings @="¤" $="🪙"></wic-settings>
		<template id="runtime-choice" data-default="template" data-own="template">
			<h2><placeholder for="title">Default title</placeholder></h2>
			<p><placeholder for="detail">Default detail</placeholder></p>
			<span id="§label" wic-dynamic="id">Scoped label</span>
		</template>
		<runtime-choice id="runtime-instance" scope data-own="instance">
			<replacement for="title"><strong>Authored title</strong></replacement>
			<b data-fixture="authored-only">Authored only</b>
		</runtime-choice>
${indexedMarkup}
		<template id="reset-choice"><span class="reset-pick">Pick</span><placeholder for="body"></placeholder></template>
		<reset-choice id="reset-forced" force-select="true" contributions="gold += 5" freeze="true"
			colors="warm: gold >= 5"></reset-choice>
		<reset-choice id="reset-player" contributions="gold += 3" exclusive="equipment">
			<replacement for="body"><wic-reset><span id="reset-target">Reset</span></wic-reset></replacement>
		</reset-choice>
		<reset-choice id="reset-alternate" contributions="gold += 7" exclusive="equipment"></reset-choice>
		<wic-counter id="reset-total" expression="gold" colors="rich: gold > 5"></wic-counter>
		<wic-decrement id="runtime-decrement" for="runtime-increment"><button type="button">Remove</button></wic-decrement>
		<wic-increment id="runtime-increment" limit="2" contributions="quantity += 1">
			<button type="button">Add</button>
		</wic-increment>
		<wic-counter id="runtime-quantity" expression="quantity"></wic-counter>
${scripts}
		<img src="/image-gate.png?case=${name}" alt="" />
	</body>
</html>`;
}

const image = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
	'base64',
);
const gates = new Map();
const sendGate = (response, kind) => {
	response.writeHead(200, {
		'Content-Type': kind === 'script' ? 'application/javascript' : 'image/png',
		'Cache-Control': 'no-store',
	});
	response.end(kind === 'script' ? '/* fixture parser/defer gate */' : image);
};
const release = (name, kind) => {
	const gate = gates.get(name)[kind];
	gate.open = true;
	for (const response of gate.responses) if (!response.destroyed) sendGate(response, kind);
	gate.responses.length = 0;
};

// Only fixture gates control event ordering; the assertions inspect debug settings and actual template expansion.
const serverRequests = [];
const server = createServer((request, response) => {
	const url = new URL(request.url, 'http://fixture');
	serverRequests.push(url.pathname + url.search);
	const kind = url.pathname === '/script-gate.js' ? 'script'
		: url.pathname === '/image-gate.png' ? 'image' : null;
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
	response.end(body ?? 'Not found');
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
		// The snapshot records authored DOM structure without formatting-only text nodes.
		const content = parent => [...parent.childNodes].flatMap(node => {
			if (node.nodeType === Node.TEXT_NODE) return node.textContent.trim() ? [node.textContent.trim()] : [];
			return [{
				tag: node.localName,
				attributes: Object.fromEntries([...node.attributes].map(attribute => [attribute.name, attribute.value])),
				children: content(node),
			}];
		});
		const instance = document.getElementById('runtime-instance');
		const later = document.getElementById('later-choice');
		return {
			debug: [...document.querySelectorAll('wic-debug')].map(element => ({
				element: element.getAttribute('data-fixture'),
				keep: element.getAttribute('keep-configurations'),
				state: element.getAttribute('state-change'),
			})),
			settings: [...document.querySelectorAll('wic-settings')]
				.map(element => [element.getAttribute('@'), element.getAttribute('$')]),
			instanceAttributes: Object.fromEntries([...instance.attributes].map(attribute => [attribute.name, attribute.value])),
			template: {
				id: instance.id, scope: instance.getAttribute('scope'),
				default: instance.getAttribute('data-default'), own: instance.getAttribute('data-own'),
				content: content(instance),
				sameInstance: references ? instance === references.instance : null,
				sameFirstChild: references ? instance.firstElementChild === references.firstChild : null,
			},
			later: later ? { default: later.getAttribute('data-default'), content: content(later) } : null,
		};
	}, references);
}

function snapshotNumbered(token) {
	const scope = document.getElementById('numbered');
	return {
		index: scope.getAttribute('index'),
		templateMarker: document.getElementById('indexed-choice')?.getAttribute(token) ?? null,
		groups: [...scope.children].map(element => ({
			id: element.id, childId: element.firstElementChild?.id,
			marker: element.getAttribute(token), hide: element.getAttribute('hide'),
		})),
	};
}

async function checkStrippedIndexMarkers(context) {
	const page = await context.newPage();
	try {
		await page.setContent(`<!doctype html><wic-settings $="${indexToken}"></wic-settings>${indexedMarkup}`);
		await page.addScriptTag({ content: bundle.toString() });
		await page.waitForFunction(() => document.getElementById('label1') !== null);
		report.strippedIndexMarkers = await page.evaluate(snapshotNumbered, indexToken);
	} finally {
		await page.close();
	}
}

async function snapshotReset(page, references) {
	return page.evaluate(references => {
		const player = document.getElementById('reset-player');
		const alternate = document.getElementById('reset-alternate');
		const forced = document.getElementById('reset-forced');
		const total = document.getElementById('reset-total');
		return {
			total: total.textContent, playerSelected: player.classList.contains('selected'),
			alternateSelected: alternate.classList.contains('selected'),
			forcedSelected: forced.classList.contains('selected'), forcedFrozen: forced.classList.contains('frozen'),
			forcedWarm: forced.classList.contains('warm'), counterRich: total.classList.contains('rich'),
			quantity: document.getElementById('runtime-quantity').textContent,
			decrementLocked: document.getElementById('runtime-decrement').classList.contains('locked'),
			sameContent: player === references.player && player.firstElementChild === references.firstChild,
		};
	}, references);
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
		script: { open: false, responses: [] },
		image: { open: name === 'after-load', responses: [] },
	});
	try {
		const early = name === 'parser' || name === 'deferred';
		const afterLoad = name === 'after-load';
		let authoredReferences;
		await page.goto(`${origin}/${name}.html`, {
			waitUntil: early ? 'commit' : afterLoad ? 'load' : 'domcontentloaded',
		});
		if (early) {
			// WIC has executed, but the next blocked script prevents native DCL from occurring yet.
			await page.waitForFunction(() => document.body?.dataset.wicLoaded === 'true');
			authoredReferences = await page.evaluateHandle(() => {
				const instance = document.getElementById('runtime-instance');
				return { instance, firstChild: instance.firstElementChild };
			});
			result.beforeDcl = await snapshot(page, authoredReferences);
			await page.evaluate(async () => {
				document.dispatchEvent(new Event('DOMContentLoaded', { bubbles: true }));
				window.dispatchEvent(new Event('load'));
				await Promise.resolve();
			});
			result.afterSyntheticEvents = await snapshot(page, authoredReferences);
			release(name, 'script');
			await page.waitForLoadState('domcontentloaded');
		} else if (name !== 'during-dcl') {
			// This document's real DCL has already happened; adding WIC must not wait for it again.
			authoredReferences = await page.evaluateHandle(() => {
				const instance = document.getElementById('runtime-instance');
				return { instance, firstChild: instance.firstElementChild };
			});
			result.beforeLateEntry = await snapshot(page, authoredReferences);
			await page.addScriptTag({ url: `${origin}/wic.min.js` });
		}

		// The checkpoint waits for debug processing and expansion. The held image keeps native load pending
		// for every pre-load case.
		await page.waitForFunction(() => {
			const elements = document.querySelectorAll('wic-debug');
			const instance = document.getElementById('runtime-instance');
			return elements.length === 1 && elements[0].getAttribute('keep-configurations') === 't'
				&& elements[0].getAttribute('state-change') === '1'
				&& instance.querySelector('span')?.id === '_runtime_instance_label'
				&& instance.querySelector('h2 strong')?.textContent === 'Authored title'
				&& instance.querySelector('p')?.textContent === 'Default detail';
		});
		result.initialized = await snapshot(page, authoredReferences);
		result.numbered = await page.evaluate(snapshotNumbered, indexToken);
		result.processedWithLoadHeld = !afterLoad && !gates.get(name).image.open;
		const preparedReferences = await page.evaluateHandle(() => {
			const instance = document.getElementById('runtime-instance');
			return { instance, firstChild: instance.firstElementChild };
		});

		// Later authored changes must survive both the window load and a subsequent task checkpoint.
		await page.evaluate(() => {
			const first = document.querySelector('wic-debug');
			first.setAttribute('keep-configurations', 'false');
			first.setAttribute('state-change', 'false');
			const added = document.createElement('wic-debug');
			added.setAttribute('data-fixture', 'added');
			added.setAttribute('state-change', 'true');
			document.body.append(added);
			// The original title edit exposes re-expansion; the ordinary insertion must remain authored.
			document.querySelector('#runtime-instance h2').textContent = 'Edited title';
			const later = document.createElement('runtime-choice');
			later.id = 'later-choice';
			later.innerHTML = '<replacement for="title"><strong>Later authored title</strong></replacement>';
			document.body.append(later);
		});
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

		// Check the paired elements through native button clicks and through the reset below.
		const plus = page.locator('#runtime-increment button');
		const minus = page.locator('#runtime-decrement button');
		result.decrementInitiallyLocked = await page.locator('#runtime-decrement.locked').count() === 1;
		for (let count = 0; count < 3; count++) await plus.click();
		await page.waitForFunction(() => document.getElementById('runtime-quantity').textContent === '2');
		result.incrementAtCap = await page.locator('#runtime-increment.locked').count() === 1;
		await minus.click();
		await page.waitForFunction(() => document.getElementById('runtime-quantity').textContent === '1');
		result.incrementAfterDecrementUnlocked = await page.locator('#runtime-increment.locked').count() === 0;

		// Exercise delegated reset clicks through the built bundle after startup and runtime attribute edits.
		const resetReferences = await page.evaluateHandle(() => {
			const player = document.getElementById('reset-player');
			return { player, firstChild: player.firstElementChild };
		});
		await page.locator('#reset-player .reset-pick').click();
		await page.waitForFunction(() => document.getElementById('reset-total').textContent === '8');
		await page.evaluate(() => {
			document.getElementById('reset-forced').setAttribute('force-select', 'false');
			document.getElementById('reset-forced').setAttribute('contributions', 'gold += 100');
			document.getElementById('reset-total').setAttribute('expression', '100');
		});
		await page.locator('#reset-target').click();
		result.afterReset = await snapshotReset(page, resetReferences);
		await page.locator('#reset-target').click();
		result.afterRepeatedReset = await snapshotReset(page, resetReferences);
		await page.locator('#reset-player .reset-pick').click();
		await page.waitForFunction(() => document.getElementById('reset-total').textContent === '8');
		result.afterResetAndSelection = await snapshotReset(page, resetReferences);
		await page.locator('#reset-alternate .reset-pick').click();
		await page.waitForFunction(() => document.getElementById('reset-total').textContent === '12');
		result.afterExclusiveSwap = await snapshotReset(page, resetReferences);
		const resetState = {
			total: '5', playerSelected: false, alternateSelected: false, forcedSelected: true, forcedFrozen: true,
			forcedWarm: true, counterRich: false, quantity: '0', decrementLocked: true, sameContent: true,
		};
		// Each case checks the same authored, expanded and edited DOM contracts at its existing checkpoints.
		const stillAuthored = value => isDeepStrictEqual(value.debug, authored)
			&& isDeepStrictEqual(value.instanceAttributes, { id: 'runtime-instance', scope: '', 'data-own': 'instance' })
			&& isDeepStrictEqual(value.template, {
				id: 'runtime-instance', scope: '', default: null, own: 'instance', content: authoredContent,
				sameInstance: true, sameFirstChild: true,
			}) && value.later === null;
		const initialTemplate = result.initialized.template;
		const finalTemplate = result.afterEditsAndLoad.template;
		result.checks = {
			unchangedBeforeNativeDcl: !early || stillAuthored(result.beforeDcl),
			syntheticEventsDoNotInitialize: !early || stillAuthored(result.afterSyntheticEvents),
			lateFixtureStillAuthored: !result.beforeLateEntry || stillAuthored(result.beforeLateEntry),
			initialDebugProcessed: isDeepStrictEqual(result.initialized.debug, initialized),
			substitutionStringsReadBeforeTemplateDiscovery: isDeepStrictEqual(result.initialized.settings, [['§', indexToken]]),
			retainsEmptyIndexMarkersAndNumbersGroups: isDeepStrictEqual(result.numbered, {
				index: '',
				templateMarker: '',
				groups: [
					{ id: 'choice0', childId: 'label0', marker: '', hide: '100 < 1' },
					{ id: 'choice1', childId: 'label1', marker: '', hide: '101 < 1' },
				],
			}),
			initialTemplateExpanded: isDeepStrictEqual(initialTemplate, {
				id: 'runtime-instance', scope: '', default: 'template', own: 'instance', content: expandedContent,
				sameInstance: authoredReferences ? true : null, sameFirstChild: authoredReferences ? false : null,
			}),
			doesNotWaitForWindowLoad: afterLoad || result.processedWithLoadHeld,
			noSecondPassAfterEditsAndLoad: isDeepStrictEqual(result.afterEditsAndLoad.debug, edited),
			noSecondTemplatePassAfterEditsAndLoad: isDeepStrictEqual(finalTemplate, {
				id: 'runtime-instance', scope: '', default: 'template', own: 'instance', content: editedContent,
				sameInstance: true, sameFirstChild: true,
			}) && isDeepStrictEqual(result.afterEditsAndLoad.later, {
				default: null, content: [{ tag: 'replacement', attributes: { for: 'title' }, children: [
					{ tag: 'strong', attributes: {}, children: ['Later authored title'] },
				] }],
			}),
			incrementPairCountsClicks: result.decrementInitiallyLocked && result.incrementAtCap &&
				result.incrementAfterDecrementUnlocked,
			resetUsesSavedConfigurations: isDeepStrictEqual(result.afterReset, resetState),
			repeatedResetRebuildsContributions: isDeepStrictEqual(result.afterRepeatedReset, resetState),
			clicksResumeAfterReset: isDeepStrictEqual(result.afterResetAndSelection, {
				...resetState, total: '8', playerSelected: true, counterRich: true,
			}),
			exclusiveSwapReplacesContribution: isDeepStrictEqual(result.afterExclusiveSwap, {
				...resetState, total: '12', alternateSelected: true, counterRich: true,
			}),
			noRuntimeErrors: result.pageErrors.length === 0 && !result.console.some(message => message.type === 'error'),
			noFailedOrExternalRequests: result.failedRequests.length === 0 && result.externalRequests.length === 0,
		};
		result.passed = Object.values(result.checks).every(Boolean);
	} catch (error) {
		result.error = { message: error.message, stack: error.stack };
		result.passed = false;
	} finally {
		release(name, 'script');
		release(name, 'image');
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
			await checkStrippedIndexMarkers(context);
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
			stripsIndexMarkersAndNumbersGroups: isDeepStrictEqual(report.strippedIndexMarkers, {
				index: null,
				templateMarker: null,
				groups: [
					{ id: 'choice0', childId: 'label0', marker: null, hide: null },
					{ id: 'choice1', childId: 'label1', marker: null, hide: null },
				],
			}),
			unchangedBundle: report.finalBundleHash === expectedHash,
			noHarnessOrCleanupErrors: !report.harnessError && report.cleanupErrors.length === 0,
		};
		report.passed = Object.values(report.checks).every(Boolean);
		if (!report.passed) process.exitCode = 1;
		writeFileSync(join(root, 'report.json'), JSON.stringify(report, null, 2) + '\n');
		console.log(JSON.stringify(report, null, 2));
	}
})();
