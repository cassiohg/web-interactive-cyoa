import { expect, test } from 'bun:test';
import { runPlan, type Stage } from '../syntax-plan';

const stages: Stage[] = [
	{ name: 'basic', file: '', dependencies: [] },
	{ name: 'nested', file: '', dependencies: ['basic'] },
	{ name: 'complex', file: '', dependencies: ['nested'] },
	{ name: 'independent', file: '', dependencies: [] },
];

test('failure blocks descendants without executing them, while independent stages continue', async () => {
	const executed: string[] = [];
	const outcomes = await runPlan(stages, async stage => {
		executed.push(stage.name);
		return stage.name === 'basic' ? 1 : 0;
	}, () => {});
	expect(executed).toEqual(['basic', 'independent']);
	expect([...outcomes.values()]).toEqual(['failed', 'blocked', 'blocked', 'passed']);
});

test('passing prerequisites allow every stage to run in order', async () => {
	const executed: string[] = [];
	await runPlan(stages, async stage => { executed.push(stage.name); return 0; }, () => {});
	expect(executed).toEqual(stages.map(stage => stage.name));
});

test('a stage with multiple prerequisites requires all of them to pass', async () => {
	const plan: Stage[] = [
		{ name: 'queries', file: '', dependencies: [] },
		{ name: 'selected', file: '', dependencies: [] },
		{ name: 'inheritance', file: '', dependencies: ['queries', 'selected'] },
	];
	const executed: string[] = [];
	const outcomes = await runPlan(plan, async stage => {
		executed.push(stage.name);
		return stage.name === 'selected' ? 1 : 0;
	}, () => {});
	expect(executed).toEqual(['queries', 'selected']);
	expect(outcomes.get('inheritance')).toBe('blocked');
});
