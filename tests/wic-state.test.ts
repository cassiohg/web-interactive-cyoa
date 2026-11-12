import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { EMPTY_SCOPE } from '../src/configuration-scopes.ts';
import type { SavedTemplate } from '../src/template-discovery.ts';
import { TEMPLATE_NESTING_LIMIT } from '../src/template-nesting.ts';
import { getWicState, initializeWicState } from '../src/wic-state.ts';

describe('WIC state', () => {
	let window: Window;
	let document: Document;

	beforeEach(() => {
		window = new Window();
		document = window.document as unknown as Document;
	});

	afterEach(async () => {
		await window.happyDOM.close();
	});

	test.each([false, true])('registers template sources with keepConfigurations=%j', keepConfigurations => {
		const declaration = document.createElement('template');
		declaration.id = 'My-Choice';
		document.body.append(declaration);
		const template: SavedTemplate = {
			id: declaration.id,
			element: declaration,
			attributes: new Map(),
			configurations: new Map([['hide', {
				kind: 'expression', originalValue: 'true', resolvedValue: 'true',
			}]]),
			cloneContent: () => declaration.content.cloneNode(true) as DocumentFragment,
		};
		const templates = new Map([['my-choice', template]]);

		initializeWicState(templates, keepConfigurations);

		const state = getWicState();
		expect(getWicState()).toBe(state);
		expect(state.templates).toBe(templates);
		expect(state.keepConfigurations).toBe(keepConfigurations);
		expect(state.templateNestingLimit).toBe(TEMPLATE_NESTING_LIMIT);
		expect([...state.sources.keys()]).toEqual(['My-Choice']);
		const source = state.sources.get('My-Choice')!;
		expect(source).toMatchObject({ id: 'My-Choice', copyable: true, receiver: false });
		expect(source.element).toBe(declaration);
		expect(source.attributes).toBe(template.configurations);
		expect(source.scope).toBe(EMPTY_SCOPE);
		expect(declaration.isConnected).toBe(keepConfigurations);
	});

	test('starts a new lifetime with an empty source registry and traversal bookkeeping', () => {
		initializeWicState(new Map(), false);
		const first = getWicState();
		const element = document.createElement('my-choice');
		first.sources.set('choice', {
			element, id: 'choice', attributes: new Map(), scope: EMPTY_SCOPE, copyable: true, receiver: true,
		});
		first.preparedElements.set(element, 'other');
		first.preparedScopeIds.set(element, 'choice');
		first.scopeCache.set(EMPTY_SCOPE, new Map());

		initializeWicState(new Map(), true, 3);

		const second = getWicState();
		expect(second).not.toBe(first);
		expect(second.templateNestingLimit).toBe(3);
		expect(second.sources.size).toBe(0);
		expect(second.preparedElements.has(element)).toBe(false);
		expect(second.preparedScopeIds.has(element)).toBe(false);
		expect(second.scopeCache.has(EMPTY_SCOPE)).toBe(false);
		expect(first.sources.get('choice')?.element).toBe(element);
	});
});
