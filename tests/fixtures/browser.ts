import { afterAll, beforeAll, expect } from 'bun:test';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type RequestListener } from 'node:http';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { ensureChrome, CHROME_VERSION } from './setup-chrome';

export const repo = join(import.meta.dir, '../..');
const bundlePath = join(repo, 'dist/wic.min.js');
export const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** Launch the pinned Chrome with a temporary profile owned by the suite. */
export async function launchChrome(profile: string) {
	const browser = await chromium.launch({
		executablePath: await ensureChrome(), ignoreDefaultArgs: true, timeout: 20000,
		args: [
			'--headless=new', '--remote-debugging-pipe', '--no-startup-window',
			`--user-data-dir=${profile}`, '--enable-automation', '--no-first-run',
			'--no-default-browser-check', '--disable-background-networking', '--disable-component-update',
			'--disable-default-apps', '--disable-extensions', '--disable-sync', '--disable-dev-shm-usage',
		],
	});
	try {
		expect(browser.version()).toBe(CHROME_VERSION);
		const cdp = await browser.newBrowserCDPSession();
		const flags = (await cdp.send('Browser.getBrowserCommandLine')).arguments;
		await cdp.detach();
		expect(flags.find(flag => /^--(enable-features|enable-blink-features|js-flags|enable-experimental)/.test(flag)))
			.toBeUndefined();
		return browser;
	} catch (error) {
		await browser.close();
		throw error;
	}
}

/** Serve only registered resources. The startup suite supplies a handler for its gated responses. */
export function browserFixture(handler?: RequestListener) {
	const bundle = readFileSync(bundlePath);
	const expectedHash = hash(bundle);
	const routes = new Map<string, { type: string; body: string | Buffer }>();
	routes.set('/wic.min.js', { type: 'application/javascript; charset=utf-8', body: bundle });
	const server = createServer(handler ?? ((request, response) => {
		const route = routes.get(request.url!);
		response.writeHead(route ? 200 : 404, { 'Content-Type': route?.type ?? 'text/plain', 'Cache-Control': 'no-store' });
		response.end(route?.body ?? 'Not found');
	}));
	let profile: string | undefined;
	let browser: Browser;
	let origin: string;
	const errors: string[] = [];
	beforeAll(async () => {
		profile = mkdtempSync(join(tmpdir(), 'wic-chrome-'));
		browser = await launchChrome(profile);
		await new Promise<void>((resolve, reject) => {
			server.once('error', reject);
			server.listen(0, '127.0.0.1', resolve);
		});
		server.on('error', error => errors.push(error.message.slice(0, 350)));
		const address = server.address();
		if (!address || typeof address === 'string') throw new Error('Missing fixture server port.');
		origin = `http://127.0.0.1:${address.port}`;
	}, 120000);
	afterAll(async () => {
		try {
			await browser?.close();
		} finally {
			try {
				if (server.listening) await new Promise<void>((resolve, reject) =>
					server.close(error => error ? reject(error) : resolve()));
			} finally {
				if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
			}
		}
		expect(errors[0]).toBeUndefined();
		expect(hash(readFileSync(bundlePath)), 'bundle changed during suite').toBe(expectedHash);
	}, 30000);
	return {
		routes, bundle, expectedHash,
		get origin() { return origin; },
		get browser() { return browser; },
	};
}

/** Reject off-origin requests and retain only actionable network and page errors. */
export async function monitor(page: Page, origin: string, rejectConsoleErrors = false) {
	const errors: string[] = [];
	page.setDefaultTimeout(10000);
	// Other suites validate intentional console errors against their own diagnostic fixtures.
	if (rejectConsoleErrors) {
		page.on('console', message => {
			if (message.type() === 'error') errors.push(message.text().slice(0, 350));
		});
	}
	page.on('pageerror', error => errors.push(error.message.slice(0, 350)));
	page.on('requestfailed', request => errors.push(`${request.url().slice(0, 220)} ${request.failure()?.errorText}`));
	await page.route('**/*', route => {
		if (new URL(route.request().url()).origin === origin) return route.continue();
		errors.push(`External request: ${route.request().url().slice(0, 240)}`);
		return route.abort();
	});
	return errors;
}

/** Stop at the first differing field so a large DOM snapshot cannot fill the failure output. */
export function compare(label: string, actual: unknown, expected: unknown): void {
	if (isDeepStrictEqual(actual, expected)) return;
	if (typeof actual !== 'object' && typeof expected !== 'object'
		&& typeof actual !== 'string' && typeof expected !== 'string') {
		expect(actual, label).toBe(expected);
		return;
	}
	if (actual && expected && typeof actual === 'object' && typeof expected === 'object'
		&& Array.isArray(actual) === Array.isArray(expected)) {
		for (const key of new Set([...Object.keys(expected), ...Object.keys(actual)])) {
			compare(`${label}.${key}`, Reflect.get(actual, key), Reflect.get(expected, key));
		}
	}
	const brief = (value: unknown) => Bun.inspect(value, { depth: 2 }).slice(0, 240);
	if (typeof actual === 'string' && typeof expected === 'string') {
		let index = 0;
		while (index < actual.length && actual[index] === expected[index]) index++;
		const start = Math.max(0, index - 40);
		expect(actual.slice(start, index + 100), label + ' at index ' + index).toBe(expected.slice(start, index + 100));
	}
	expect(brief(actual), label).toBe(brief(expected));
	throw new Error(`${label} differs beyond the displayed excerpt`);
}
