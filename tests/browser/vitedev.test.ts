import { expect, test } from 'bun:test';
import { launchChrome, repo, compare, monitor } from '../fixtures/browser';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { ViteDevServer } from 'vite';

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

const files = ['tests/browser/vitedev.test.ts', 'src/index.ts', 'vite.config.ts', 'package.json', 'bun.lock'];
// Compare the fixture and project inputs before and after the browser exercise.
const hashes = () => Object.fromEntries(files.map(file => [file,
	createHash('sha256').update(readFileSync(join(repo, file))).digest('hex')]));

test('Vite loads WIC from source, expands the instance and applies fixture CSS', async () => {
	const outputDirectory = mkdtempSync(join(tmpdir(), 'wic-vite-'));
	const fixtureRoot = join(outputDirectory, 'fixture');
	const initialHashes = hashes();
	let browser: Awaited<ReturnType<typeof launchChrome>> | undefined;
	let server: ViteDevServer | undefined;
	try {
		browser = await launchChrome(join(outputDirectory, 'profile'));
		// Vite reads the embedded page as a normal HTML entry and resolves /src through the project's configuration.
		mkdirSync(fixtureRoot);
		writeFileSync(join(fixtureRoot, 'index.html'), fixture);
		const { createServer, createLogger } = await import('vite');
		const logger = createLogger('silent');
		const errors: string[] = [];
		logger.error = message => { errors.push(message.slice(0, 350)); };
		server = await createServer({
			root: fixtureRoot, configFile: join(repo, 'vite.config.ts'), customLogger: logger,
			cacheDir: join(outputDirectory, 'vite-cache'),
			server: { host: '127.0.0.1', port: 0, open: false },
		});

		// Let the operating system assign an available loopback port for this run.
		await server.listen();
		const address = server.httpServer?.address();
		if (!address || typeof address === 'string') throw new Error('Missing Vite server port.');
		const origin = `http://127.0.0.1:${address.port}`;

		const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
		const failures = await monitor(page, origin, true);
		const responses = new Map<string, number>();
		page.on('response', response => {
			const path = new URL(response.url()).pathname;
			if (response.status() >= 400) errors.push(`${path} returned HTTP ${response.status()}`);
			if (!responses.has(path)) responses.set(path, response.status());
		});
		await page.goto(origin, { waitUntil: 'networkidle', timeout: 30000 });
		expect(server.config.root).toBe(fixtureRoot);
		expect(server.config.server.open).toBe(false);
		expect(server.config.build.target).toBe('chrome132');
		expect(failures[0]).toBeUndefined();
		expect(errors[0]).toBeUndefined();
		for (const path of ['/', '/src/index.ts']) expect(responses.get(path), path).toBe(200);

		expect(await page.locator('vite-error-overlay').count()).toBe(0);
		expect(await page.locator('my-choice').evaluate(element => getComputedStyle(element).color)).toBe('rgb(25, 88, 64)');
		expect(await page.locator('script[src="/src/index.ts"]').getAttribute('type')).toBe('module');
		expect(await page.locator('my-choice').evaluate(choice =>
			choice.querySelector(':scope > span')?.textContent)).toBe('Expanded');
	} finally {
		try {
			await browser?.close();
		} finally {
			try {
				await server?.close();
			} finally {
				rmSync(outputDirectory, { recursive: true, force: true, maxRetries: 3 });
			}
		}
	}
	compare('project inputs', hashes(), initialHashes);
}, 90000);
