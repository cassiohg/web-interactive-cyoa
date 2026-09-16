import { expect, test } from 'bun:test';
import { atoms, chains, nest, operators, parse } from './helpers';

/** Registers shape combinations and recovery at the requested maximum Boolean depth; no runtime evaluation is asserted. */
export function nestingCases(depth: number): void {
	test(`every operator path at depth ${depth} ending in either atomic expression type`, () => {
		for (const path of chains(depth)) {
			for (const atom of atoms) {
				const query = nest(path, atom);
				expect(parse(query)).toEqual(query);
			}
		}
	});

	test(`all ordered action/comparison/array sibling pairs at depth ${depth}`, () => {
		for (const path of chains(depth - 1)) {
			const children = [...atoms, nest(path, atoms[0]!), nest(path, atoms[1]!)];
			for (const operator of operators) {
				for (const left of children) {
					for (const right of children) {
						expect(parse([operator, left, right]))
							.toEqual(operator === 'not' ? ['not', left] : [operator, left, right]);
					}
				}
			}
		}
	});

	test(`invalid leaves empty every operator path at depth ${depth}`, () => {
		for (const path of chains(depth)) {
			// Empty comparison objects invalidate the leaf and therefore every enclosing single-operand group.
			const invalid = nest(path, {});
			expect(parse(invalid)).toBeUndefined();
		}
	});

	test(`nested errors preserve good siblings and partially valid comparisons at depth ${depth}`, () => {
		for (const path of chains(depth - 1)) {
			const emptied = nest(path, {});
			const partial = nest(path, { gold: ['lt', 'gold'], wood: ['gt', 2] });
			expect(parse(['or', emptied, partial, null, atoms[0]]))
				.toEqual(['or', nest(path, { wood: ['gt', 2] }), atoms[0]!]);
			expect(parse(['not', emptied, atoms[0]])).toBeUndefined();
		}
	});
}
