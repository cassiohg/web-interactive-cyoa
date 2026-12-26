import type { Page } from 'playwright';
import { expect, test } from 'bun:test';
import { browserFixture, compare, hash, monitor } from '../fixtures/browser';
// Keep the baseline and classic-script fixture identical except for WIC's external script.
const html = (script: string) => `<!doctype html>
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
const suite = browserFixture();
const { routes, expectedHash } = suite;
routes.set('/baseline.html', { type: 'text/html; charset=utf-8', body: baseline });
routes.set('/fixture.html', { type: 'text/html; charset=utf-8', body: fixture });

async function snapshot(page: Page) {
	return page.evaluate(() => ({
		globals: Object.getOwnPropertyNames(globalThis).sort(),
		symbols: Object.getOwnPropertySymbols(globalThis).map(String).sort(),
		publicNames: Object.fromEntries(['WIC', 'wic', 'Solid', 'solid', 'jseval', 'jseEval']
			.map(name => [name, typeof Reflect.get(globalThis, name)])),
		scripts: [...document.scripts].map(script => ({
			src: script.getAttribute('src'), type: script.getAttribute('type'),
		})),
		debugAttributes: [...document.querySelectorAll('wic-debug')].map(element => ({
			keepConfigurations: element.getAttribute('keep-configurations'),
			stateChange: element.getAttribute('state-change'),
		})),
		readyState: document.readyState,
	}));
}

test('classic bundle executes without adding globals or external dependencies', async () => {
	const { browser, origin } = suite;
	const requests: string[] = [];
	const context = await browser.newContext({ serviceWorkers: 'block' });
	try {
		context.on('request', request => requests.push(request.url()));
		const page = await context.newPage();
		const errors = await monitor(page, origin, true);

		// Establish the baseline before measuring execution of the actual distributed script.
		await page.goto(`${origin}/baseline.html`, { waitUntil: 'networkidle' });
		const baseline = await snapshot(page);
		const cdp = await context.newCDPSession(page);
		await cdp.send('Profiler.enable');
		await cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
		const scriptResponsePromise = page.waitForResponse(`${origin}/wic.min.js`);
		await page.goto(`${origin}/fixture.html`, { waitUntil: 'networkidle' });
		const loaded = await snapshot(page);
		const scriptResponse = await scriptResponsePromise;
		const servedBundleHash = hash(await scriptResponse.body());
		const profile = await cdp.send('Profiler.takePreciseCoverage');
		const bundleCoverage = profile.result.find(script => script.url === `${origin}/wic.min.js`);
		if (!bundleCoverage) throw new Error('Chrome did not capture the distributed script.');
		const executed = bundleCoverage.functions.filter(fn => fn.ranges.some(range => range.count > 0));
		await cdp.send('Profiler.stopPreciseCoverage');

		// Check initial debug processing, execution, loading isolation and the absence of public exports.
		const addedGlobals = loaded.globals.filter((name: string) => !baseline.globals.includes(name));
		const addedSymbols = loaded.symbols.filter((name: string) => !baseline.symbols.includes(name));
		compare('servedBundleHash', servedBundleHash, expectedHash);
		compare('loaded.scripts.length', loaded.scripts.length, 1);
		compare('loaded.scripts[0].type', loaded.scripts[0]!.type, null);
		expect(bundleCoverage.functions[0]?.ranges[0]?.count, 'bundleExecuted').toBeGreaterThan(0);
		expect(executed.length, 'bundleExecuted').toBeGreaterThan(1);
		compare('baselineDebugUnchanged', baseline.debugAttributes, [
			{ keepConfigurations: ' t ', stateChange: ' 1 ' },
			{ keepConfigurations: 'false', stateChange: 'false' },
		]);
		compare('processed debug attributes', loaded.debugAttributes, [{ keepConfigurations: 't', stateChange: '1' }]);
		expect(errors[0]).toBeUndefined();

		compare('requests', requests.map(url => new URL(url).pathname), ['/baseline.html', '/fixture.html', '/wic.min.js']);
		compare('addedGlobals', addedGlobals, []);
		compare('addedSymbols', addedSymbols, []);
		for (const [key, type] of Object.entries(loaded.publicNames)) expect(type, key).toBe('undefined');
	} finally {
		await context.close();
	}
}, 90000);
