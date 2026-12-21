const { chromium } = require('playwright');
const { CHROME_VERSION, ensureChrome } = require('./fixtures/setup-chrome.cjs');
const { printBrowserReport } = require('./fixtures/browser-report.cjs');
const { createServer } = require('node:http');
const { mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');

// Locate the checkout independently of the invoking directory and isolate this run's generated files.
const repo = resolve(__dirname, '..');
const root = mkdtempSync(join(tmpdir(), 'wic-check-bundle-'));
const bundlePath = join(repo, 'dist/wic.min.js');
const bundle = readFileSync(bundlePath);

// Compare the served artifact and final file with the bytes present when this check starts.
const hash = value => createHash('sha256').update(value).digest('hex');
const expectedHash = hash(bundle);

// Keep the baseline and classic-script fixture identical except for WIC's external script.
const html = script => `<!doctype html>
<html lang="en">
	<head>
		<meta charset="utf-8" />
		<title>WIC classic script loading check</title>
		<link rel="icon" href="data:," />
	</head>
	<body>
		<h1>WIC classic script loading check</h1>
		<wic-debug keep-configurations=" t " state-change=" 1 "></wic-debug>
		<wic-debug keep-configurations="false" state-change="false"></wic-debug>
${script}	</body>
</html>
`;
const fixture = html('\t\t<script src="/wic.min.js"></script>\n');
const baseline = html('');
writeFileSync(join(root, 'fixture.html'), fixture);
writeFileSync(join(root, 'baseline.html'), baseline);
const routes = new Map([
	['/fixture.html', { type: 'text/html; charset=utf-8', body: fixture }],
	['/baseline.html', { type: 'text/html; charset=utf-8', body: baseline }],
	['/wic.min.js', { type: 'application/javascript; charset=utf-8', body: bundle }],
]);
const serverRequests = [];
const server = createServer((request, response) => {
	// Serve only the two fixtures and the current bundle, recording every request.
	const route = routes.get(request.url);
	const status = route ? 200 : 404;
	serverRequests.push({ method: request.method, url: request.url, status });
	response.writeHead(status, { 'Content-Type': route?.type ?? 'text/plain', 'Cache-Control': 'no-store' });
	response.end(route?.body ?? 'Not found');
});

// Avoid optional feature switches and keep this browser profile separate from other runs.
const launchArgs = [
	'--headless=new',
	'--remote-debugging-pipe',
	'--no-startup-window',
	`--user-data-dir=${join(root, 'profile')}`,
	'--enable-automation',
	'--no-first-run',
	'--no-default-browser-check',
	'--disable-background-networking',
	'--disable-component-update',
	'--disable-default-apps',
	'--disable-extensions',
	'--disable-sync',
	'--disable-dev-shm-usage',
];
const report = {
	outputDirectory: root, bundlePath, bundleBytes: bundle.length, bundleHash: expectedHash, launchArgs,
	playwright: require('playwright/package.json').version,
	requests: [], responses: [], failedRequests: [], pageErrors: [], console: [], externalRequests: [],
};
let browser;

// Capture the page's public names without adding consumer scripts or globals to either fixture.
async function snapshot(page) {
	return page.evaluate(() => ({
		globals: Object.getOwnPropertyNames(globalThis).sort(),
		symbols: Object.getOwnPropertySymbols(globalThis).map(String).sort(),
		publicNames: Object.fromEntries(['WIC', 'wic', 'Solid', 'solid', 'jseval', 'jseEval']
			.map(name => [name, typeof globalThis[name]])),
		scripts: [...document.scripts].map(script => ({
			src: script.getAttribute('src'), type: script.getAttribute('type'),
		})),
		debugCount: document.querySelectorAll('wic-debug').length,
		debugAttributes: [...document.querySelectorAll('wic-debug')].map(element => ({
			keepConfigurations: element.getAttribute('keep-configurations'),
			stateChange: element.getAttribute('state-change'),
		})),
		readyState: document.readyState,
	}));
}

(async () => {
	try {
		// Prepare the pinned browser before starting the fixture server.
		report.browserExecutable = await ensureChrome();

		// Start the fixture server on an available loopback port before opening the browser.
		await new Promise((resolve, reject) => {
			server.once('error', reject);
			server.listen(0, '127.0.0.1', resolve);
		});
		const origin = `http://127.0.0.1:${server.address().port}`;
		report.origin = origin;

		// Launch the prepared Chrome executable and record its actual version and command line.
		browser = await chromium.launch({
			executablePath: report.browserExecutable, ignoreDefaultArgs: true, args: launchArgs, timeout: 20000,
		});
		report.browserVersion = browser.version();
		const browserCDP = await browser.newBrowserCDPSession();
		report.version = await browserCDP.send('Browser.getVersion');
		report.commandLine = (await browserCDP.send('Browser.getBrowserCommandLine')).arguments;

		// Observe loading and errors, and reject any attempted external dependency request.
		const context = await browser.newContext({ serviceWorkers: 'block' });
		context.on('request', request => report.requests.push({ url: request.url(), type: request.resourceType() }));
		context.on('requestfailed', request => {
			report.failedRequests.push({ url: request.url(), error: request.failure()?.errorText });
		});
		context.on('response', response => report.responses.push({ url: response.url(), status: response.status() }));
		await context.route('**/*', route => {
			if (new URL(route.request().url()).origin === origin) return route.continue();
			report.externalRequests.push(route.request().url());
			return route.abort();
		});
		const page = await context.newPage();
		page.on('pageerror', error => report.pageErrors.push({ message: error.message, stack: error.stack }));
		page.on('console', message => report.console.push({ type: message.type(), text: message.text() }));

		// Establish the baseline before measuring execution of the actual distributed script.
		await page.goto(`${origin}/baseline.html`, { waitUntil: 'networkidle' });
		report.baseline = await snapshot(page);
		const cdp = await context.newCDPSession(page);
		await cdp.send('Profiler.enable');
		await cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
		const scriptResponsePromise = page.waitForResponse(`${origin}/wic.min.js`);
		await page.goto(`${origin}/fixture.html`, { waitUntil: 'networkidle' });
		report.loaded = await snapshot(page);
		const scriptResponse = await scriptResponsePromise;
		report.servedBundleHash = hash(await scriptResponse.body());
		const coverage = await cdp.send('Profiler.takePreciseCoverage');
		const bundleCoverage = coverage.result.find(script => script.url === `${origin}/wic.min.js`);
		report.coverage = bundleCoverage ? {
			url: bundleCoverage.url,
			functionCount: bundleCoverage.functions.length,
			executedFunctions: bundleCoverage.functions.filter(fn => fn.ranges.some(range => range.count > 0)).length,
			topLevelCount: bundleCoverage.functions[0]?.ranges[0]?.count,
		} : null;
		await cdp.send('Profiler.stopPreciseCoverage');

		// Check initial debug processing, execution, loading isolation and the absence of public exports.
		report.addedGlobals = report.loaded.globals.filter(name => !report.baseline.globals.includes(name));
		report.removedGlobals = report.baseline.globals.filter(name => !report.loaded.globals.includes(name));
		report.addedSymbols = report.loaded.symbols.filter(name => !report.baseline.symbols.includes(name));
		report.checks = {
			correctBrowser: report.browserVersion === CHROME_VERSION,
			unchangedBundle: report.servedBundleHash === expectedHash,
			classicScriptOnly: report.loaded.scripts.length === 1 && report.loaded.scripts[0].type === null,
			bundleExecuted: report.coverage?.topLevelCount > 0 && report.coverage?.executedFunctions > 1,
			baselineDebugUnchanged: report.baseline.debugCount === 2 &&
				JSON.stringify(report.baseline.debugAttributes) === JSON.stringify([
					{ keepConfigurations: ' t ', stateChange: ' 1 ' },
					{ keepConfigurations: 'false', stateChange: 'false' },
				]),
			initialDebugProcessed: report.loaded.debugCount === 1 &&
				report.loaded.debugAttributes[0].keepConfigurations === 't' &&
				report.loaded.debugAttributes[0].stateChange === '1',
			noRuntimeErrors: report.pageErrors.length === 0 && !report.console.some(item => item.type === 'error'),
			noFailedRequests: report.failedRequests.length === 0,
			noExternalDependencies: report.externalRequests.length === 0 && report.requests.length === 3,
			noAddedPublicGlobals: report.addedGlobals.length === 0 && report.addedSymbols.length === 0,
			noWicOrDependencyGlobals: Object.values(report.loaded.publicNames).every(type => type === 'undefined'),
			noExperimentalFlags: !report.commandLine.some(arg =>
				/^--(enable-features|enable-blink-features|js-flags|enable-experimental)/.test(arg)),
		};
		report.passed = Object.values(report.checks).every(Boolean);
		if (!report.passed) process.exitCode = 1;
	} catch (error) {
		// Preserve startup or instrumentation failures alongside the ordinary assertion results.
		report.harnessError = { message: error.message, stack: error.stack };
		report.passed = false;
		process.exitCode = 1;
	} finally {
		// Close resources, detect artifact changes during the run, and retain the report outside the checkout.
		if (browser) await browser.close();
		if (server.listening) await new Promise(resolve => server.close(resolve));
		report.serverRequests = serverRequests;
		report.finalBundleHash = hash(readFileSync(bundlePath));
		report.filesUnchanged = report.finalBundleHash === expectedHash;
		if (!report.filesUnchanged) {
			report.passed = false;
			process.exitCode = 1;
		}
		writeFileSync(join(root, 'report.json'), JSON.stringify(report, null, 2) + '\n');
		printBrowserReport({ ...report, baseline: undefined, loaded: undefined });
	}
})();
