const { chromium } = require('playwright');
const { CHROME_VERSION, ensureChrome } = require('./fixtures/setup-chrome.cjs');
const { printBrowserReport } = require('./fixtures/browser-report.cjs');
const { mkdirSync, mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const { join, resolve } = require('node:path');
const { tmpdir } = require('node:os');

const fixture = `<!doctype html>
<html lang="en">
<head>
	<meta charset="utf-8">
	<title>WIC Vite integration</title>
	<link rel="icon" href="data:,">
	<style>
		my-choice { color: rgb(25, 88, 64); }
	</style>
	<script type="module" src="/src/index.ts"></script>
</head>
<body>
	<template id="my-choice"><span>Expanded</span></template>
	<my-choice></my-choice>
</body>
</html>`;

// Serve only the generated page from the fixture directory. Keep the profile, Vite cache and reports beside it.
const outputDirectory = mkdtempSync(join(tmpdir(), 'wic-check-vitedev-'));
const fixtureRoot = join(outputDirectory, 'fixture');
const repo = resolve(__dirname, '..');
const files = ['tests/check-vitedev.cjs', 'src/index.ts', 'vite.config.ts', 'package.json', 'bun.lock'];
// Compare the fixture and project inputs before and after the browser exercise.
const hashes = () => Object.fromEntries(files.map(file => [file,
	createHash('sha256').update(readFileSync(join(repo, file))).digest('hex')]));
const launchArgs = [
	'--headless=new', '--remote-debugging-pipe', '--no-startup-window',
	`--user-data-dir=${join(outputDirectory, 'profile')}`, '--enable-automation', '--no-first-run',
	'--no-default-browser-check', '--disable-background-networking', '--disable-component-update',
	'--disable-default-apps', '--disable-extensions', '--disable-sync', '--disable-dev-shm-usage',
];
const report = {
	outputDirectory, launchArgs, initialHashes: hashes(), requests: [], responses: [], failedRequests: [],
	pageErrors: [], console: [], externalRequests: [], viteLogs: [], webSockets: [],
};
let browser;
let server;

(async () => {
	try {
		// Prepare the pinned browser before starting Vite.
		report.browserPath = await ensureChrome();

		// Vite reads the embedded page as a normal HTML entry and resolves /src through the project's configuration.
		mkdirSync(fixtureRoot);
		writeFileSync(join(fixtureRoot, 'index.html'), fixture);
		const { createServer, createLogger } = await import('vite');
		const logger = createLogger();
		for (const level of ['info', 'warn', 'warnOnce', 'error']) {
			const original = logger[level].bind(logger);
			logger[level] = (message, options) => {
				report.viteLogs.push({ level, message: String(message), error: options?.error?.message });
				original(message, options);
			};
		}
		server = await createServer({
			root: fixtureRoot, configFile: join(repo, 'vite.config.ts'), customLogger: logger,
			cacheDir: join(outputDirectory, 'vite-cache'),
			server: { host: '127.0.0.1', port: 0, open: false },
		});
		report.vite = {
			version: require('vite/package.json').version,
			root: server.config.root, open: server.config.server.open, buildTarget: server.config.build.target,
		};

		// Let the operating system assign an available loopback port for this run.
		await server.listen();
		const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
		report.origin = origin;

		// Launch the pinned browser with explicit flags and capture browser and network diagnostics.
		browser = await chromium.launch({
			executablePath: report.browserPath, ignoreDefaultArgs: true, args: launchArgs, timeout: 20000,
		});
		report.browserVersion = browser.version();
		const browserCDP = await browser.newBrowserCDPSession();
		report.commandLine = (await browserCDP.send('Browser.getBrowserCommandLine')).arguments;
		const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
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
		page.on('websocket', socket => report.webSockets.push(socket.url()));

		// The fixture starts with an empty instance. Only WIC's source entry can expand it after imports resolve.
		await page.goto(origin, { waitUntil: 'networkidle', timeout: 30000 });
		const status = path => report.responses.find(response => new URL(response.url).pathname === path)?.status ?? null;
		report.resourceStatus = { html: status('/'), source: status('/src/index.ts') };
		report.page = await page.evaluate(() => {
			const choice = document.querySelector('my-choice');
			return {
				color: choice && getComputedStyle(choice).color,
				expandedText: choice?.querySelector(':scope > span')?.textContent ?? null,
				sourceScript: document.querySelector('script[src="/src/index.ts"]')?.type,
				viteErrorOverlay: !!document.querySelector('vite-error-overlay'),
			};
		});
		report.screenshot = join(outputDirectory, 'fixture.png');
		await page.screenshot({ path: report.screenshot, fullPage: true });
		// Check the rendered page, runtime execution, browser version, and absence of unexpected traffic or errors.
		report.checks = {
			correctBrowser: report.browserVersion === CHROME_VERSION,
			viteUsesFixture: resolve(server.config.root) === fixtureRoot && server.config.server.open === false,
			viteTargetsChrome132: server.config.build.target === 'chrome132',
			resourcesLoaded: Object.values(report.resourceStatus).every(status => status === 200),
			embeddedStyleApplied: report.page.color === 'rgb(25, 88, 64)',
			sourceModuleExecuted: report.page.sourceScript === 'module' && report.page.expandedText === 'Expanded',
			noBrowserErrors: report.pageErrors.length === 0 && !report.console.some(item => item.type === 'error')
				&& !report.page.viteErrorOverlay,
			noViteErrors: !report.viteLogs.some(item => item.level === 'error'),
			noRequestFailures: report.failedRequests.length === 0
				&& report.responses.every(response => response.status < 400),
			noExternalRequests: report.externalRequests.length === 0,
			noExperimentalFlags: !report.commandLine.some(arg =>
				/^--(enable-features|enable-blink-features|js-flags|enable-experimental)/.test(arg)),
		};
		report.passed = Object.values(report.checks).every(Boolean);
		if (!report.passed) process.exitCode = 1;
	} catch (error) {
		// Preserve a failed run's diagnostic details in the same report as successful runs.
		report.harnessError = { message: error.message, stack: error.stack };
		report.passed = false;
		process.exitCode = 1;
	} finally {
		// Close launched resources, verify checkout inputs are unchanged, and retain diagnostics for review.
		if (browser) await browser.close();
		if (server) await server.close();
		report.finalHashes = hashes();
		report.filesUnchanged = JSON.stringify(report.initialHashes) === JSON.stringify(report.finalHashes);
		if (!report.filesUnchanged) { report.passed = false; process.exitCode = 1; }
		writeFileSync(join(outputDirectory, 'report.json'), JSON.stringify(report, null, 2) + '\n');
		printBrowserReport(report);
	}
})();
