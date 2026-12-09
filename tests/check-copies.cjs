const { chromium } = require('playwright');
const { CHROME_VERSION, ensureChrome } = require('./setup-chrome.cjs');
const { createServer } = require('node:http');
const { createHash } = require('node:crypto');
const { mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { isDeepStrictEqual } = require('node:util');

const outputDirectory = mkdtempSync(join(tmpdir(), 'wic-check-copies-'));
const bundlePath = join(__dirname, '..', 'dist', 'wic.min.js');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const launchArgs = [
	'--headless=new', '--remote-debugging-pipe', '--no-startup-window',
	`--user-data-dir=${join(outputDirectory, 'profile')}`,
	'--enable-automation', '--no-first-run', '--no-default-browser-check',
	'--disable-background-networking', '--disable-component-update', '--disable-default-apps',
	'--disable-extensions', '--disable-sync', '--disable-dev-shm-usage',
];
const report = { outputDirectory, bundlePath, cases: [], serverRequests: [], errors: [] };
const routes = new Map();
const server = createServer((request, response) => {
	const route = routes.get(request.url);
	const status = route ? 200 : 404;
	report.serverRequests.push({ path: request.url, status });
	response.writeHead(status, { 'Content-Type': route?.type ?? 'text/plain', 'Cache-Control': 'no-store' });
	response.end(route?.body ?? 'Not found');
});
let browser;
let context;

function fixture(keep, receiverFirst) {
	const red = `
<section id="red" scope>
	<my-choice id="@choice" hide="copy('@gate', 'hide') && @wood &lt; 1"></my-choice>
	<wic-counter id="@price" expression="@base + 2"></wic-counter>
</section>`;
	const blue = `
<section id="blue" scope>
	<my-choice id="@choice" hide="copy('_red_choice', 'HIDE')">
		<replacement for="body">
			<section scope id="@panel" wic-dynamic="id"><a href="#@gate" wic-dynamic="href">Link</a></section>
		</replacement>
	</my-choice>
	<my-choice id="@gate" hide="@gold &lt; 1"></my-choice>
	<my-choice id="@credit" force-select="true" contributions="@base += 3"></my-choice>
	<wic-counter id="@total" expression="2 * copy('_red_price', 'expression')"></wic-counter>
</section>`;
	return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>WIC copy check</title><link rel="icon" href="data:,">
<script defer src="/wic.min.js"></script></head>
<body>
<wic-debug keep-configurations="${keep}"></wic-debug>
<template id="my-choice"><placeholder for="body"></placeholder></template>
<template id="my-choice_1" hide="7"></template>
<my-choice data-generated hide="copy('my-choice_1', 'hide')"></my-choice>
<template id="kit-choice" lock="1 +" contributions="gold += 1; bad += 1 +; copy('rules', 'CONTRIBUTIONS-KIT'); @gold += 3">
	<b data-kit>Kit</b>
</template>
<template id="unused-choice" hide="@gold + 1"></template>
<wic-clipboard id="rules" contributions-kit="gold += 2; @gold += 2"><span data-clipboard-child>Rules</span></wic-clipboard>
${receiverFirst ? blue + red : red + blue}
<section id="kit-room" scope><kit-choice id="kit" hide="copy('unused-choice', 'hide')"></kit-choice></section>
<my-choice id="outside" contributions="copy('cycle-a', 'contributions'); tail += 4"></my-choice>
<my-choice id="cycle-a" contributions="alpha += 1; copy('cycle-b', 'contributions')"></my-choice>
<my-choice id="cycle-b" contributions="beta += 2; copy('cycle-a', 'contributions')"></my-choice>
<section id="completion-scope" scope><span data-completion data-ready="@done" wic-dynamic="data-ready"></span></section>
</body></html>`;
}

async function checkCase(origin, name, keep) {
	const result = { name, diagnostics: [], pageErrors: [], failedRequests: [], externalRequests: [] };
	report.cases.push(result);
	const page = await context.newPage();
	const messages = [];
	try {
		page.on('pageerror', error => result.pageErrors.push(error.message));
		page.on('requestfailed', request => result.failedRequests.push(request.url()));
		page.on('console', message => {
			if (message.type() === 'error' || message.type() === 'warning') messages.push(message);
		});
		await page.route('**/*', route => {
			if (new URL(route.request().url()).origin === origin) return route.continue();
			result.externalRequests.push(route.request().url());
			return route.abort();
		});

		const [response] = await Promise.all([
			page.waitForResponse(`${origin}/wic.min.js`, { timeout: 10000 }),
			page.goto(`${origin}/${name}.html`, { waitUntil: 'load', timeout: 10000 }),
		]);
		await page.waitForFunction(() =>
			document.querySelector('[data-completion]')?.getAttribute('data-ready') === '_completion_scope_done',
			undefined, { timeout: 10000 });
		result.servedBundleHash = hash(await response.body());
		result.observed = await page.evaluate(() => {
			const attribute = (id, name) => document.getElementById(id)?.getAttribute(name) ?? null;
			const contributions = id => attribute(id, 'contributions')?.split(';').map(item => item.trim()).sort() ?? null;
			return {
				generatedId: document.querySelector('[data-generated]')?.id,
				generatedHide: document.querySelector('[data-generated]')?.getAttribute('hide') ?? null,
				redHide: attribute('_red_choice', 'hide'), blueHide: attribute('_blue_choice', 'hide'),
				blueTotalExpression: attribute('_blue_total', 'expression'),
				redPrice: document.getElementById('_red_price')?.textContent,
				blueTotal: document.getElementById('_blue_total')?.textContent,
				panelHref: document.querySelector('#_blue_panel a')?.getAttribute('href'),
				directive: attribute('_blue_panel', 'wic-dynamic'),
				kitHide: attribute('kit', 'hide'), kitLock: attribute('kit', 'lock'),
				kitContributions: contributions('kit'), templateContributions: contributions('kit-choice'),
				clipboardContributions: attribute('rules', 'contributions-kit'),
				clipboardChildCount: document.getElementById('rules')?.childNodes.length ?? null,
				clipboardChildPresent: Boolean(document.querySelector('[data-clipboard-child]')),
				kitExpanded: Boolean(document.querySelector('#kit > [data-kit]')),
				templates: document.querySelectorAll('template[id]').length,
				a: contributions('cycle-a'), b: contributions('cycle-b'), outside: contributions('outside'),
			};
		});
		for (const message of messages) {
			const [prefix, payload] = message.args();
			result.diagnostics.push({
				type: message.type(), prefix: await prefix?.jsonValue(),
				...await payload?.evaluate(({ source, attributeName, reason, details, offendingPart }) =>
					({ id: source.id, attributeName, reason, details, offendingPart })),
			});
		}

		result.expected = {
			generatedId: 'my-choice_2', generatedHide: keep ? '(7)' : null,
			redHide: null, blueHide: keep ? '((_blue_gold < 1) && _blue_wood < 1)' : null,
			blueTotalExpression: keep ? '2 * (_blue_base + 2)' : null, redPrice: '2', blueTotal: '10',
			panelHref: '#__blue_panel_gate', directive: keep ? 'id' : null,
			kitHide: keep ? '(_kit_room_gold + 1)' : null, kitLock: null,
			kitContributions: keep ? ['_kit_room_gold += 3', 'gold += 2'] : null,
			templateContributions: keep ? ['@gold += 3', "copy('rules', 'CONTRIBUTIONS-KIT')", 'gold += 1'] : null,
			clipboardContributions: keep ? 'gold += 2; @gold += 2' : null,
			clipboardChildCount: keep ? 0 : null,
			clipboardChildPresent: false,
			kitExpanded: true, templates: keep ? 4 : 0,
			a: keep ? ['alpha += 1'] : null, b: keep ? ['beta += 2'] : null,
			outside: keep ? ['alpha += 1', 'tail += 4'] : null,
		};
		const matchingDiagnostic = (id, attributeName, text) => result.diagnostics.some(item =>
			item.id === id && item.attributeName === attributeName && item.type === 'error'
				&& (text === undefined || JSON.stringify(item).includes(text)));
		result.checks = {
			preparedDom: isDeepStrictEqual(result.observed, result.expected),
			exactServedBundle: response.ok() && result.servedBundleHash === report.bundleHash,
			redFailure: matchingDiagnostic('_red_choice', 'hide', '_red_gate'),
			noBlueFailure: result.diagnostics.every(item => item.id !== '_blue_choice'),
			listCycle: result.diagnostics.some(item => item.attributeName === 'contributions' && /cycl/i.test(item.reason)),
			badTemplateDefaults: matchingDiagnostic('kit-choice', 'lock') && matchingDiagnostic('kit-choice', 'contributions'),
			noUnexpectedErrors: [result.pageErrors, result.failedRequests, result.externalRequests]
				.every(items => items.length === 0)
				&& result.diagnostics.every(item => item.prefix === '[WIC] Configuration error:'
					&& ['_red_choice', 'cycle-a', 'cycle-b', 'kit-choice'].includes(item.id)),
		};
	} catch (error) {
		result.error = error.stack;
	} finally {
		await page.close();
	}
	result.passed = Boolean(result.checks) && Object.values(result.checks).every(Boolean);
}

(async () => {
	try {
		const bundle = readFileSync(bundlePath);
		report.bundleHash = hash(bundle);
		routes.set('/wic.min.js', { type: 'application/javascript; charset=utf-8', body: bundle });
		report.browserExecutable = await ensureChrome();
		await new Promise((resolve, reject) => {
			server.once('error', reject);
			server.listen(0, '127.0.0.1', resolve);
		});
		const origin = `http://127.0.0.1:${server.address().port}`;
		browser = await chromium.launch({
			executablePath: report.browserExecutable, ignoreDefaultArgs: true, args: launchArgs, timeout: 20000,
		});
		report.browserVersion = browser.version();
		const cdp = await browser.newBrowserCDPSession();
		report.commandLine = (await cdp.send('Browser.getBrowserCommandLine')).arguments;
		await cdp.detach();
		context = await browser.newContext({ serviceWorkers: 'block' });

		for (const keep of [true, false]) {
			for (const receiverFirst of [true, false]) {
				const name = `${keep ? 'keep' : 'cleanup'}-${receiverFirst ? 'receiver-first' : 'source-first'}`;
				const body = fixture(keep, receiverFirst);
				writeFileSync(join(outputDirectory, `${name}.html`), body);
				routes.set(`/${name}.html`, { type: 'text/html; charset=utf-8', body });
				await checkCase(origin, name, keep);
			}
		}
	} catch (error) {
		report.errors.push(error.stack);
	} finally {
		for (const close of [
			() => context?.close(),
			() => browser?.close(),
			() => server.listening && new Promise((resolve, reject) =>
				server.close(error => error ? reject(error) : resolve())),
		]) {
			try { await close(); }
			catch (error) { report.errors.push(error.stack); }
		}
		try { report.finalBundleHash = hash(readFileSync(bundlePath)); }
		catch (error) { report.errors.push(error.stack); }

		report.checks = {
			correctBrowser: report.browserVersion === CHROME_VERSION,
			noExperimentalFlags: Boolean(report.commandLine) && !report.commandLine.some(argument =>
				/^--(enable-features|enable-blink-features|js-flags|enable-experimental)/.test(argument)),
			allCasesPassed: report.cases.length === 4 && report.cases.every(item => item.passed),
			unchangedBundle: Boolean(report.bundleHash) && report.bundleHash === report.finalBundleHash,
			noHarnessOrCleanupErrors: report.errors.length === 0,
		};
		report.passed = Object.values(report.checks).every(Boolean);
		if (!report.passed) process.exitCode = 1;
		writeFileSync(join(outputDirectory, 'report.json'), JSON.stringify(report, null, 2) + '\n');
		console.log(JSON.stringify(report, null, 2));
	}
})();
