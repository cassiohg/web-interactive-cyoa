import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import { diagnostics, type ConfigurationDiagnostic } from '../src/diagnostics.ts';
import type { CapturedAttributes } from '../src/configuration-data.ts';
import { createConfigurationProcessor, substituteDynamicValue } from '../src/configuration-processing.ts';
import { createIdAllocator } from '../src/id-allocator.ts';
import { createPreparation } from '../src/template-expansion.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import { createTemplateNestingGuard } from '../src/template-nesting.ts';

/** Exercise the ordinary path with the same services used by configuration owners. */
function processOrdinaryAttributes(element: Element, scopeIds: readonly string[]): boolean {
	const processor = createConfigurationProcessor();
	return processor.processOrdinaryAttributes(element, scopeIds);
}

describe('substituteDynamicValue', () => {
	let window: Window;
	let document: Document;
	let element: Element;
	let errors: ConfigurationDiagnostic[];
	let errorSpy: Mock<typeof diagnostics.error>;
	let warnSpy: Mock<typeof diagnostics.warn>;

	beforeEach(() => {
		// Supply real element sources while capturing diagnostics independently of the console.
		window = new Window();
		// Bridge Happy DOM's declarations to browser DOM types at the fixture boundary.
		document = window.document as unknown as Document;
		element = document.createElement('gear-choice');
		element.id = 'gear-choice_7';
		errors = [];
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(diagnostic => { errors.push(diagnostic); });
		warnSpy = spyOn(diagnostics, 'warn').mockImplementation(() => {});
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		warnSpy.mockRestore();
		// Release each isolated window even when an assertion fails.
		await window.happyDOM.close();
	});

	test.each(['', '\tgold += -2;\nselected("choice-a") '])('preserves values without runs: %j', value => {
		// A value without a scope reference needs no ancestors, even when it is empty.
		expect(substituteDynamicValue(value, [], element, 'selected')).toBe(value);
		expect(errors).toEqual([]);
	});

	test('does not read diagnostic identity when substitution succeeds', () => {
		// Guard the real source element's identity properties against unnecessary snapshot reads.
		Object.defineProperties(element, {
			id: { configurable: true, get(): string { throw new Error('Unexpected diagnostic ID read.'); } },
			localName: { configurable: true, get(): string { throw new Error('Unexpected diagnostic tag read.'); } },
		});
		try {
			expect(substituteDynamicValue('@gold', ['trip-a'], element, 'selected')).toBe('trip_a__gold');
			expect(errors).toEqual([]);
		} finally {
			// Restore normal DOM properties before closing the fixture.
			Reflect.deleteProperty(element, 'id');
			Reflect.deleteProperty(element, 'localName');
		}
	});

	test.each([
		['@gold', 'trip_a__week_2__gold'],
		['@@gold', 'trip_a__gold'],
		['@@@gold', 'year_2026__gold'],
	] as const)('resolves %s as one reference to its requested ancestor', (value, expected) => {
		// Each extra @ selects one farther ancestor rather than adding another copy of the nearest prefix.
		const scopes = Object.freeze(['trip_a__week-2', 'trip-a', 'year-2026']);
		expect(substituteDynamicValue(value, scopes, element, 'selected')).toBe(expected);
		expect(errors).toEqual([]);
	});

	test('resolves separate runs while preserving surrounding whitespace, punctuation and names', () => {
		// Keep HTML references and expression text intact around independently resolved runs.
		const value = ' \t#@notes?outer=@@notes&label=a-b;\nselected("@choice") && @@gold >= 1 \r\n';
		const expected = ' \t#week_2__notes?outer=trip_a__notes&label=a-b;\nselected("week_2__choice")'
			+ ' && trip_a__gold >= 1 \r\n';
		expect(substituteDynamicValue(value, ['week-2', 'trip-a'], element, 'selected')).toBe(expected);
		expect(errors).toEqual([]);
	});

	test('normalizes every scope ID hyphen while retaining hyphens outside the run', () => {
		// An ordinary link can retain hyphens in its target ID while its scope prefix is normalized.
		const link = document.createElement('a');
		link.id = 'notes-link';
		expect(substituteDynamicValue('#@notes-for-day', ['trip--a-b'], link, 'href'))
			.toBe('#trip__a_b__notes-for-day');
		expect(errors).toEqual([]);
	});

	test('does not reinterpret @ characters inside an inserted scope prefix', () => {
		// Resolve original runs once; a supplied scope ID remains literal apart from hyphen normalization.
		expect(substituteDynamicValue('@first + @second', ['kept-@scope'], element, 'selected'))
			.toBe('kept_@scope__first + kept_@scope__second');
		expect(errors).toEqual([]);
	});

	test('accepts an existing empty scope ID without reporting missing depth', () => {
		// An empty nearest ID still occupies a scope level, leaving the next run to select its outer ancestor.
		expect(substituteDynamicValue('@gold + @@gold', ['', 'trip-a'], element, 'selected'))
			.toBe('__gold + trip_a__gold');
		expect(errors).toEqual([]);
	});

	test.each([
		{ value: '@gold', scopes: [], run: '@', depth: 1 },
		{ value: '@@gold', scopes: ['trip-a'], run: '@@', depth: 2 },
	])('reports insufficient depth and retains the empty-ID separator: %j', ({ value, scopes, run, depth }) => {
		// Even with no matching ancestor, retain the parameter suffix and provide full attribute-origin context.
		expect(substituteDynamicValue(value, scopes, element, 'selected')).toBe('__gold');
		expect(errors).toEqual([{
			source: element,
			attributeName: 'selected',
			attributeValue: value,
			reason: expect.stringContaining('ancestor scopes'),
			offendingPart: run,
			details: { requestedDepth: depth, availableDepth: scopes.length },
		}]);
		expect(errors[0]?.source).toBe(element);
	});

	test('preserves valid references and reports each missing reference against the original value', () => {
		// Earlier successful substitutions must not alter the raw attribute value reported for later failures.
		const value = '@gold + @@@silver + @@bronze + @@@copper';
		const counter = document.createElement('wic-counter');
		counter.id = '';
		expect(substituteDynamicValue(value, ['trip-a', 'year'], counter, 'expression'))
			.toBe('trip_a__gold + __silver + year__bronze + __copper');
		const expectedDiagnostic = {
			source: counter,
			attributeName: 'expression',
			attributeValue: value,
			reason: expect.stringContaining('ancestor scopes'),
			offendingPart: '@@@',
			details: { requestedDepth: 3, availableDepth: 2 },
		};
		expect(errors).toEqual([expectedDiagnostic, expectedDiagnostic]);
		for (const error of errors) expect(error.source).toBe(counter);
	});
});

describe('processOrdinaryAttributes', () => {
	let window: Window;
	let document: Document;
	let errors: ConfigurationDiagnostic[];
	let errorSpy: Mock<typeof diagnostics.error>;
	let warnSpy: Mock<typeof diagnostics.warn>;

	beforeEach(() => {
		// Isolate ordinary HTML markup and collect diagnostics without using the console.
		window = new Window();
		// Bridge Happy DOM's declarations to browser DOM types only at the fixture boundary.
		document = window.document as unknown as Document;
		errors = [];
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(diagnostic => { errors.push(diagnostic); });
		warnSpy = spyOn(diagnostics, 'warn').mockImplementation(() => {});
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		warnSpy.mockRestore();
		// Release the isolated window after successful or failed assertions.
		await window.happyDOM.close();
	});

	test.each([undefined, '', ' ; \t ; '])('leaves markup unchanged without an applicable opt-in list: %j', list => {
		// A missing or empty list must not rewrite ordinary IDs, links, attributes or text.
		const element = document.createElement('a');
		element.id = '@link';
		element.setAttribute('href', '#@notes');
		element.innerHTML = '<span title="@title">@body</span>';
		if (list !== undefined) element.setAttribute('wic-dynamic', list);
		const original = element.outerHTML;
		const expected = list !== undefined;
		expect(processOrdinaryAttributes(element, ['trip-a'])).toBe(expected);
		expect(element.outerHTML).toBe(original);
		expect(errors).toEqual([]);
	});

	test('uses trimmed semicolon-separated names while ignoring empty entries', () => {
		// Each listed attribute resolves against the same already-resolved ancestor IDs.
		const element = document.createElement('a');
		element.setAttribute('href', '#@notes');
		element.setAttribute('title', '@title / @@heading');
		const list = ' ; href ; \t title;;';
		element.setAttribute('wic-dynamic', list);
		const optedIn = processOrdinaryAttributes(element, ['week-2', 'trip-a']);
		expect(element.getAttribute('href')).toBe('#week_2__notes');
		expect(element.getAttribute('title')).toBe('week_2__title / trip_a__heading');
		expect(element.getAttribute('wic-dynamic')).toBe(list);
		expect(optedIn).toBe(true);
		expect(errors).toEqual([]);
	});

	test('skips missing attributes without creating them or skipping later listed values', () => {
		// A missing named attribute has no value to resolve; later listed values still participate.
		const element = document.createElement('p');
		element.setAttribute('wic-dynamic', 'missing; data-label');
		element.setAttribute('data-label', '@caption');
		expect(processOrdinaryAttributes(element, ['trip-a'])).toBe(true);
		expect(element.hasAttribute('missing')).toBe(false);
		expect(element.getAttribute('data-label')).toBe('trip_a__caption');
		expect(errors).toEqual([]);
	});

	test.each(['href;href', 'href; HREF ;hReF'])('substitutes an attribute once for duplicate list %j', list => {
		// Reprocessing would reinterpret the literal @ inserted from the scope ID and corrupt the result.
		const element = document.createElement('a');
		element.setAttribute('href', '#@notes');
		element.setAttribute('wic-dynamic', list);
		expect(processOrdinaryAttributes(element, ['kept-@scope'])).toBe(true);
		expect(element.getAttribute('href')).toBe('#kept_@scope__notes');
		expect(errors).toEqual([]);
	});

	test('rewrites only opted-in attributes without visiting text or descendants', () => {
		// An opted-in link does not opt in its other attributes or anything inside it.
		document.body.innerHTML = `
			<a id="@link" href="#@notes" title="@title" wic-dynamic="href">
				<span data-note="@child">@body</span>
			</a>
		`;
		const element = document.body.firstElementChild!;
		const originalContent = element.innerHTML;
		const optedIn = processOrdinaryAttributes(element, ['trip-a']);
		expect(element.getAttribute('href')).toBe('#trip_a__notes');
		expect(element.id).toBe('@link');
		expect(element.getAttribute('title')).toBe('@title');
		expect(element.innerHTML).toBe(originalContent);
		expect(optedIn).toBe(true);
	});

	test('resolves an ordinary ID when it is explicitly listed', () => {
		// Explicitly listing the ID allows it to resolve alongside other listed attributes.
		const element = document.createElement('p');
		element.id = '@notes';
		element.setAttribute('data-label', '@caption');
		element.setAttribute('wic-dynamic', 'id;data-label');
		expect(processOrdinaryAttributes(element, ['trip-a'])).toBe(true);
		expect(element.id).toBe('trip_a__notes');
		expect(element.getAttribute('data-label')).toBe('trip_a__caption');
	});

	test('skips empty and plain listed values without requiring a scope', () => {
		// Listed values without dynamic runs remain unchanged while the opt-in is still reported.
		const element = document.createElement('p');
		element.setAttribute('data-empty', '');
		element.setAttribute('title', 'Plain-text');
		element.setAttribute('wic-dynamic', 'data-empty;title');
		const original = element.outerHTML;
		expect(processOrdinaryAttributes(element, [])).toBe(true);
		expect(element.outerHTML).toBe(original);
		expect(errors).toEqual([]);
	});

	test('reports each missing scope using its owning attribute and original value while applying fallbacks', () => {
		// Successful runs and earlier attributes must not replace the raw context used by later errors.
		const element = document.createElement('a');
		element.id = 'notes-link';
		element.setAttribute('href', '#@notes?outer=@@title');
		element.setAttribute('data-extra', '@@@extra');
		element.setAttribute('wic-dynamic', 'href;data-extra');
		const optedIn = processOrdinaryAttributes(element, ['trip-a']);
		expect(element.getAttribute('href')).toBe('#trip_a__notes?outer=__title');
		expect(element.getAttribute('data-extra')).toBe('__extra');
		expect(optedIn).toBe(true);
		expect(errors).toEqual([
			{
				source: element,
				attributeName: 'href',
				attributeValue: '#@notes?outer=@@title',
				reason: expect.stringContaining('ancestor scopes'),
				offendingPart: '@@',
				details: { requestedDepth: 2, availableDepth: 1 },
			},
			{
				source: element,
				attributeName: 'data-extra',
				attributeValue: '@@@extra',
				reason: expect.stringContaining('ancestor scopes'),
				offendingPart: '@@@',
				details: { requestedDepth: 3, availableDepth: 1 },
			},
		]);
		for (const error of errors) expect(error.source).toBe(element);
	});
});

describe('configuration processor dynamic attributes', () => {
	let window: Window;
	let document: Document;
	let errors: ConfigurationDiagnostic[];
	let errorSpy: Mock<typeof diagnostics.error>;
	let warnSpy: Mock<typeof diagnostics.warn>;

	beforeEach(() => {
		window = new Window();
		document = window.document as unknown as Document;
		errors = [];
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(diagnostic => { errors.push(diagnostic); });
		warnSpy = spyOn(diagnostics, 'warn').mockImplementation(() => {});
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		warnSpy.mockRestore();
		await window.happyDOM.close();
	});

	function processInstance(element: Element, scopeIds: readonly string[]): CapturedAttributes {
		const processor = createConfigurationProcessor();
		const attributes: CapturedAttributes = new Map();
		processor.processInstanceConfiguration(element, scopeIds, attributes);
		return attributes;
	}

	function processProvided(element: Element, scopeIds: readonly string[]): CapturedAttributes {
		const processor = createConfigurationProcessor();
		const providedElements = new Map<Element, CapturedAttributes>();
		processor.processProvidedConfiguration(element, scopeIds, providedElements);
		return providedElements.get(element)!;
	}

	function expectSaved(attributes: CapturedAttributes, name: string, originalValue: string, resolvedValue: string): void {
		expect(attributes.get(name)).toMatchObject({ originalValue, resolvedValue });
	}

	test.each([
		['id', '@choice', 'trip_a__choice'],
		['selected', '@gold += -2', '@gold += -2'],
		['exclusive', '@tools; @@gear', '@tools; @@gear'],
		['colors', '@accent: @gold > 0', '@accent: @gold > 0'],
		['selectable', '@gold >= 2', '@gold >= 2'],
		['lock', 'selected("@gate")', 'selected("@gate")'],
		['force-select', '@bonus > 0', '@bonus > 0'],
		['freeze', 'selected("@trigger")', 'selected("@trigger")'],
		['hide', '@days <= 0', '@days <= 0'],
	] as const)('captures instance %s during traversal and resolves only its ID', (name, rawValue, traversalValue) => {
		const element = document.createElement('gear-choice');
		element.id = 'authored-choice';
		element.setAttribute(name, rawValue);
		const attributes = processInstance(element, ['trip-a', 'season']);
		expectSaved(attributes, name, rawValue, traversalValue);
		expect(element.getAttribute(name)).toBe(traversalValue);
		expect(errors).toEqual([]);
	});

	test.each([false, true])('saves supported plain fields and excludes ordinary attributes, plain fields = %j', plain => {
		const element = document.createElement('gear-choice');
		element.id = 'gear-choice_1';
		element.setAttribute('class', '@theme');
		if (plain) {
			element.setAttribute('selected', 'gold += -2');
			element.setAttribute('selectable', '');
			element.setAttribute('lock', 'false');
		}
		const original = element.outerHTML;
		const attributes = processInstance(element, []);
		expectSaved(attributes, 'id', 'gear-choice_1', 'gear-choice_1');
		expect(attributes.has('class')).toBe(false);
		for (const [name, value] of [['selected', 'gold += -2'], ['selectable', ''], ['lock', 'false']] as const) {
			if (plain) expectSaved(attributes, name, value, value);
			else expect(attributes.has(name)).toBe(false);
		}
		expect(element.outerHTML).toBe(original);
		expect(errors).toEqual([]);
	});

	test('leaves ordinary instance attributes, state names and descendants untouched', () => {
		const element = document.createElement('gear-choice');
		element.id = 'authored-choice';
		element.setAttribute('selected', '@gold += 1');
		const excluded = ['class', 'title', 'href', 'hidden', 'locked', 'force-selected', 'frozen', 'scope'];
		for (const name of excluded) element.setAttribute(name, '@untouched');
		element.setAttribute('wic-dynamic', 'title;class');
		element.innerHTML = '<span selected="@child += 1">@body</span>';
		const originalContent = element.innerHTML;
		const attributes = processInstance(element, ['trip-a']);
		expectSaved(attributes, 'selected', '@gold += 1', '@gold += 1');
		for (const name of excluded) {
			expect(element.getAttribute(name)).toBe('@untouched');
			expect(attributes.has(name)).toBe(false);
		}
		expect(element.getAttribute('wic-dynamic')).toBe('title;class');
		expect(element.innerHTML).toBe(originalContent);
		expect(errors).toEqual([]);
	});

	test.each([
		['wic-clipboard', 'id', '@control', 'trip_a__control'],
		['wic-counter', 'id', '@control', 'trip_a__control'],
		['wic-cloner', 'id', '@control', 'trip_a__control'],
		['wic-cloner-remover', 'id', '@control', 'trip_a__control'],
		['wic-summary', 'id', '@control', 'trip_a__control'],
		['wic-reset', 'id', '@control', 'trip_a__control'],
		['wic-counter', 'expression', ' @gold + @@silver ', ' @gold + @@silver '],
		['wic-counter', 'colors', '@accent: @@gold > 0', '@accent: @@gold > 0'],
		['wic-cloner', 'location', '#@notes, #@@heading', '#trip_a__notes, #season__heading'],
		['wic-cloner', 'template', '@my-card', 'trip_a__my-card'],
		['wic-cloner-remover', 'for', '@@cards', 'season__cards'],
		['wic-summary', 'selector', '#@choice, #@@choice', '#trip_a__choice, #season__choice'],
		['wic-clipboard', 'expression-total', ' @gold + @@silver ', ' @gold + @@silver '],
		['wic-clipboard', 'selected-choice', '@gold += -2', '@gold += -2'],
		['wic-clipboard', 'exclusive-choice', '@tools; @@gear', '@tools; @@gear'],
		['wic-clipboard', 'colors-theme', '@accent: @@gold > 0', '@accent: @@gold > 0'],
	] as const)('captures provided %s %s while resolving IDs and control attributes', (tag, name, rawValue, resolvedValue) => {
		const element = document.createElement(tag);
		element.id = 'authored-control';
		element.setAttribute(name, rawValue);
		const attributes = processProvided(element, ['trip-a', 'season']);
		expectSaved(attributes, name, rawValue, resolvedValue);
		expect(element.getAttribute(name)).toBe(resolvedValue);
		expect(element.hasAttribute('wic-dynamic')).toBe(false);
		expect(errors).toEqual([]);
	});

	test.each([
		['wic-clipboard', ['expression-total', 'selected-choice', 'exclusive-choice', 'colors-theme']],
		['wic-counter', ['expression', 'colors']],
		['wic-cloner', ['location', 'template']],
		['wic-cloner-remover', ['for']],
		['wic-summary', ['selector']],
		['wic-reset', []],
	] as const)('saves absent, empty and plain eligible values on %s without substitution', (tag, names) => {
		const element = document.createElement(tag);
		const absent = processProvided(element, []);
		for (const name of names) expect(absent.has(name)).toBe(false);
		for (const value of ['', 'plainValue']) {
			element.id = value;
			for (const name of names) element.setAttribute(name, value);
			const original = element.outerHTML;
			const attributes = processProvided(element, []);
			expectSaved(attributes, 'id', value, value);
			for (const name of names) expectSaved(attributes, name, value, value);
			expect(element.outerHTML).toBe(original);
		}
		// Traversal captures even empty or malformed configuration values for later validation.
		expect(errors).toEqual([]);
	});

	test.each([
		['wic-cloner', ['mode', 'order', 'limit']],
		['wic-cloner-remover', ['order']],
		['wic-clipboard', ['expression', 'selected', 'exclusive', 'colors', 'value', 'data-expression-total']],
	] as const)('does not dynamically resolve excluded values on %s', (tag, names) => {
		const element = document.createElement(tag);
		for (const name of names) element.setAttribute(name, '@untouched');
		const original = element.outerHTML;
		const attributes = processProvided(element, []);
		for (const name of names) {
			if (tag === 'wic-clipboard') expect(attributes.has(name)).toBe(false);
			else expectSaved(attributes, name, '@untouched', '@untouched');
		}
		expect(element.outerHTML).toBe(original);
		expect(errors.filter(error => error.reason.includes('ancestor scopes'))).toEqual([]);
	});

	test.each([
		['http://www.w3.org/1999/xhtml', 'wic-debug'],
		['http://www.w3.org/1999/xhtml', 'wic-unknown'],
		['http://www.w3.org/1999/xhtml', 'div'],
		['http://www.w3.org/2000/svg', 'wic-counter'],
		['http://www.w3.org/1998/Math/MathML', 'wic-clipboard'],
	] as const)('excludes %s %s from provided configuration processing', (namespace, tag) => {
		const element = document.createElementNS(namespace, tag);
		for (const name of ['id', 'keep-configurations', 'state-change', 'expression', 'expression-total']) {
			element.setAttribute(name, '@untouched');
		}
		element.setAttribute('wic-dynamic', 'id;expression');
		const original = element.outerHTML;
		const scope = document.createElement('section');
		scope.id = 'trip-a';
		scope.setAttribute('scope', '');
		scope.append(element);
		const prepare = createPreparation(
			new Map(), createIdAllocator(document), createTemplateNestingGuard(), true,
		);
		const result = prepare(scope);
		expect(result.instances.size).toBe(0);
		expect(result.providedElements.size).toBe(0);
		if (tag !== 'div') expect(element.outerHTML).toBe(original);
		else {
			expect(element.id).toBe('trip_a__untouched');
			expect(element.getAttribute('expression')).toBe('trip_a__untouched');
		}
		expect(errors).toEqual([]);
	});

	test('leaves ordinary provided attributes, text and descendants untouched despite an opt-in list', () => {
		const element = document.createElement('wic-counter');
		element.setAttribute('expression', '@gold');
		for (const name of ['title', 'class', 'href', 'data-label']) element.setAttribute(name, '@untouched');
		element.setAttribute('wic-dynamic', 'title;class;href;data-label');
		element.innerHTML = '<wic-counter id="@child" expression="@silver">@body</wic-counter>';
		const originalContent = element.innerHTML;
		const attributes = processProvided(element, ['trip-a']);
		expectSaved(attributes, 'expression', '@gold', '@gold');
		for (const name of ['title', 'class', 'href', 'data-label']) {
			expect(element.getAttribute(name)).toBe('@untouched');
			expect(attributes.has(name)).toBe(false);
		}
		expect(element.getAttribute('wic-dynamic')).toBe('title;class;href;data-label');
		expect(element.innerHTML).toBe(originalContent);
		expect(errors).toEqual([]);
	});

	function prepareOwner(element: Element, scopeId?: string): CapturedAttributes {
		document.body.innerHTML = '<template id="gear-choice"></template>';
		const parent = scopeId === undefined ? document.body : document.createElement('section');
		if (scopeId !== undefined) {
			parent.id = scopeId;
			parent.setAttribute('scope', '');
			document.body.append(parent);
		}
		parent.append(element);
		const prepare = createPreparation(
			discoverTemplates(document), createIdAllocator(document),
			createTemplateNestingGuard(), true,
		);
		const prepared = prepare(document);
		return prepared.instances.get(element)?.attributes ?? prepared.providedElements.get(element)!;
	}

	test.each([
		['gear-choice', 'selectable', '@@gold > 0', '__gold > 0'],
		['wic-counter', 'expression', '@gold + @@silver', 'trip_a__gold + __silver'],
	] as const)('resolves %s ID before reporting errors in earlier-authored %s', (tag, name, rawValue, resolvedValue) => {
		const element = document.createElement(tag);
		element.setAttribute(name, rawValue);
		element.id = '@control';
		const reportedIds: string[] = [];
		errorSpy.mockImplementation(diagnostic => {
			reportedIds.push(diagnostic.source.id);
			errors.push(diagnostic);
		});
		const attributes = prepareOwner(element, 'trip-a');
		expectSaved(attributes, 'id', '@control', 'trip_a__control');
		expectSaved(attributes, name, rawValue, resolvedValue);
		expect(element.id).toBe('trip_a__control');
		expect(element.getAttribute(name)).toBe(resolvedValue);
		expect(errors).toEqual([{
			source: element,
			attributeName: name,
			attributeValue: rawValue,
			reason: expect.stringContaining('ancestor scopes'),
			offendingPart: '@@',
			details: { requestedDepth: 2, availableDepth: 1 },
		}]);
		expect(errors[0]?.source).toBe(element);
		expect(reportedIds).toEqual(['trip_a__control']);
	});

	test.each([
		['gear-choice', 'selected', '@gold += 1', '__gold += 1'],
		['wic-counter', 'expression', '@gold', '__gold'],
	] as const)('retains the live %s source through ID and configuration fallbacks', (tag, name, rawValue, resolvedValue) => {
		const element = document.createElement(tag);
		element.id = '@control';
		element.setAttribute(name, rawValue);
		const reportedIds: string[] = [];
		errorSpy.mockImplementation(diagnostic => {
			reportedIds.push(diagnostic.source.id);
			errors.push(diagnostic);
		});
		const attributes = prepareOwner(element);
		expectSaved(attributes, 'id', '@control', '__control');
		expectSaved(attributes, name, rawValue, resolvedValue);
		expect(element.id).toBe('__control');
		expect(element.getAttribute(name)).toBe(resolvedValue);
		expect(errors).toEqual(['id', name].map(attributeName => ({
			source: element,
			attributeName,
			attributeValue: attributeName === 'id' ? '@control' : rawValue,
			reason: expect.stringContaining('ancestor scopes'),
			offendingPart: '@',
			details: { requestedDepth: 1, availableDepth: 0 },
		})));
		for (const error of errors) expect(error.source).toBe(element);
		expect(reportedIds).toEqual(['@control', '__control']);
		element.id = 'edited-control';
		expect(errors[0]?.source.id).toBe('edited-control');
		expect(errors[0]?.attributeValue).toBe('@control');
		expect(errors[1]?.attributeValue).toBe(rawValue);
	});

	test('resolves the clipboard ID while preserving configuration with unavailable scope depths', () => {
		const clipboard = document.createElement('wic-clipboard');
		clipboard.setAttribute('expression-total', '@gold + @@silver');
		clipboard.id = '@control';
		const attributes = prepareOwner(clipboard, 'trip-a');
		expectSaved(attributes, 'id', '@control', 'trip_a__control');
		expectSaved(attributes, 'expression-total', '@gold + @@silver', '@gold + @@silver');
		expect(clipboard.getAttribute('expression-total')).toBe('@gold + @@silver');
		expect(errors).toEqual([]);
	});

	test.each([
		['gear-choice', 'selected'],
		['wic-clipboard', 'selected-choice'],
	] as const)('retains %s saved strings after DOM edits and attribute removal', (tag, name) => {
		const element = document.createElement(tag);
		element.id = 'authored-choice';
		element.setAttribute(name, '@gold += 1');
		const attributes = tag === 'gear-choice' ? processInstance(element, ['trip-a']) : processProvided(element, ['trip-a']);
		expect(element.getAttribute(name)).toBe('@gold += 1');
		element.setAttribute(name, 'edited');
		expectSaved(attributes, name, '@gold += 1', '@gold += 1');
		element.removeAttribute(name);
		expectSaved(attributes, name, '@gold += 1', '@gold += 1');
		expect(errors).toEqual([]);
	});
});

describe('dynamic parameters during template expansion', () => {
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

	test('resolves expanded defaults and replacements using each instance ancestor scope', () => {
		// Defaults and supplied content join the traversal before their dynamic values are resolved.
		document.body.innerHTML = `
			<template id="my-week" scope selected="@tokens += 1">
				<wic-counter expression="@tokens"></wic-counter>
				<placeholder for="link"><a href="#@default">Default</a></placeholder>
			</template>
			<section id="year-a" scope>
				<my-week id="@week">
					<replacement for="link">
						<a id="@link" href="#@tokens" title="@untouched" wic-dynamic="id;href">Supplied</a>
						<a id="@plain" href="#@plain">Plain</a>
					</replacement>
				</my-week>
			</section>
		`;
		const templates = discoverTemplates(document);
		const result = createPreparation(templates, allocateId, guard, false)(document);
		const week = document.querySelector('my-week')!;
		const counter = week.querySelector('wic-counter')!;
		const [link, plain] = Array.from(week.querySelectorAll('a'));

		// The instance excludes its own scope, while descendants use its already resolved ID.
		expect(week.id).toBe('year_a__week');
		expect(week.hasAttribute('selected')).toBe(false);
		expect(result.instances.get(week)?.attributes.get('selected')?.resolvedValue).toBe('year_a__tokens += 1');
		expect(counter.hasAttribute('expression')).toBe(false);
		expect(link!.id).toBe('year_a__week__link');
		expect(link!.getAttribute('href')).toBe('#year_a__week__tokens');
		expect(link!.getAttribute('title')).toBe('@untouched');
		expect(plain!.id).toBe('@plain');
		expect(plain!.getAttribute('href')).toBe('#@plain');
		expect(Array.from(result.instances.keys())).toContain(week);
		expect(result.instances.get(week)!.selectedPresent).toBe(true);
		expect(result.providedElements.get(counter)?.get('expression')?.resolvedValue).toBe('year_a__week__tokens');
		expect(result.instances.has(link!) || result.providedElements.has(link!)).toBe(false);
		expect(result.instances.has(plain!) || result.providedElements.has(plain!)).toBe(false);
		for (const element of [document.querySelector('section')!, week]) {
			expect(element.hasAttribute('scope')).toBe(false);
		}
		expect(link!.hasAttribute('wic-dynamic')).toBe(false);
		expect(templates.get('my-week')!.attributes.get('scope')).toBe('');
		expect(templates.get('my-week')!.attributes.get('selected')).toBe('@tokens += 1');
		expect(errors).toEqual([]);
	});
});
