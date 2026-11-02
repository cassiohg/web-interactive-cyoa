import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { Window } from 'happy-dom';
import type { ConfigurationDiagnostic, Diagnostics } from '../src/diagnostics.ts';
import type { SavedTemplate } from '../src/template-discovery.ts';
import { createTemplateNestingGuard, TEMPLATE_NESTING_LIMIT } from '../src/template-nesting.ts';

/** Creates a frozen definition whose content must never be inspected by the guard. */
function savedTemplate(id: string): SavedTemplate {
	return Object.freeze({
		id,
		attributes: new Map([['id', id], ['data-default', 'authored']]),
		cloneContent: mock(() => { throw new Error('The guard must not inspect saved content.'); }),
	});
}

describe('createTemplateNestingGuard', () => {
	const limit = 2;
	let window: Window;
	let document: Document;
	let errors: ConfigurationDiagnostic[];
	let diagnostics: Diagnostics;
	let guard: ReturnType<typeof createTemplateNestingGuard>;

	beforeEach(() => {
		// Isolate DOM elements and reporting output while controlled callbacks stand in for expansion.
		window = new Window();
		document = window.document as unknown as Document;
		errors = [];
		diagnostics = {
			error: diagnostic => { errors.push(diagnostic); },
			warn: () => {},
			stateChange: () => {},
		};
		guard = createTemplateNestingGuard(diagnostics, limit);
	});

	afterEach(async () => {
		// Release the fixture even when a callback or assertion fails.
		await window.happyDOM.close();
	});

	/** Supplies distinct existing instance IDs without asking the guard to allocate them. */
	function createInstances(count: number, prefix: string, tagName = 'my-choice'): Element[] {
		return Array.from({ length: count }, (_, index) => {
			const element = document.createElement(tagName);
			element.id = `${prefix}-${index + 1}`;
			return element;
		});
	}

	/** Keeps each accepted callback active while visiting the remaining path and its final action. */
	function nestedOccurrences(template: SavedTemplate, elements: Element[], visit: () => void): void {
		const descend = (index: number): void => {
			if (index === elements.length) {
				visit();
				return;
			}
			expect(guard(template, elements[index]!, () => { descend(index + 1); })).toBe(true);
		};
		descend(0);
	}

	test('defaults to the shared limit when no override is supplied', () => {
		// Omitting the override exercises the production allowance.
		guard = createTemplateNestingGuard(diagnostics);
		const template = savedTemplate('default-choice');
		const blocked = mock(() => {});
		const elements = createInstances(TEMPLATE_NESTING_LIMIT, 'default', 'default-choice');
		nestedOccurrences(template, elements, () => {
			expect(guard(template, document.createElement('default-choice'), blocked)).toBe(false);
		});

		// The shared boundary supplies its own final active instance and diagnostic limit.
		expect(blocked).not.toHaveBeenCalled();
		expect(errors[0]?.source).toBe(elements[TEMPLATE_NESTING_LIMIT - 1]!);
		expect(errors).toEqual([{
			source: elements[TEMPLATE_NESTING_LIMIT - 1]!,
			reason: 'Template nesting limit exceeded.',
			details: { templateId: 'default-choice', limit: TEMPLATE_NESTING_LIMIT },
		}]);
	});

	test.each([limit, limit + 1])('starts callbacks within the allowance on a path with %i occurrences', count => {
		// Assign IDs inside accepted callbacks, before descendants, just as expansion prepares instance identity.
		const template = savedTemplate('AuThOrEd-Choice');
		const elements = Array.from({ length: count }, () => document.createElement('my-choice'));
		const last = elements[count - 1]!;
		last.setAttribute('data-original', 'keep');
		last.innerHTML = '<span>Untouched content</span>';
		const originalLast = last.outerHTML;
		const started: number[] = [];
		const completed: number[] = [];
		const results: boolean[] = [];
		const descend = (index: number): boolean => guard(template, elements[index]!, () => {
			started.push(index);
			elements[index]!.id = `prepared-${index + 1}`;
			elements[index]!.setAttribute('data-prepared', 'true');
			if (index + 1 < count) results.push(descend(index + 1));
			completed.push(index);
			return false;
		});
		expect(descend(0)).toBe(true);

		// Callback return values do not change accepted results, and refusing a child rolls back no started work.
		expect(started).toEqual(Array.from({ length: limit }, (_, index) => index));
		expect(completed).toEqual([...started].reverse());
		expect(results.filter(result => !result)).toHaveLength(count === limit + 1 ? 1 : 0);
		expect(elements.slice(0, limit).every(element => element.getAttribute('data-prepared') === 'true')).toBe(true);
		expect(template.cloneContent).not.toHaveBeenCalled();
		expect(template.attributes).toEqual(new Map([['id', 'AuThOrEd-Choice'], ['data-default', 'authored']]));
		if (count === limit) {
			expect(errors).toEqual([]);
		} else {
			// The refused element keeps its missing ID, content, and attributes; the source has no attribute context.
			expect(last.outerHTML).toBe(originalLast);
			expect(last.hasAttribute('id')).toBe(false);
			expect(errors[0]?.source).toBe(elements[limit - 1]!);
			expect(errors).toEqual([{
				source: elements[limit - 1]!,
				reason: 'Template nesting limit exceeded.',
				details: { templateId: 'AuThOrEd-Choice', limit },
			}]);
		}
	});

	test('shares the allowance across alternating templates and reports the last active instance', () => {
		// Alternating definitions consume the same slots; the last B supplies the source for the refused A.
		const first = savedTemplate('A-Choice');
		const second = savedTemplate('B-Choice');
		const elements = Array.from({ length: limit }, (_, index) => {
			const tagName = index % 2 === 0 ? 'a-choice' : 'b-choice';
			return createInstances(1, `active-${index + 1}`, tagName)[0]!;
		});
		const refused = document.createElement('a-choice');
		const blocked = mock(() => {});
		const started: string[] = [];
		const descend = (index: number): void => {
			const template = index % 2 === 0 ? first : second;
			expect(guard(template, elements[index]!, () => {
				started.push(elements[index]!.id);
				if (index < limit - 1) descend(index + 1);
				else expect(guard(first, refused, blocked)).toBe(false);
			})).toBe(true);
		};
		descend(0);

		// The combined depth reaches the limit even though neither definition uses that many slots alone.
		expect(started).toHaveLength(limit);
		expect(blocked).not.toHaveBeenCalled();
		expect(errors[0]?.source).toBe(elements[limit - 1]!);
		expect(errors).toEqual([{
			source: elements[limit - 1]!,
			reason: 'Template nesting limit exceeded.',
			details: { templateId: 'A-Choice', limit },
		}]);
	});

	test('shares the allowance even when no saved definition repeats on the path', () => {
		// A path of distinct templates still refuses the next invocation at the combined limit.
		const templates = Array.from({ length: limit + 1 }, (_, index) => savedTemplate(`choice-${index + 1}`));
		const elements = createInstances(limit + 1, 'distinct');
		const blocked = mock(() => {});
		const descend = (index: number): void => {
			expect(guard(templates[index]!, elements[index]!, () => {
				if (index < limit - 1) descend(index + 1);
				else expect(guard(templates[limit]!, elements[limit]!, blocked)).toBe(false);
			})).toBe(true);
		};
		descend(0);
		expect(blocked).not.toHaveBeenCalled();
		expect(errors[0]?.source).toBe(elements[limit - 1]!);
		expect(errors).toEqual([{
			source: elements[limit - 1]!,
			reason: 'Template nesting limit exceeded.',
			details: { templateId: `choice-${limit + 1}`, limit },
		}]);
	});

	test('releases completed sibling branches while retaining the active ancestor allowance', () => {
		// Each sibling fills the last slot under shared active ancestors and gets its own diagnostic context.
		const template = savedTemplate('branch-choice');
		const branches = createInstances(2, 'branch', 'branch-choice');
		const blocked = mock(() => {});
		nestedOccurrences(template, createInstances(limit - 1, 'ancestor'), () => {
			for (const branch of branches) {
				expect(guard(template, branch, () => {
					expect(guard(template, document.createElement('branch-choice'), blocked)).toBe(false);
				})).toBe(true);
			}
		});

		// A completed branch consumes no count and does not supply the next branch's source.
		expect(blocked).not.toHaveBeenCalled();
		expect(errors).toHaveLength(branches.length);
		for (const [index, branch] of branches.entries()) expect(errors[index]!.source).toBe(branch);
	});

	test('retries full independent paths after an earlier operation reached the limit', () => {
		// Reaching the boundary twice must neither invalidate the saved definition nor suppress a later report.
		const template = savedTemplate('retry-choice');
		const blocked = mock(() => {});
		const sources: Element[] = [];
		for (const prefix of ['earlier', 'later']) {
			const elements = createInstances(limit, prefix);
			sources.push(elements[limit - 1]!);
			nestedOccurrences(template, elements, () => {
				expect(guard(template, document.createElement('retry-choice'), blocked)).toBe(false);
			});
		}
		expect(blocked).not.toHaveBeenCalled();
		expect(errors).toHaveLength(sources.length);
		for (const [index, source] of sources.entries()) expect(errors[index]!.source).toBe(source);
	});

	test('propagates expansion failures and unwinds all same-template and different-template frames', () => {
		// Throw at the combined limit with two active templates, forcing every frame to unwind.
		const first = savedTemplate('first-choice');
		const second = savedTemplate('second-choice');
		const failure = new Error('Expansion failed');
		let caught: unknown;
		try {
			nestedOccurrences(first, createInstances(limit - 1, 'failed-first'), () => {
				nestedOccurrences(second, createInstances(1, 'failed-second'), () => { throw failure; });
			});
		} catch (error) {
			caught = error;
		}

		// A stale shared count would refuse a callback on these full-length retries of either definition.
		expect(caught).toBe(failure);
		const completed = mock(() => {});
		for (const template of [first, second]) {
			nestedOccurrences(template, createInstances(limit, template.id), completed);
		}
		expect(completed).toHaveBeenCalledTimes(2);
		expect(errors).toEqual([]);
	});

	test('cleans up a caught child failure while keeping its same-template ancestors active', () => {
		// A failure in the last permitted occurrence is caught by its parent rather than escaping the whole operation.
		const template = savedTemplate('caught-choice');
		const failed = createInstances(1, 'failed')[0]!;
		const retry = createInstances(1, 'retry', 'retry-choice')[0]!;
		const blocked = mock(() => {});
		nestedOccurrences(template, createInstances(limit - 1, 'ancestor'), () => {
			expect(() => guard(template, failed, () => { throw new Error('Child failed'); })).toThrow('Child failed');
			expect(guard(template, retry, () => {
				expect(guard(template, document.createElement('caught-choice'), blocked)).toBe(false);
			})).toBe(true);
		});

		// Child cleanup releases only its own occurrence; parent counts remain and the retry supplies current context.
		expect(blocked).not.toHaveBeenCalled();
		expect(errors[0]?.source).toBe(retry);
		expect(errors).toEqual([{
			source: retry,
			reason: 'Template nesting limit exceeded.',
			details: { templateId: 'caught-choice', limit },
		}]);
	});

	test('preserves an authored empty source ID instead of assigning a diagnostic ID', () => {
		// Reporting the last permitted active instance preserves its explicitly empty ID.
		const template = savedTemplate('empty-id-choice');
		const source = document.createElement('empty-id-choice');
		source.setAttribute('id', '');
		const blocked = mock(() => {});
		nestedOccurrences(template, createInstances(limit - 1, 'ancestor'), () => {
			expect(guard(template, source, () => {
				expect(guard(template, document.createElement('empty-id-choice'), blocked)).toBe(false);
			})).toBe(true);
		});
		expect(source.getAttribute('id')).toBe('');
		expect(blocked).not.toHaveBeenCalled();
		expect(errors[0]?.source).toBe(source);
		expect(errors).toHaveLength(1);
	});

	test('reports the supplied template ID separately from the active instance source', () => {
		// The supplied saved ID retains its authored spelling independently of the active instance identity.
		const template = savedTemplate('MiXeD-Choice');
		const blocked = mock(() => {});
		const elements = createInstances(limit, 'instance', 'mixed-choice');
		nestedOccurrences(template, elements, () => {
			expect(guard(template, document.createElement('mixed-choice'), blocked)).toBe(false);
		});

		// Saved definition identity supplies details, while the last permitted active instance supplies the source.
		expect(blocked).not.toHaveBeenCalled();
		expect(errors[0]?.source).toBe(elements[limit - 1]!);
		expect(errors).toEqual([{
			source: elements[limit - 1]!,
			reason: 'Template nesting limit exceeded.',
			details: { templateId: 'MiXeD-Choice', limit },
		}]);
	});
});
