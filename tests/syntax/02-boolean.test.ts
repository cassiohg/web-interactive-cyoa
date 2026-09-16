import { expect, test } from 'bun:test';
import { atoms, operators, parse } from './helpers';

test('each operator accepts each atomic type and all ordered pairs of atomic types', () => {
	for (const operator of operators) {
		for (const first of atoms) {
			expect(parse([operator, first])).toEqual([operator, first]);
			for (const second of atoms) {
				expect(parse([operator, first, second]))
					.toEqual(operator === 'not' ? ['not', first] : [operator, first, second]);
			}
		}
	}
});

test('all operators reject empty groups and groups emptied by invalid operands', () => {
	for (const operator of operators) {
		expect(parse([operator])).toBeUndefined();
		expect(parse([operator, null, {}])).toBeUndefined();
	}
	for (const query of [[], ['xor', atoms[0]], [true, atoms[0]]]) expect(parse(query)).toBeUndefined();
});

test('invalid operands are skipped at the start, middle, and end', () => {
	for (const operator of operators.filter(value => value !== 'not')) {
		for (const invalid of [null, 'bad:#x', {}, ['xor', atoms[0]]]) {
			expect(parse([operator, invalid, ...atoms, invalid])).toEqual([operator, ...atoms]);
			expect(parse([operator, atoms[0], invalid, atoms[1]])).toEqual([operator, ...atoms]);
		}
	}
});

test('not uses only the original first operand, even when it is invalid', () => {
	expect(parse(['not', atoms[0], null, {}])).toEqual(['not', atoms[0]!]);
	expect(parse(['not', null, atoms[0]])).toBeUndefined();
});
