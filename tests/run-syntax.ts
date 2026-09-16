import { runPlan, type Stage } from './syntax-plan';

// Separate Bun processes isolate caches and prevent discovery of tests whose prerequisites have failed.
const stages: Stage[] = [
	{ name: 'plan', file: '00-plan', dependencies: [] },
	{ name: 'atoms', file: '01-atoms', dependencies: ['plan'] },
	{ name: 'boolean', file: '02-boolean', dependencies: ['atoms'] },
	{ name: 'depth-2', file: '03-depth-2', dependencies: ['boolean'] },
	{ name: 'depth-3', file: '04-depth-3', dependencies: ['depth-2'] },
	{ name: 'attributes', file: '05-attributes', dependencies: ['atoms'] },
	{ name: 'selected', file: '06-selected', dependencies: ['attributes'] },
	{ name: 'inheritance', file: '07-inheritance', dependencies: ['selected', 'depth-3'] },
	{ name: 'configuration', file: '08-configuration', dependencies: ['inheritance'] },
];

const outcomes = await runPlan(stages, async stage => {
	console.log(`\nSyntax stage: ${stage.name}`);
	const child = Bun.spawn([process.execPath, 'test', `./tests/syntax/${stage.file}.test.ts`], {
		cwd: new URL('..', import.meta.url).pathname,
		stdout: 'inherit', stderr: 'inherit',
	});
	return child.exited;
}, (stage, outcome) => console.log(`${stage.name}: ${outcome}`));

// A blocked stage is not a pass; preserve failure for CI and command-line callers.
process.exitCode = [...outcomes.values()].every(outcome => outcome === 'passed') ? 0 : 1;
