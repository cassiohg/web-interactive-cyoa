import { readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const testsDirectory = resolve(import.meta.dir, '..');
const root = resolve(testsDirectory, '..');
const browserDirectory = join(testsDirectory, 'browser');
const sourceFiles = readdirSync(testsDirectory).filter(name => name.endsWith('.test.ts'))
	.map(name => join('tests', name));
const browserFiles = readdirSync(browserDirectory).filter(name => name.endsWith('.test.ts'))
	.map(name => join('tests', 'browser', name));
const tests = [...sourceFiles, ...browserFiles].sort();
const requested = process.argv.slice(2).map(file => relative(root, resolve(root, file)));
const unknown = requested.filter(file => !tests.includes(file));
if (unknown.length) {
	console.error(`Unknown test files: ${unknown.join(', ')}`);
	process.exit(1);
}

const selected = requested.length ? tests.filter(file => requested.includes(file)) : tests;
const sourceTests = selected.filter(file => sourceFiles.includes(file));
const browserTests = selected.filter(file => browserFiles.includes(file));

// Browser launch errors can contain the full Chrome invocation, environment and repeated call logs.
// Preserve the actionable message and test locations while bounding third-party output.
function conciseBrowserFailure(bytes: Uint8Array): string {
	const lines = new TextDecoder().decode(bytes).split('\n');
	return lines.filter(line => !/^\s*[-–] <launching>/.test(Bun.stripANSI(line)))
		.map(line => line.length <= 450 ? line : line.slice(0, 450) + '…').join('\n');
}

/** Runs a Bun command, forwarding its output on failure or when its summary was requested. */
function run(label: string, args: string[], showSummary = false): boolean {
	const result = Bun.spawnSync([process.execPath, ...args], {
		cwd: root, env: { ...process.env, AGENT: '1' }, stdout: 'pipe', stderr: 'pipe',
	});
	if (!result.success) console.error(`FAIL ${label} (exit ${result.signalCode ?? result.exitCode})`);
	if (showSummary || !result.success) {
		const compact = label === 'browser tests' && !result.success;
		for (const stream of ['stdout', 'stderr'] as const) {
			process[stream].write(compact ? conciseBrowserFailure(result[stream]) : result[stream]);
		}
	}
	return result.success;
}

if (!run('typecheck', ['run', 'typecheck'])) {
	console.error('Typecheck failed. Tests skipped.');
	process.exit(1);
}

const sourcePassed = !sourceTests.length || run('source tests', ['test', '--check', ...sourceTests], true);

// Build only when a selected browser check loads the distributed script. The Vite check loads source directly.
const viteTest = join('tests', 'browser', 'vitedev.test.ts');
const needsBuild = browserTests.some(file => file !== viteTest);
const buildPassed = !needsBuild || run('build', ['run', 'build']);
const runnable = browserTests.filter(file => buildPassed || file === viteTest);
const browserPassed = !runnable.length || run('browser tests', ['test', '--check', ...runnable], true);
if (sourcePassed && buildPassed && browserPassed) console.log('All selected checks passed.');
else process.exitCode = 1;
