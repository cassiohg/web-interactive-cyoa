import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { Window } from 'happy-dom';
import type { ConfigurationDiagnostic, Diagnostics } from '../src/diagnostics.ts';
import { createTemplateCycleGuard } from '../src/template-cycles.ts';
import { discoverTemplates, type SavedTemplate } from '../src/template-discovery.ts';

/** Creates a frozen definition whose content must never be inspected by the guard. */
function savedTemplate(id: string): SavedTemplate {
	return Object.freeze({
		id,
		attributes: new Map([['id', id], ['data-default', 'authored']]),
		cloneContent: mock(() => { throw new Error('The guard must not inspect saved content.'); }),
	});
}

describe('createTemplateCycleGuard', () => {
	let errors: ConfigurationDiagnostic[];
	let diagnostics: Diagnostics;
	let guard: ReturnType<typeof createTemplateCycleGuard>;

	beforeEach(() => {
		// Capture only reporting output; controlled callbacks exercise the guard without implementing HTML expansion.
		errors = [];
		diagnostics = {
			error: diagnostic => { errors.push(diagnostic); },
			warn: () => {},
			stateChange: () => {},
		};
		guard = createTemplateCycleGuard(diagnostics);
	});

	test('allows independent and sibling invocations without reading saved content', () => {
		// Invoke the same child twice under one parent, then invoke the parent independently again.
		const parent = savedTemplate('parent-choice');
		const child = savedTemplate('child-choice');
		const calls: string[] = [];
		expect(guard(parent, () => {
			calls.push('parent:start');
			expect(guard(child, () => { calls.push('child'); })).toBe(true);
			expect(guard(child, () => { calls.push('child'); })).toBe(true);
			calls.push('parent:end');
		})).toBe(true);
		expect(guard(parent, () => { calls.push('parent:again'); })).toBe(true);

		// Completed invocations leave no active entry, and checking the chain never clones content.
		expect(calls).toEqual(['parent:start', 'child', 'child', 'parent:end', 'parent:again']);
		expect(parent.cloneContent).not.toHaveBeenCalled();
		expect(child.cloneContent).not.toHaveBeenCalled();
		expect(errors).toEqual([]);
	});

	test('skips only a direct repeated invocation and retains work already started', () => {
		// Record work before and after the recursive attempt; the repeated callback must not execute.
		const template = savedTemplate('self-choice');
		const work: string[] = [];
		const repeated = mock(() => { work.push('repeated'); });
		expect(guard(template, () => {
			work.push('started');
			expect(guard(template, repeated)).toBe(false);
			work.push('completed');
		})).toBe(true);

		// The outer invocation completes and the diagnostic identifies the self-reference.
		expect(repeated).not.toHaveBeenCalled();
		expect(work).toEqual(['started', 'completed']);
		expect(errors).toHaveLength(1);
		expect(errors[0]?.source).toEqual({ elementId: 'self-choice', elementTagName: 'template' });
		expect(errors[0]?.reason).toContain('cycle');
		expect(errors[0]?.details).toEqual({ templateIds: ['self-choice'] });
	});

	test('reports the repeated chain segment without including an upstream caller', () => {
		// Follow caller -> a -> b -> a, so only a and b appear in the reported cycle.
		const caller = savedTemplate('caller-choice');
		const first = savedTemplate('a-choice');
		const second = savedTemplate('b-choice');
		const repeated = mock(() => {});
		const completed: string[] = [];
		expect(guard(caller, () => {
			expect(guard(first, () => {
				expect(guard(second, () => {
					expect(guard(first, repeated)).toBe(false);
					completed.push('b');
				})).toBe(true);
				completed.push('a');
			})).toBe(true);
			completed.push('caller');
		})).toBe(true);

		// All started callbacks finish, and the unrelated caller is absent from the diagnostic segment.
		expect(repeated).not.toHaveBeenCalled();
		expect(completed).toEqual(['b', 'a', 'caller']);
		expect(errors).toHaveLength(1);
		expect(errors[0]?.source).toEqual({ elementId: 'a-choice', elementTagName: 'template' });
		expect(errors[0]?.details).toEqual({ templateIds: ['a-choice', 'b-choice'] });
	});

	test('tries later independent invocations after a cycle without changing saved definitions', () => {
		// Keep previous work and provoke a cycle using immutable saved records.
		const first = savedTemplate('a-choice');
		const second = savedTemplate('b-choice');
		const firstAttributes = new Map(first.attributes);
		const secondAttributes = new Map(second.attributes);
		const work = ['previous-instance'];
		expect(guard(first, () => {
			work.push('first-a');
			expect(guard(second, () => {
				work.push('first-b');
				expect(guard(first, () => { work.push('blocked'); })).toBe(false);
			})).toBe(true);
		})).toBe(true);

		// The same definitions may be invoked again on fresh paths that do not repeat an active template.
		const laterFirst = mock(() => { work.push('later-a'); });
		const laterSecond = mock(() => { work.push('later-b'); });
		expect(guard(first, laterFirst)).toBe(true);
		expect(guard(second, laterSecond)).toBe(true);
		expect(laterFirst).toHaveBeenCalledTimes(1);
		expect(laterSecond).toHaveBeenCalledTimes(1);
		expect(work).toEqual(['previous-instance', 'first-a', 'first-b', 'later-a', 'later-b']);
		expect(first.attributes).toEqual(firstAttributes);
		expect(second.attributes).toEqual(secondAttributes);
		expect(errors).toHaveLength(1);
	});

	test('reports recursion again when a later independent invocation also hits a cycle', () => {
		// Encounter the same self-reference on two separate completed expansion paths.
		const template = savedTemplate('repeat-choice');
		for (let attempt = 0; attempt < 2; attempt += 1) {
			const repeated = mock(() => {});
			expect(guard(template, () => {
				expect(guard(template, repeated)).toBe(false);
			})).toBe(true);
			expect(repeated).not.toHaveBeenCalled();
		}

		// An earlier cycle neither blocks the new outer invocation nor suppresses its detected error.
		expect(errors).toHaveLength(2);
		for (const error of errors) {
			expect(error.details).toEqual({ templateIds: ['repeat-choice'] });
		}
	});

	test('unwinds every active frame and propagates an expansion failure', () => {
		// Throw from a nested callback, allowing the failure to leave both active invocations.
		const parent = savedTemplate('parent-choice');
		const child = savedTemplate('child-choice');
		const failure = new Error('Expansion failed');
		let caught: unknown;
		try {
			guard(parent, () => { guard(child, () => { throw failure; }); });
		} catch (error) {
			caught = error;
		}

		// Both definitions can be attempted again, and the original failure was not converted or swallowed.
		expect(caught).toBe(failure);
		for (const template of [parent, child]) {
			const retry = mock(() => {});
			expect(guard(template, retry)).toBe(true);
			expect(retry).toHaveBeenCalledTimes(1);
		}
		expect(errors).toEqual([]);
	});

	test('cleans up a failed child while keeping its parent active', () => {
		// Catch the child failure inside the parent's callback, then retry that child immediately.
		const parent = savedTemplate('parent-choice');
		const child = savedTemplate('child-choice');
		const retry = mock(() => {});
		const repeatedParent = mock(() => {});
		expect(guard(parent, () => {
			expect(() => guard(child, () => { throw new Error('Child failed'); })).toThrow('Child failed');
			expect(guard(child, retry)).toBe(true);
			expect(guard(parent, repeatedParent)).toBe(false);
		})).toBe(true);

		// Child cleanup must not erase the still-active parent or leave the failed child in its cycle segment.
		expect(retry).toHaveBeenCalledTimes(1);
		expect(repeatedParent).not.toHaveBeenCalled();
		expect(errors).toHaveLength(1);
		expect(errors[0]?.details).toEqual({ templateIds: ['parent-choice'] });
	});

	test('reports saved authored IDs after the original declaration changes and is removed', async () => {
		// Compose discovery with the guard using the same isolated DOM convention as the discovery suite.
		const window = new Window();
		try {
			const document = window.document as unknown as Document;
			document.body.innerHTML = '<template id="MiXeD-Choice"><p>Saved content</p></template>';
			const template = discoverTemplates(document, diagnostics).get('mixed-choice')!;
			const declaration = document.querySelector('template')!;
			declaration.id = 'changed-choice';
			declaration.innerHTML = '<p>Changed content</p>';
			declaration.remove();

			// Error context comes from the saved authored ID, rather than current DOM state or normalized lookup keys.
			const repeated = mock(() => {});
			expect(guard(template, () => {
				expect(guard(template, repeated)).toBe(false);
			})).toBe(true);
			expect(repeated).not.toHaveBeenCalled();
			expect(errors).toHaveLength(1);
			expect(errors[0]?.source).toEqual({ elementId: 'MiXeD-Choice', elementTagName: 'template' });
			expect(errors[0]?.details).toEqual({ templateIds: ['MiXeD-Choice'] });
		} finally {
			// Release the fixture even if an assertion fails.
			await window.happyDOM.close();
		}
	});
});
