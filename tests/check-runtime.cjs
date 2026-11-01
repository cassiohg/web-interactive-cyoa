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

// Only fixture gates control event ordering; the assertions below inspect WIC's debug-element effects.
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

async function snapshot(page) {
	return page.evaluate(() => [...document.querySelectorAll('wic-debug')].map(element => ({
		element: element.getAttribute('data-fixture'),
		keep: element.getAttribute('keep-configurations'),
		state: element.getAttribute('state-change'),
	})));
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
		await page.goto(`${origin}/${name}.html`, {
			waitUntil: early ? 'commit' : afterLoad ? 'load' : 'domcontentloaded',
		});
		if (early) {
			// WIC has executed, but the next blocked script prevents native DCL from occurring yet.
			await page.waitForFunction(() => document.body?.dataset.wicLoaded === 'true');
			result.beforeDcl = await snapshot(page);
			await page.evaluate(async () => {
				document.dispatchEvent(new Event('DOMContentLoaded', { bubbles: true }));
				window.dispatchEvent(new Event('load'));
				await Promise.resolve();
			});
			result.afterSyntheticEvents = await snapshot(page);
			release(name, 'script');
			await page.waitForLoadState('domcontentloaded');
		} else if (name !== 'during-dcl') {
			// This document's real DCL has already happened; adding WIC must not wait for it again.
			result.beforeLateEntry = await snapshot(page);
			await page.addScriptTag({ url: `${origin}/wic.min.js` });
		}

		// Wait for an observable WIC result. The held image keeps load pending for every pre-load case.
		await page.waitForFunction(() => {
			const elements = document.querySelectorAll('wic-debug');
			return elements.length === 1 && elements[0].getAttribute('keep-configurations') === 't'
				&& elements[0].getAttribute('state-change') === '1';
		});
		result.initialized = await snapshot(page);
		result.processedWithLoadHeld = !afterLoad && !gates.get(name).image.open;

		// Later authored changes must survive both the window load and a subsequent task checkpoint.
		await page.evaluate(() => {
			const first = document.querySelector('wic-debug');
			first.setAttribute('keep-configurations', 'false');
			first.setAttribute('state-change', 'false');
			const added = document.createElement('wic-debug');
			added.setAttribute('data-fixture', 'added');
			added.setAttribute('state-change', 'true');
			document.body.append(added);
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
		result.afterEditsAndLoad = await snapshot(page);
		result.checks = {
			unchangedBeforeNativeDcl: !early || isDeepStrictEqual(result.beforeDcl, authored),
			syntheticEventsDoNotInitialize: !early || isDeepStrictEqual(result.afterSyntheticEvents, authored),
			lateFixtureStillAuthored: !result.beforeLateEntry || isDeepStrictEqual(result.beforeLateEntry, authored),
			initialDebugProcessed: isDeepStrictEqual(result.initialized, initialized),
			doesNotWaitForWindowLoad: afterLoad || result.processedWithLoadHeld,
			noSecondPassAfterEditsAndLoad: isDeepStrictEqual(result.afterEditsAndLoad, edited),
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
		console.log(JSON.stringify(report, null, 2));
	}
})();
