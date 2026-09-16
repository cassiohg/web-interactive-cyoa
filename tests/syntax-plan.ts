export type Stage = { name: string; file: string; dependencies: string[] };
export type Outcome = 'passed' | 'failed' | 'blocked';

/**
 * Runs the prerequisite-ordered syntax plan in docs/testing.md#syntax-test-hierarchy.
 * @param stages - Stages listed after their prerequisites.
 * @param execute - Runs a stage and returns its exit code.
 * @param report - Receives each completed or blocked stage's result.
 * @returns Outcomes, including blocked stages that were never executed.
 */
export async function runPlan(
	stages: readonly Stage[],
	execute: (stage: Stage) => Promise<number>,
	report: (stage: Stage, outcome: Outcome) => void,
): Promise<Map<string, Outcome>> {
	const outcomes = new Map<string, Outcome>();
	// Never start a dependent stage unless every prerequisite passed; unrelated branches remain eligible.
	for (const stage of stages) {
		const ready = stage.dependencies.every(name => outcomes.get(name) === 'passed');
		const outcome = ready ? (await execute(stage) === 0 ? 'passed' : 'failed') : 'blocked';
		outcomes.set(stage.name, outcome);
		report(stage, outcome);
	}
	return outcomes;
}
