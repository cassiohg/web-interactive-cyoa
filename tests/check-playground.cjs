const { chromium } = require('playwright');
const { CHROME_VERSION, ensureChrome } = require('./setup-chrome.cjs');
const { mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const { join, resolve } = require('node:path');
const { tmpdir } = require('node:os');

// Keep diagnostic artifacts outside the checkout and resolve Vite's relative root from the repository.
const outputDirectory = mkdtempSync(join(tmpdir(), 'wic-check-playground-'));
const repo = resolve(__dirname, '..');
process.chdir(repo);
const files = ['playground/index.html', 'playground/playground.css', 'src/index.ts', 'vite.config.ts',
	'package.json', 'bun.lock', 'dist/wic.min.js'];
// Compare authored inputs and the bundle before and after the browser exercise.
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

		// Start the project server with captured diagnostics and a fixed local port.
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
			configFile: join(repo, 'vite.config.ts'), customLogger: logger,
			server: { host: '127.0.0.1', port: 3000, strictPort: true, open: false },
		});
		await server.listen();
		const origin = 'http://127.0.0.1:3000';
		report.origin = origin;
		report.vite = {
			version: require('vite/package.json').version,
			root: server.config.root, open: server.config.server.open, buildTarget: server.config.build.target,
		};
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
		// Load all authored resources and measure execution of the runtime source module.
		const cdp = await context.newCDPSession(page);
		await cdp.send('Profiler.enable');
		await cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
		const cssPromise = page.waitForResponse(response => new URL(response.url()).pathname === '/playground.css');
		const sourcePromise = page.waitForResponse(response => new URL(response.url()).pathname === '/src/index.ts');
		const htmlResponse = await page.goto(origin, { waitUntil: 'networkidle', timeout: 30000 });
		const [cssResponse, sourceResponse] = await Promise.all([cssPromise, sourcePromise]);
		report.resourceStatus = { html: htmlResponse.status(), css: cssResponse.status(), source: sourceResponse.status() };
		report.sourceResponseContainsCreateRoot = (await sourceResponse.text()).includes('createRoot');
		report.page = await page.evaluate(() => ({
			title: document.title, heading: document.querySelector('h1')?.textContent,
			stylesheet: document.querySelector('link[rel="stylesheet"]')?.getAttribute('href'),
			sourceScript: [...document.scripts].find(script => script.getAttribute('src') === '/src/index.ts')?.type,
			rootColor: getComputedStyle(document.documentElement).color,
			rootBackground: getComputedStyle(document.documentElement).backgroundColor,
			headingFontSize: getComputedStyle(document.querySelector('h1')).fontSize,
			bodyMargin: getComputedStyle(document.body).margin,
			mainWidth: document.querySelector('main').getBoundingClientRect().width,
			viteErrorOverlay: !!document.querySelector('vite-error-overlay'),
			readyState: document.readyState,
		}));
		report.headingVisible = await page.getByRole('heading', { name: 'Runtime foundation' }).isVisible();
		const coverage = await cdp.send('Profiler.takePreciseCoverage');
		const entry = coverage.result.find(script => script.url === `${origin}/src/index.ts`);
		report.entryCoverage = entry ? {
			url: entry.url, functions: entry.functions.length,
			executedFunctions: entry.functions.filter(fn => fn.ranges.some(range => range.count > 0)).length,
			topLevelCount: entry.functions[0]?.ranges[0]?.count,
		} : null;
		await cdp.send('Profiler.stopPreciseCoverage');
		report.screenshot = join(outputDirectory, 'playground.png');
		await page.screenshot({ path: report.screenshot, fullPage: true });
		// Check the rendered page, runtime execution, browser version, and absence of unexpected traffic or errors.
		report.checks = {
			correctBrowser: report.browserVersion === CHROME_VERSION,
			viteUsesPlayground: server.config.root.endsWith('/playground') && server.config.server.open === false,
			viteTargetsChrome132: server.config.build.target === 'chrome132',
			resourcesLoaded: Object.values(report.resourceStatus).every(status => status === 200),
			pageContent: report.page.title === 'WIC exercise page' && report.page.heading === 'Runtime foundation',
			stylesheetApplied: report.page.stylesheet === '/playground.css' && report.page.rootColor === 'rgb(32, 36, 42)'
				&& report.page.rootBackground === 'rgb(243, 240, 232)' && report.page.headingFontSize === '80px'
				&& report.page.bodyMargin === '0px' && report.page.mainWidth === 960 && report.headingVisible,
			sourceModuleExecuted: report.page.sourceScript === 'module' && report.sourceResponseContainsCreateRoot
				&& report.entryCoverage?.topLevelCount > 0 && report.entryCoverage?.executedFunctions > 1,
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
		console.log(JSON.stringify(report, null, 2));
	}
})();
