import { afterEach, beforeEach, describe, expect, mock, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import { diagnostics } from '../src/diagnostics.ts';
import type { SavedTemplate } from '../src/template-discovery.ts';
import { createTemplateNestingGuard } from '../src/template-nesting.ts';

describe('createTemplateNestingGuard', () => {
	let window: Window;
	let document: Document;
	let errorSpy: Mock<typeof diagnostics.error>;

	beforeEach(() => {
		window = new Window();
		document = window.document as unknown as Document;
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(() => {});
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		await window.happyDOM.close();
	});

	function savedTemplate(id: string): SavedTemplate {
		const element = document.createElement('template');
		element.id = id;
		return {
			id,
			element,
			configurations: new Map(),
			attributes: new Map(),
			cloneContent: () => element.content.cloneNode(true) as DocumentFragment,
		};
	}

	test('allows 100 active occurrences by default and refuses the next callback', () => {
		const guard = createTemplateNestingGuard();
		const template = savedTemplate('loop-choice');
		const elements = Array.from({ length: 101 }, () => document.createElement('loop-choice'));
		const blocked = mock(() => {});

		function descend(depth: number): void {
			if (depth === 100) {
				expect(guard(template, elements[depth]!, blocked)).toBe(false);
				return;
			}
			expect(guard(template, elements[depth]!, () => descend(depth + 1))).toBe(true);
		}
		descend(0);

		expect(blocked).not.toHaveBeenCalled();
		expect(errorSpy).toHaveBeenCalledTimes(1);
		expect(errorSpy.mock.calls[0]?.[0]).toEqual({
			source: elements[99]!,
			reason: 'Template nesting limit exceeded.',
			details: { templateId: 'loop-choice', limit: 100 },
		});
		expect(errorSpy.mock.calls[0]?.[0].source).toBe(elements[99]!);
	});

	test('shares an overridden limit across distinct definitions and reports the last active source', () => {
		const guard = createTemplateNestingGuard(2);
		const outer = document.createElement('outer-choice');
		const inner = document.createElement('inner-choice');
		const refused = document.createElement('mixed-choice');
		inner.id = '';
		const blocked = mock(() => {});

		expect(guard(savedTemplate('outer-choice'), outer, () => {
			expect(guard(savedTemplate('inner-choice'), inner, () => {
				expect(guard(savedTemplate('MiXeD-Choice'), refused, blocked)).toBe(false);
			})).toBe(true);
		})).toBe(true);

		expect(blocked).not.toHaveBeenCalled();
		expect(errorSpy).toHaveBeenCalledTimes(1);
		expect(errorSpy.mock.calls[0]?.[0]).toEqual({
			source: inner,
			reason: 'Template nesting limit exceeded.',
			details: { templateId: 'MiXeD-Choice', limit: 2 },
		});
		expect(errorSpy.mock.calls[0]?.[0].source).toBe(inner);
		expect(inner.getAttribute('id')).toBe('');
	});

	test('releases finished branches and keeps each active ancestor in the count', () => {
		const guard = createTemplateNestingGuard(2);
		const template = savedTemplate('branch-choice');
		const blocked = mock(() => {});
		const branches = Array.from({ length: 4 }, () => document.createElement('branch-choice'));

		for (const siblings of [branches.slice(0, 2), branches.slice(2)]) {
			expect(guard(template, document.createElement('branch-choice'), () => {
				for (const branch of siblings) {
					expect(guard(template, branch, () => {
						expect(guard(template, document.createElement('branch-choice'), blocked)).toBe(false);
					})).toBe(true);
				}
			})).toBe(true);
		}

		expect(blocked).not.toHaveBeenCalled();
		expect(errorSpy).toHaveBeenCalledTimes(branches.length);
		for (const [index, branch] of branches.entries()) {
			expect(errorSpy.mock.calls[index]?.[0].source).toBe(branch);
		}
	});

	test('releases the failed frame while keeping an ancestor that catches the exception active', () => {
		const guard = createTemplateNestingGuard(2);
		const template = savedTemplate('caught-choice');
		const ancestor = document.createElement('caught-choice');
		const failed = document.createElement('caught-choice');
		const retry = document.createElement('caught-choice');
		const blocked = mock(() => {});

		expect(guard(template, ancestor, () => {
			expect(() => guard(template, failed, () => { throw new Error('Child failed'); })).toThrow('Child failed');
			expect(guard(template, retry, () => {
				expect(guard(template, failed, blocked)).toBe(false);
			})).toBe(true);
		})).toBe(true);

		expect(blocked).not.toHaveBeenCalled();
		expect(errorSpy).toHaveBeenCalledTimes(1);
		expect(errorSpy.mock.calls[0]?.[0].source).toBe(retry);
	});

	test('propagates an uncaught callback exception and restores the full allowance', () => {
		const guard = createTemplateNestingGuard(2);
		const outer = document.createElement('outer-choice');
		const inner = document.createElement('inner-choice');
		const outerTemplate = savedTemplate('outer-choice');
		const innerTemplate = savedTemplate('inner-choice');
		const completed = mock(() => {});

		expect(() => guard(outerTemplate, outer, () => {
			guard(innerTemplate, inner, () => { throw new Error('Expansion failed'); });
		})).toThrow('Expansion failed');
		expect(guard(outerTemplate, outer, () => {
			expect(guard(innerTemplate, inner, completed)).toBe(true);
		})).toBe(true);

		expect(completed).toHaveBeenCalledTimes(1);
		expect(errorSpy).not.toHaveBeenCalled();
	});
});
