import { afterAll, beforeAll, spyOn } from 'bun:test';
import { Window } from 'happy-dom';
import { initializeLogic, validateCounterDependencies } from '../../src/logic';
import { parseQueryValue, type BooleanOperator, type QueryExpression } from '../../src/queries';

export const operators: BooleanOperator[] = ['and', 'or', 'not', '!and', 'and!', '!or', 'or!'];
export const fields = ['selectable', 'lock', 'hide', 'select'] as const;
export const atoms: QueryExpression[] = ['selected:#choice', { gold: ['gt', 2] }];

// Designer diagnostics are intentionally outside assertions; restore the console after each test file.
let errors: ReturnType<typeof spyOn<typeof console, 'error'>>;
beforeAll(() => { errors = spyOn(console, 'error').mockImplementation(() => {}); });
afterAll(() => { errors.mockRestore(); });

/** Parses one decoded expression using a stable designer-facing context; returns only the surviving expression. */
export function parse(value: unknown): QueryExpression | undefined {
	return parseQueryValue(value, '<wic-choice>', 'data-logic.selectable');
}

/** Creates a fresh document and explicit instance membership without template expansion, scripts, or rendering. */
export function fixture(markup: string) {
	const window = new Window();
	// happy-dom supplies HTML behavior; the production API is typed against browser DOM interfaces.
	const document = window.document as unknown as Document;
	document.body.innerHTML = markup;
	const instances = new Set(Array.from(document.querySelectorAll<HTMLElement>('*'))
		.filter(element => element.localName.startsWith('wic-')));
	return {
		document, instances,
		element: (id: string) => document.getElementById(id)!,
		read: (id: string) => initializeLogic(document.getElementById(id)!, instances),
		all: (reverse = false) => {
			const order = [...instances];
			if (reverse) order.reverse();
			for (const instance of order) initializeLogic(instance, instances);
			validateCounterDependencies(instances);
		},
	};
}

/** Enumerates every operator path of a fixed Boolean depth, without enumerating arbitrary sibling counts. */
export function chains(depth: number): BooleanOperator[][] {
	if (depth === 0) return [[]];
	return operators.flatMap(operator => chains(depth - 1).map(tail => [operator, ...tail]));
}

/** Wraps a supplied leaf in an operator path; the root Boolean array counts as depth one. */
export function nest(path: BooleanOperator[], leaf: QueryExpression): QueryExpression {
	return path.reduceRight<QueryExpression>((child, operator) => [operator, child], leaf);
}
