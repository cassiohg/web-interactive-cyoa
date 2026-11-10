import { afterEach, beforeEach, describe, expect, mock, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import { diagnostics, type ConfigurationDiagnostic } from '../src/diagnostics.ts';
import type { SavedTemplate } from '../src/template-discovery.ts';
import { createTemplateNestingGuard, TEMPLATE_NESTING_LIMIT } from '../src/template-nesting.ts';
import { createIdAllocator } from '../src/id-allocator.ts';
import { createPreparation } from '../src/template-expansion.ts';
import { discoverTemplates } from '../src/template-discovery.ts';

/** Creates a frozen definition whose content must never be inspected by the guard. */
function savedTemplate(document: Document, id: string): SavedTemplate {
	return Object.freeze({
		id,
		element: document.createElement('template'),
		configurations: new Map(),
		attributes: new Map([['id', id], ['data-default', 'authored']]),
		cloneContent: mock(() => { throw new Error('The guard must not inspect saved content.'); }),
	});
}

describe('createTemplateNestingGuard', () => {
	const limit = 2;
	let window: Window;
	let document: Document;
	let errors: ConfigurationDiagnostic[];
	let errorSpy: Mock<typeof diagnostics.error>;
	let warnSpy: Mock<typeof diagnostics.warn>;
	let guard: ReturnType<typeof createTemplateNestingGuard>;

	beforeEach(() => {
		// Isolate DOM elements and reporting output while controlled callbacks stand in for expansion.
		window = new Window();
		document = window.document as unknown as Document;
		errors = [];
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(diagnostic => { errors.push(diagnostic); });
		warnSpy = spyOn(diagnostics, 'warn').mockImplementation(() => {});
		guard = createTemplateNestingGuard(limit);
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		warnSpy.mockRestore();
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
		guard = createTemplateNestingGuard();
		const template = savedTemplate(document, 'default-choice');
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
		const template = savedTemplate(document, 'AuThOrEd-Choice');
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
		const first = savedTemplate(document, 'A-Choice');
		const second = savedTemplate(document, 'B-Choice');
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
		const templates = Array.from({ length: limit + 1 }, (_, index) => savedTemplate(document, `choice-${index + 1}`));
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
		const template = savedTemplate(document, 'branch-choice');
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
		const template = savedTemplate(document, 'retry-choice');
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
		const first = savedTemplate(document, 'first-choice');
		const second = savedTemplate(document, 'second-choice');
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
		const template = savedTemplate(document, 'caught-choice');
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
		const template = savedTemplate(document, 'empty-id-choice');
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
		const template = savedTemplate(document, 'MiXeD-Choice');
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

describe('template nesting during expansion', () => {
	const limit = TEMPLATE_NESTING_LIMIT;
	let window: Window;
	let document: Document;
	let errors: ConfigurationDiagnostic[];
	let errorSpy: Mock<typeof diagnostics.error>;
	let warnSpy: Mock<typeof diagnostics.warn>;
	let allocateId: (element: Element) => string;
	let guard: ReturnType<typeof createTemplateNestingGuard>;

	beforeEach(() => {
		// Use actual preparation services in an isolated document for each integration case.
		window = new Window();
		// Happy DOM's declarations differ from lib.dom; bridge only at the fixture boundary.
		document = window.document as unknown as Document;
		errors = [];
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(diagnostic => { errors.push(diagnostic); });
		warnSpy = spyOn(diagnostics, 'warn').mockImplementation(() => {});
		allocateId = createIdAllocator(document);
		guard = createTemplateNestingGuard();
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		warnSpy.mockRestore();
		// Release the isolated DOM even when an assertion fails.
		await window.happyDOM.close();
	});

	test.each([limit, limit + 1])('enforces the limit on finite supplied nesting with %i instances', count => {
		// Build a finite chain whose authored IDs distinguish the diagnostic source from the refused instance.
		document.body.innerHTML = `
			<template id="MiXeD-Choice" selectable="true">
				<article><placeholder for="body">Default</placeholder></article>
			</template>
		`;
		const templates = discoverTemplates(document);
		const prepare = createPreparation(templates, allocateId, guard, false);
		const root = document.createElement('mixed-choice');
		root.id = 'finite-1';
		let deepest = root;
		for (let depth = 2; depth <= count; depth += 1) {
			const replacement = document.createElement('replacement');
			replacement.setAttribute('for', 'body');
			const instance = document.createElement('mixed-choice');
			instance.id = `finite-${depth}`;
			replacement.append(instance);
			deepest.append(replacement);
			deepest = instance;
		}
		deepest.innerHTML = '<replacement for="body"><b>Finite end</b></replacement>';
		const deepestMarkup = deepest.outerHTML;
		document.body.append(root);
		const records = prepare(root).instances;

		// The full allowance registers normally even when the next instance would have terminated the expansion.
		expect(records.size).toBe(limit);
		expect(Array.from(records.keys(), element => element.id)).toEqual(
			Array.from({ length: limit }, (_, index) => `finite-${index + 1}`),
		);
		expect(Array.from(records.values()).every(record => record.selectablePresent)).toBe(true);
		if (count === limit) {
			expect(root.querySelector(`#finite-${limit} article b`)?.textContent).toBe('Finite end');
			expect(root.querySelector('replacement')).toBeNull();
			expect(errors).toEqual([]);
		} else {
			const refused = root.querySelector(`#finite-${limit + 1}`)!;
			expect(refused.outerHTML).toBe(deepestMarkup);
			expect(refused.hasAttribute('selectable')).toBe(false);
			expect(errors[0]?.source).toBe(Array.from(records.keys())[limit - 1]!);
			expect(errors).toEqual([{
				source: Array.from(records.keys())[limit - 1]!,
				reason: 'Template nesting limit exceeded.',
				details: { templateId: 'MiXeD-Choice', limit },
			}]);
		}
	});

	test('limits recursive replacement growth without requiring repeated identical content', () => {
		// Each level forwards the previous body beneath one more div, keeping fixture growth linear.
		document.body.innerHTML = `
			<template id="growing-choice">
				<growing-choice>
					<replacement for="body">
						<div>
							<placeholder for="body"><b>Seed</b></placeholder>
						</div>
					</replacement>
				</growing-choice>
			</template>
			<growing-choice></growing-choice>
		`;
		const templates = discoverTemplates(document);
		const prepare = createPreparation(templates, allocateId, guard, false);
		const records = prepare(document).instances;
		const refused = Array.from(records.keys())[limit - 1]!.querySelector('growing-choice')!;

		// Content growth does not evade the nesting bound or process the refused invocation's source.
		expect(records.size).toBe(limit);
		expect(refused.hasAttribute('id')).toBe(false);
		expect(refused.querySelectorAll('replacement > div')).toHaveLength(1);
		expect(refused.querySelectorAll('div')).toHaveLength(limit);
		expect(refused.querySelector('b')?.textContent).toBe('Seed');
		expect(errors[0]?.source).toBe(Array.from(records.keys())[limit - 1]!);
		expect(errors).toEqual([{
			source: Array.from(records.keys())[limit - 1]!,
			reason: 'Template nesting limit exceeded.',
			details: { templateId: 'growing-choice', limit },
		}]);
	});

	test('releases sibling counts while retaining the same-template ancestor in each branch allowance', () => {
		// Each finite branch could fill the allowance, but its active parent already consumes one slot.
		document.body.innerHTML = `
			<template id="branch-choice" selectable="true"><placeholder for="body">Default end</placeholder></template>
		`;
		const templates = discoverTemplates(document);
		const prepare = createPreparation(templates, allocateId, guard, false);
		const root = document.createElement('branch-choice');
		root.id = 'parent';
		const replacement = document.createElement('replacement');
		replacement.setAttribute('for', 'body');
		root.append(replacement);
		for (const name of ['left', 'right']) {
			const section = document.createElement('section');
			replacement.append(section);
			let container: Element = section;
			for (let depth = 1; depth <= limit; depth += 1) {
				const child = document.createElement('branch-choice');
				child.id = `${name}-${depth}`;
				container.append(child);
				const body = document.createElement('replacement');
				body.setAttribute('for', 'body');
				child.append(body);
				container = body;
			}
			container.innerHTML = '<b>Branch end</b>';
		}
		const records = prepare(root).instances;

		// Each branch gets the remaining slots and reports its own latest active instance rather than a stale sibling.
		expect(Array.from(records.keys(), element => element.id)).toEqual([
			'parent',
			...Array.from({ length: limit - 1 }, (_, index) => `left-${index + 1}`),
			...Array.from({ length: limit - 1 }, (_, index) => `right-${index + 1}`),
		]);
		for (const name of ['left', 'right']) {
			const refused = root.querySelector(`#${name}-${limit}`)!;
			expect(refused.hasAttribute('selectable')).toBe(false);
			expect(refused.querySelector('replacement b')?.textContent).toBe('Branch end');
		}
		for (const [index, name] of ['left', 'right'].entries()) {
			expect(errors[index]?.source).toBe(root.querySelector(`#${name}-${limit - 1}`)!);
		}
		expect(errors).toEqual(['left', 'right'].map(name => ({
			source: root.querySelector(`#${name}-${limit - 1}`)!,
			reason: 'Template nesting limit exceeded.',
			details: { templateId: 'branch-choice', limit },
		})));
	});

	test('retains the full direct recursive allowance per path and allows later independent attempts', () => {
		// The refused invocation includes authored content and a valid descendant that must remain untouched.
		document.body.innerHTML = `
			<template id="loop-choice" selectable="true">
				<p>Started</p>
				<loop-choice selected="points += 1">
					<b>Repeated authored content</b>
					<leaf-choice></leaf-choice>
				</loop-choice>
			</template>
			<template id="leaf-choice" selectable="true"><p>Leaf</p></template>
			<loop-choice></loop-choice>
			<loop-choice></loop-choice>
			<leaf-choice></leaf-choice>
		`;
		const templates = discoverTemplates(document);
		const prepare = createPreparation(templates, allocateId, guard, false);
		const records = prepare(document).instances;
		const roots = Array.from(document.body.children).filter(element => element.localName === 'loop-choice');

		// Completed siblings release their allowance; each fills it with started records before refusing its next child.
		expect(records.size).toBe(2 * limit + 1);
		expect(Array.from(records.keys()).filter(element => element.localName === 'loop-choice'))
			.toHaveLength(2 * limit);
		for (const root of roots) {
			const started = Array.from(records).filter(([element]) => element === root || root.contains(element));
			expect(started).toHaveLength(limit);
			expect(started.every(([element, record]) => record.selectablePresent && element.hasAttribute('id'))).toBe(true);
			expect(started.every(([element]) => element.firstElementChild?.textContent === 'Started')).toBe(true);
			const repeated = started[limit - 1]![0].querySelector('loop-choice')!;
			expect(root.querySelector('p')?.textContent).toBe('Started');
			expect(root.hasAttribute('selectable')).toBe(false);
			expect(records.get(root)?.attributes.get('selectable')?.resolvedValue).toBe('true');
			expect(repeated.hasAttribute('id')).toBe(false);
			expect(repeated.hasAttribute('selectable')).toBe(false);
			expect(repeated.getAttribute('selected')).toBe('points += 1');
			expect(repeated.querySelector('b')?.textContent).toBe('Repeated authored content');
			expect(repeated.querySelector('leaf-choice')?.hasAttribute('id')).toBe(false);
		}
		expect(Array.from(records.keys())[2 * limit]!.querySelector('p')?.textContent).toBe('Leaf');
		expect(Array.from(records.keys())[2 * limit]!.id).toBe(`leaf-choice_${2 * limit + 1}`);
		expect(errors[0]?.source).toBe(Array.from(records.keys())[limit - 1]!);
		expect(errors[1]?.source).toBe(Array.from(records.keys())[2 * limit - 1]!);
		const diagnosticSources = [
			Array.from(records.keys())[limit - 1]!, Array.from(records.keys())[2 * limit - 1]!,
		];
		expect(errors).toEqual(diagnosticSources.map(source => ({
			source,
			reason: 'Template nesting limit exceeded.',
			details: { templateId: 'loop-choice', limit },
		})));

		// Reusing the guard for another subtree is independent of earlier recursive attempts.
		const later = document.createElement('loop-choice');
		const laterRecords = prepare(later).instances;
		expect(laterRecords.size).toBe(limit);
		expect(Array.from(laterRecords.keys())[0]!).toBe(later);
		expect(later.querySelector('p')?.textContent).toBe('Started');
		expect(errors).toHaveLength(3);
		expect(errors[2]!.source).toBe(Array.from(laterRecords.keys())[limit - 1]!);
		expect(errors[2]!.details).toEqual({ templateId: 'loop-choice', limit });
	});

	test('shares the nesting allowance across the caller and alternating templates', () => {
		// The caller and every A or B invocation consume one slot on the same active expansion path.
		document.body.innerHTML = `
			<template id="my-caller">
				<header>Caller</header>
				<choice-a></choice-a>
			</template>
			<template id="choice-a" selectable="true">
				<h2>A</h2>
				<choice-b class="authored"><b>Unexpanded</b></choice-b>
			</template>
			<template id="choice-b" selected="points += 1">
				<h3>B</h3>
				<choice-a class="authored"><b>Unexpanded</b></choice-a>
			</template>
			<my-caller></my-caller>
		`;
		const templates = discoverTemplates(document);
		const prepare = createPreparation(templates, allocateId, guard, false);
		const records = prepare(document).instances;
		const aRecords = Array.from(records.keys()).filter(element => element.localName === 'choice-a');
		const bRecords = Array.from(records.keys()).filter(element => element.localName === 'choice-b');
		const last = Array.from(records.keys())[limit - 1]!;
		const refusedTag = limit % 2 === 0 ? 'choice-b' : 'choice-a';
		const repeated = last.querySelector(refusedTag)!;

		// The combined allowance retains all started ancestors and attributes refusal to its last active instance.
		expect(records.size).toBe(limit);
		expect(aRecords).toHaveLength(Math.ceil((limit - 1) / 2));
		expect(bRecords).toHaveLength(Math.floor((limit - 1) / 2));
		expect(document.querySelector('my-caller header')?.textContent).toBe('Caller');
		expect(document.querySelector('my-caller choice-a h2')?.textContent).toBe('A');
		expect(document.querySelector('my-caller choice-b h3')?.textContent).toBe('B');
		expect(Array.from(records.values())[1]!.selectablePresent).toBe(true);
		expect(Array.from(records.values())[2]!.selectedPresent).toBe(true);
		expect(repeated.hasAttribute('id')).toBe(false);
		expect(repeated.getAttribute('class')).toBe('authored');
		expect(repeated.hasAttribute('selectable')).toBe(false);
		expect(repeated.hasAttribute('selected')).toBe(false);
		expect(repeated.children).toHaveLength(1);
		expect(repeated.querySelector('b')?.textContent).toBe('Unexpanded');
		expect(errors[0]?.source).toBe(last);
		expect(errors).toEqual([{
			source: last,
			reason: 'Template nesting limit exceeded.',
			details: { templateId: refusedTag, limit },
		}]);
	});

	test('refuses nested invocations before processing their scope, dynamic values or provided descendants', () => {
		// A short internal allowance isolates refusal ordering without another hundred-level fixture.
		document.body.innerHTML = `
			<template id="my-parent">
				<child-choice scope selected="@tokens += 1">
					<wic-counter expression="@tokens"></wic-counter>
					<a href="#@tokens" wic-dynamic="href">Untouched</a>
				</child-choice>
			</template>
			<template id="Child-Choice" selectable="true"><p>Expanded</p></template>
			<my-parent></my-parent>
		`;
		const templates = discoverTemplates(document);
		const shortGuard = createTemplateNestingGuard(1);
		const result = createPreparation(templates, allocateId, shortGuard, false)(document);
		const parent = document.querySelector('my-parent')!;
		const refused = parent.querySelector('child-choice')!;
		const counter = refused.querySelector('wic-counter')!;
		const link = refused.querySelector('a')!;

		// Refusal reports the last active source and saved declaration ID, leaving the refused subtree unregistered.
		expect(Array.from(result.instances.keys())).toEqual([parent]);
		expect(result.providedElements.size).toBe(0);
		expect(refused.hasAttribute('id')).toBe(false);
		expect(refused.hasAttribute('selectable')).toBe(false);
		expect(refused.getAttribute('scope')).toBe('');
		expect(refused.getAttribute('selected')).toBe('@tokens += 1');
		expect(counter.getAttribute('expression')).toBe('@tokens');
		expect(link.getAttribute('href')).toBe('#@tokens');
		expect(link.getAttribute('wic-dynamic')).toBe('href');
		for (const element of [refused, counter, link]) {
			expect(result.instances.has(element) || result.providedElements.has(element)).toBe(false);
		}
		expect(errors[0]?.source).toBe(parent);
		expect(errors).toEqual([{
			source: parent,
			reason: 'Template nesting limit exceeded.',
			details: { templateId: 'Child-Choice', limit: 1 },
		}]);
	});

	test('unwinds the active chain after a nested expansion throws so a later operation can use the same guard', () => {
		// Inject a controlled content-copy failure without changing any production service or saved declaration.
		document.body.innerHTML = `
			<template id="my-panel">
				<p>Parent started</p>
				<my-choice></my-choice>
			</template>
			<template id="my-choice">
				<placeholder for="body"><h2>Recovered</h2></placeholder>
			</template>
		`;
		const templates = new Map(discoverTemplates(document));
		const prepare = createPreparation(
			templates, allocateId, createTemplateNestingGuard(2), false,
		);
		const saved = templates.get('my-choice')!;
		let fail = true;
		templates.set('my-choice', {
			...saved,
			cloneContent: () => {
				if (fail) throw new Error('Controlled content failure');
				return saved.cloneContent();
			},
		});
		const failed = document.createElement('my-panel');
		expect(() => prepare(failed).instances).toThrow('Controlled content failure');
		expect(failed.querySelector('p')?.textContent).toBe('Parent started');

		// The test disables the controlled failure and calls the same preparation function on a new my-panel element.
		// The preparation function must expand the new my-panel and nested my-choice instances using the saved definitions.
		// The parent and child fill both slots, so any count left active by the exception would refuse part of this retry.
		fail = false;
		const later = document.createElement('my-panel');
		const records = prepare(later).instances;
		expect(Array.from(records.keys(), element => element.localName)).toEqual(['my-panel', 'my-choice']);
		expect(later.querySelector('my-choice h2')?.textContent).toBe('Recovered');
		expect(errors).toEqual([]);
	});
});
