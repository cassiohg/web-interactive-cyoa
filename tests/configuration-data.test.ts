import { expect, test } from 'bun:test';
import { clipboardConfigurationKind } from '../src/configuration-data.ts';

test.each([
	['expression-cost', 'expression'],
	['expression-', 'expression'],
	['contributions-choice', 'contributions'],
	['exclusive-hands', 'groups'],
	['colors-look', 'colors'],
	['expression', undefined],
	['expressionish', undefined],
	['data-expression-cost', undefined],
] as const)('classifies clipboard attribute %s by its prefix', (name, kind) => {
	expect(clipboardConfigurationKind(name)).toBe(kind);
});
