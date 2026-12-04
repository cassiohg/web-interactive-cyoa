import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import {
	createDynamicParameters, EMPTY_SCOPE, extendScope, substituteParameterValue, type ScopeCache,
} from '../src/configuration-scopes.ts';
import { diagnostics } from '../src/diagnostics.ts';

test('extendScope interns each authored ID within its parent and cache', () => {
	const children: ScopeCache = new WeakMap();
	const parent = extendScope(children, EMPTY_SCOPE, 'outer');
	const child = extendScope(children, parent, 'week-2');

	expect(child).toEqual({ parent, prefix: '_week_2_', depth: 2 });
	expect(child.parent).toBe(parent);
	expect(extendScope(children, parent, 'week-2')).toBe(child);
	expect(extendScope(children, parent, 'week_2')).not.toBe(child);
	expect(extendScope(children, EMPTY_SCOPE, 'week-2')).not.toBe(child);
	expect(extendScope(new WeakMap(), parent, 'week-2')).not.toBe(child);
});

describe('substituteParameterValue', () => {
	let window: Window;
	let element: Element;
	let children: ScopeCache;
	let errorSpy: Mock<typeof diagnostics.error>;

	beforeEach(() => {
		window = new Window();
		const document = window.document as unknown as Document;
		element = document.createElement('wic-counter');
		children = new WeakMap();
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(() => {});
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		await window.happyDOM.close();
	});

	test.each(['', '\tgold += -2;\nselected("choice-a") '])('preserves text without scope references: %j', value => {
		expect(substituteParameterValue(value, EMPTY_SCOPE, element, 'expression')).toBe(value);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('uses one ancestor per run and preserves inserted @ and surrounding text', () => {
		const outer = extendScope(children, EMPTY_SCOPE, 'year-2026');
		const middle = extendScope(children, outer, 'trip--a');
		const inner = extendScope(children, middle, 'kept-@scope');

		expect(substituteParameterValue(' #@notes-for-day?outer=@@notes;\n"@@@choice" ', inner, element, 'expression'))
			.toBe(' #_kept_@scope_notes-for-day?outer=_trip__a_notes;\n"_year_2026_choice" ');
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('counts an empty scope ID as an ancestor', () => {
		const outer = extendScope(children, EMPTY_SCOPE, 'trip-a');
		const inner = extendScope(children, outer, '');

		expect(substituteParameterValue('@gold + @@silver', inner, element, 'expression')).toBe('__gold + _trip_a_silver');
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('uses the fallback for each missing ancestor and reports the complete authored attribute', () => {
		const scope = extendScope(children, EMPTY_SCOPE, 'trip-a');
		const expression = '@gold + @@silver + @@@copper';
		const originalValue = `shine: ${expression}; dim: false`;

		expect(substituteParameterValue(expression, scope, element, 'colors', originalValue))
			.toBe('_trip_a_gold + __silver + __copper');
		expect(errorSpy.mock.calls).toEqual(['@@', '@@@'].map(run => [{
			source: element,
			attributeName: 'colors',
			attributeValue: originalValue,
			offendingPart: run,
			reason: expect.stringContaining('ancestor scopes'),
			details: { requestedDepth: run.length, availableDepth: 1 },
		}]));
		for (const [diagnostic] of errorSpy.mock.calls) expect(diagnostic.source).toBe(element);
	});

	test('defaults the reported original value to the supplied text', () => {
		expect(substituteParameterValue('@gold', EMPTY_SCOPE, element, 'expression')).toBe('__gold');
		expect(errorSpy).toHaveBeenCalledTimes(1);
		expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
			attributeValue: '@gold', details: { requestedDepth: 1, availableDepth: 0 },
		}));
	});

	test('binds independent scope depths in one pass, leaving inserted text literal', () => {
		const scope = { ...extendScope(children, EMPTY_SCOPE, 'team$'), indexValues: [2, 0] };
		expect(substituteParameterValue('@choice$-$$-$$$', scope, element, 'id')).toBe('_team$_choice0-2-0');
		expect(errorSpy.mock.calls).toEqual([[{
			source: element, attributeName: 'id', attributeValue: '@choice$-$$-$$$', offendingPart: '$$$',
			reason: expect.stringContaining('ancestor index scopes'),
			details: { requestedDepth: 3, availableDepth: 2 },
		}]]);
	});

	test('counts full custom strings and selects the leftmost overlapping run', () => {
		const parameters = createDynamicParameters({ scope: '§¤', index: '¤§' });
		const scope = { ...extendScope(children, EMPTY_SCOPE, 'red'), indexValues: [7, 2] };
		const value = '§¤§/¤§¤§';
		expect(substituteParameterValue(value, scope, element, 'id', value, parameters)).toBe('_red_§/7');
		expect(errorSpy).not.toHaveBeenCalled();
	});
});
