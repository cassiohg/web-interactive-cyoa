import { readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const testsDirectory = resolve(import.meta.dir, '..');
const root = resolve(testsDirectory, '..');
const tests = readdirSync(testsDirectory).filter(name => name.endsWith('.test.ts') || /^check-.*\.cjs$/.test(name))
	.sort().map(name => join('tests', name));
const requested = process.argv.slice(2).map(file => relative(root, resolve(root, file)));
const unknown = requested.filter(file => !tests.includes(file));
if (unknown.length) {
	console.error(`Unknown test files: ${unknown.join(', ')}`);
	process.exit(1);
}

const selected = requested.length ? tests.filter(file => requested.includes(file)) : tests;
const sourceTests = selected.filter(file => file.endsWith('.test.ts'));
const browserTests = selected.filter(file => file.endsWith('.cjs'));

/** Runs a Bun command, forwarding its output on failure or when its summary was requested. */
function run(label: string, args: string[], showSummary = false): boolean {
	const result = Bun.spawnSync([process.execPath, ...args], {
		cwd: root, env: { ...process.env, AGENT: '1' }, stdout: 'pipe', stderr: 'pipe',
	});
	if (!result.success) console.error(`FAIL ${label} (exit ${result.signalCode ?? result.exitCode})`);
	if (showSummary || !result.success) {
		process.stdout.write(result.stdout);
		process.stderr.write(result.stderr);
	}
	return result.success;
}

if (!run('typecheck', ['run', 'typecheck'])) {
	console.error('Typecheck failed. Tests skipped.');
	process.exit(1);
}

const sourcePassed = !sourceTests.length || run('source tests', ['test', '--check', ...sourceTests], true);

// Build only when a selected browser check loads the distributed script. The Vite check loads source directly.
const viteTest = join('tests', 'check-vitedev.cjs');
const needsBuild = browserTests.some(file => file !== viteTest);
const buildPassed = !needsBuild || run('build', ['run', 'build']);
let browserPassed = 0;
let browserFailed = 0;
let browserSkipped = 0;
for (const file of browserTests) {
	if (!buildPassed && file !== viteTest) {
		browserSkipped++;
		continue;
	}
	if (run(file, ['run', file])) browserPassed++;
	else browserFailed++;
}

if (browserTests.length) {
	console.log(`Browser checks: ${browserPassed} passed, ${browserFailed} failed, ${browserSkipped} skipped`);
}
if (sourcePassed && buildPassed && browserFailed === 0) console.log('All selected checks passed.');
else process.exitCode = 1;
