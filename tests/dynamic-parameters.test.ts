import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import type { ConfigurationDiagnostic, Diagnostics } from '../src/diagnostics.ts';
import {
	prepareScope,
	substituteDynamicValue,
	substituteInstanceDynamicAttributes,
	substituteOrdinaryDynamicAttributes,
	substituteProvidedDynamicAttributes,
} from '../src/dynamic-parameters.ts';
import { createIdAllocator } from '../src/id-allocator.ts';

describe('substituteDynamicValue', () => {
	let window: Window;
	let document: Document;
	let element: Element;
	let errors: ConfigurationDiagnostic[];
	let diagnostics: Diagnostics;

	beforeEach(() => {
		// Supply real element sources while capturing diagnostics independently of the console.
		window = new Window();
		// Bridge Happy DOM's declarations to browser DOM types at the fixture boundary.
		document = window.document as unknown as Document;
		element = document.createElement('gear-choice');
		element.id = 'gear-choice_7';
		errors = [];
		diagnostics = {
			error: diagnostic => { errors.push(diagnostic); },
			warn: () => {},
			stateChange: () => {},
		};
	});

	afterEach(async () => {
		// Release each isolated window even when an assertion fails.
		await window.happyDOM.close();
	});

	test.each(['', '\tgold += -2;\nselected("choice-a") '])('preserves values without runs: %j', value => {
		// A value without a scope reference needs no ancestors, even when it is empty.
		expect(substituteDynamicValue(value, [], element, 'selected', diagnostics)).toBe(value);
		expect(errors).toEqual([]);
	});

	test('does not read diagnostic identity when substitution succeeds', () => {
		// Guard the real source element's identity properties against unnecessary snapshot reads.
		Object.defineProperties(element, {
			id: { configurable: true, get(): string { throw new Error('Unexpected diagnostic ID read.'); } },
			localName: { configurable: true, get(): string { throw new Error('Unexpected diagnostic tag read.'); } },
		});
		try {
			expect(substituteDynamicValue('@gold', ['trip-a'], element, 'selected', diagnostics)).toBe('trip_a__gold');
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
		expect(substituteDynamicValue(value, scopes, element, 'selected', diagnostics)).toBe(expected);
		expect(errors).toEqual([]);
	});

	test('resolves separate runs while preserving surrounding whitespace, punctuation and names', () => {
		// Keep HTML references and expression text intact around independently resolved runs.
		const value = ' \t#@notes?outer=@@notes&label=a-b;\nselected("@choice") && @@gold >= 1 \r\n';
		const expected = ' \t#week_2__notes?outer=trip_a__notes&label=a-b;\nselected("week_2__choice")'
			+ ' && trip_a__gold >= 1 \r\n';
		expect(substituteDynamicValue(value, ['week-2', 'trip-a'], element, 'selected', diagnostics)).toBe(expected);
		expect(errors).toEqual([]);
	});

	test('normalizes every scope ID hyphen while retaining hyphens outside the run', () => {
		// An ordinary link can retain hyphens in its target ID while its scope prefix is normalized.
		const link = document.createElement('a');
		link.id = 'notes-link';
		expect(substituteDynamicValue('#@notes-for-day', ['trip--a-b'], link, 'href', diagnostics))
			.toBe('#trip__a_b__notes-for-day');
		expect(errors).toEqual([]);
	});

	test('does not reinterpret @ characters inside an inserted scope prefix', () => {
		// Resolve original runs once; a supplied scope ID remains literal apart from hyphen normalization.
		expect(substituteDynamicValue('@first + @second', ['kept-@scope'], element, 'selected', diagnostics))
			.toBe('kept_@scope__first + kept_@scope__second');
		expect(errors).toEqual([]);
	});

	test('accepts an existing empty scope ID without reporting missing depth', () => {
		// An empty nearest ID still occupies a scope level, leaving the next run to select its outer ancestor.
		expect(substituteDynamicValue('@gold + @@gold', ['', 'trip-a'], element, 'selected', diagnostics))
			.toBe('__gold + trip_a__gold');
		expect(errors).toEqual([]);
	});

	test.each([
		{ value: '@gold', scopes: [], run: '@', depth: 1 },
		{ value: '@@gold', scopes: ['trip-a'], run: '@@', depth: 2 },
	])('reports insufficient depth and retains the empty-ID separator: %j', ({ value, scopes, run, depth }) => {
		// Even with no matching ancestor, retain the parameter suffix and provide full attribute-origin context.
		expect(substituteDynamicValue(value, scopes, element, 'selected', diagnostics)).toBe('__gold');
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
		expect(substituteDynamicValue(value, ['trip-a', 'year'], counter, 'expression', diagnostics))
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

describe('substituteOrdinaryDynamicAttributes', () => {
	let window: Window;
	let document: Document;
	let errors: ConfigurationDiagnostic[];
	let diagnostics: Diagnostics;

	beforeEach(() => {
		// Isolate ordinary HTML markup and collect diagnostics without using the console.
		window = new Window();
		// Bridge Happy DOM's declarations to browser DOM types only at the fixture boundary.
		document = window.document as unknown as Document;
		errors = [];
		diagnostics = {
			error: diagnostic => { errors.push(diagnostic); },
			warn: () => {},
			stateChange: () => {},
		};
	});

	afterEach(async () => {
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
		const expected = list === undefined ? undefined : [];
		expect(substituteOrdinaryDynamicAttributes(element, ['trip-a'], diagnostics)).toEqual(expected);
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
		const records = substituteOrdinaryDynamicAttributes(element, ['week-2', 'trip-a'], diagnostics);
		expect(element.getAttribute('href')).toBe('#week_2__notes');
		expect(element.getAttribute('title')).toBe('week_2__title / trip_a__heading');
		expect(element.getAttribute('wic-dynamic')).toBe(list);
		expect(records).toEqual([
			{ element, attributeName: 'href', rawValue: '#@notes', resolvedValue: '#week_2__notes' },
			{ element, attributeName: 'title', rawValue: '@title / @@heading', resolvedValue: 'week_2__title / trip_a__heading' },
		]);
		expect(errors).toEqual([]);
	});

	test('skips missing attributes without creating them or skipping later listed values', () => {
		// A missing named attribute has no value to resolve or include in the returned records.
		const element = document.createElement('p');
		element.setAttribute('wic-dynamic', 'missing; data-label');
		element.setAttribute('data-label', '@caption');
		expect(substituteOrdinaryDynamicAttributes(element, ['trip-a'], diagnostics)).toEqual([
			{ element, attributeName: 'data-label', rawValue: '@caption', resolvedValue: 'trip_a__caption' },
		]);
		expect(element.hasAttribute('missing')).toBe(false);
		expect(element.getAttribute('data-label')).toBe('trip_a__caption');
		expect(errors).toEqual([]);
	});

	test.each(['href;href', 'href; HREF ;hReF'])('substitutes an attribute once for duplicate list %j', list => {
		// Reprocessing would reinterpret the literal @ inserted from the scope ID and corrupt the result.
		const element = document.createElement('a');
		element.setAttribute('href', '#@notes');
		element.setAttribute('wic-dynamic', list);
		expect(substituteOrdinaryDynamicAttributes(element, ['kept-@scope'], diagnostics)).toEqual([
			{ element, attributeName: 'href', rawValue: '#@notes', resolvedValue: '#kept_@scope__notes' },
		]);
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
		const records = substituteOrdinaryDynamicAttributes(element, ['trip-a'], diagnostics);
		expect(element.getAttribute('href')).toBe('#trip_a__notes');
		expect(element.id).toBe('@link');
		expect(element.getAttribute('title')).toBe('@title');
		expect(element.innerHTML).toBe(originalContent);
		expect(records?.map(record => record.attributeName)).toEqual(['href']);
	});

	test('resolves an ordinary ID when it is explicitly listed', () => {
		// Keep the original ID in the records even after the owning element receives its resolved ID.
		const element = document.createElement('p');
		element.id = '@notes';
		element.setAttribute('data-label', '@caption');
		element.setAttribute('wic-dynamic', 'id;data-label');
		expect(substituteOrdinaryDynamicAttributes(element, ['trip-a'], diagnostics)).toEqual([
			{ element, attributeName: 'id', rawValue: '@notes', resolvedValue: 'trip_a__notes' },
			{ element, attributeName: 'data-label', rawValue: '@caption', resolvedValue: 'trip_a__caption' },
		]);
		expect(element.id).toBe('trip_a__notes');
		expect(element.getAttribute('data-label')).toBe('trip_a__caption');
	});

	test('skips empty and plain listed values without requiring a scope', () => {
		// Listed values without dynamic runs remain unchanged and produce no retained records.
		const element = document.createElement('p');
		element.setAttribute('data-empty', '');
		element.setAttribute('title', 'Plain-text');
		element.setAttribute('wic-dynamic', 'data-empty;title');
		const original = element.outerHTML;
		expect(substituteOrdinaryDynamicAttributes(element, [], diagnostics)).toEqual([]);
		expect(element.outerHTML).toBe(original);
		expect(errors).toEqual([]);
	});

	test('retains raw and resolved record values after the DOM attribute changes or is removed', () => {
		// Later processing may rewrite or remove an attribute without replacing these saved strings.
		const element = document.createElement('a');
		element.setAttribute('href', '#@notes');
		element.setAttribute('wic-dynamic', 'href');
		const records = substituteOrdinaryDynamicAttributes(element, ['trip-a'], diagnostics);
		element.setAttribute('href', '#edited');
		expect(records).toEqual([
			{ element, attributeName: 'href', rawValue: '#@notes', resolvedValue: '#trip_a__notes' },
		]);
		element.removeAttribute('href');
		expect(records).toEqual([
			{ element, attributeName: 'href', rawValue: '#@notes', resolvedValue: '#trip_a__notes' },
		]);
	});

	test('reports each missing scope using its owning attribute and original value while applying fallbacks', () => {
		// Successful runs and earlier attributes must not replace the raw context used by later errors.
		const element = document.createElement('a');
		element.id = 'notes-link';
		element.setAttribute('href', '#@notes?outer=@@title');
		element.setAttribute('data-extra', '@@@extra');
		element.setAttribute('wic-dynamic', 'href;data-extra');
		const records = substituteOrdinaryDynamicAttributes(element, ['trip-a'], diagnostics);
		expect(element.getAttribute('href')).toBe('#trip_a__notes?outer=__title');
		expect(element.getAttribute('data-extra')).toBe('__extra');
		expect(records).toEqual([
			{ element, attributeName: 'href', rawValue: '#@notes?outer=@@title', resolvedValue: '#trip_a__notes?outer=__title' },
			{ element, attributeName: 'data-extra', rawValue: '@@@extra', resolvedValue: '__extra' },
		]);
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

describe('substituteInstanceDynamicAttributes', () => {
	let window: Window;
	let document: Document;
	let errors: ConfigurationDiagnostic[];
	let diagnostics: Diagnostics;

	beforeEach(() => {
		// Isolate instance markup and collect diagnostics without connecting the startup pipeline.
		window = new Window();
		// Bridge Happy DOM's declarations to browser DOM types at the fixture boundary.
		document = window.document as unknown as Document;
		errors = [];
		diagnostics = {
			error: diagnostic => { errors.push(diagnostic); },
			warn: () => {},
			stateChange: () => {},
		};
	});

	afterEach(async () => {
		// Release each isolated window even when an assertion fails.
		await window.happyDOM.close();
	});

	test.each([
		['id', '@choice', 'trip_a__choice'],
		['selected', '@gold += -2', 'trip_a__gold += -2'],
		['exclusive', '@tools; @@gear', 'trip_a__tools; season__gear'],
		['colors', '@accent: @gold > 0', 'trip_a__accent: trip_a__gold > 0'],
		['selectable', '@gold >= 2', 'trip_a__gold >= 2'],
		['lock', 'selected("@gate")', 'selected("trip_a__gate")'],
		['force-select', '@bonus > 0', 'trip_a__bonus > 0'],
		['freeze', 'selected("@trigger")', 'selected("trip_a__trigger")'],
		['hide', '@days <= 0', 'trip_a__days <= 0'],
	] as const)('resolves supported instance attribute %s without an opt-in list', (name, rawValue, resolvedValue) => {
		// Each supported surface resolves its own raw value and retains the owning element in its record.
		const element = document.createElement('gear-choice');
		element.id = 'authored-choice';
		element.setAttribute(name, rawValue);
		expect(substituteInstanceDynamicAttributes(element, ['trip-a', 'season'], diagnostics)).toEqual([
			{ element, attributeName: name, rawValue, resolvedValue },
		]);
		expect(element.getAttribute(name)).toBe(resolvedValue);
		expect(errors).toEqual([]);
	});

	test.each([false, true])('returns undefined without supported dynamic values, plain fields = %j', plain => {
		// Dynamic-looking ordinary attributes do not require processing; plain configuration keeps its presence.
		const element = document.createElement('gear-choice');
		element.id = 'gear-choice_1';
		element.setAttribute('class', '@theme');
		if (plain) {
			element.setAttribute('selected', 'gold += -2');
			element.setAttribute('selectable', '');
			element.setAttribute('lock', 'false');
		}
		const original = element.outerHTML;
		expect(substituteInstanceDynamicAttributes(element, [], diagnostics)).toBeUndefined();
		expect(element.outerHTML).toBe(original);
		expect(errors).toEqual([]);
	});

	test('leaves ordinary attributes, state names and descendant content untouched', () => {
		// Only the defined configuration names participate, even when the instance carries an ordinary opt-in list.
		const element = document.createElement('gear-choice');
		element.id = 'authored-choice';
		element.setAttribute('selected', '@gold += 1');
		const excluded = ['class', 'title', 'href', 'hidden', 'locked', 'force-selected', 'frozen', 'scope'];
		for (const name of excluded) element.setAttribute(name, '@untouched');
		element.setAttribute('wic-dynamic', 'title;class');
		element.innerHTML = '<span selected="@child += 1">@body</span>';
		const originalContent = element.innerHTML;
		expect(substituteInstanceDynamicAttributes(element, ['trip-a'], diagnostics)).toEqual([
			{ element, attributeName: 'selected', rawValue: '@gold += 1', resolvedValue: 'trip_a__gold += 1' },
		]);
		for (const name of excluded) expect(element.getAttribute(name)).toBe('@untouched');
		expect(element.getAttribute('wic-dynamic')).toBe('title;class');
		expect(element.innerHTML).toBe(originalContent);
	});

	test('resolves the ID before reporting configuration errors regardless of authored attribute order', () => {
		// Place configuration first in the DOM; its error must still identify the already-resolved instance.
		const element = document.createElement('gear-choice');
		element.setAttribute('selectable', '@@gold > 0');
		element.id = '@choice';
		const reportedIds: string[] = [];
		diagnostics.error = diagnostic => {
			reportedIds.push(diagnostic.source.id);
			errors.push(diagnostic);
		};
		const records = substituteInstanceDynamicAttributes(element, ['trip-a'], diagnostics);
		expect(element.id).toBe('trip_a__choice');
		expect(element.getAttribute('selectable')).toBe('__gold > 0');
		expect(records).toEqual([
			{ element, attributeName: 'id', rawValue: '@choice', resolvedValue: 'trip_a__choice' },
			{ element, attributeName: 'selectable', rawValue: '@@gold > 0', resolvedValue: '__gold > 0' },
		]);
		expect(errors).toEqual([{
			source: element,
			attributeName: 'selectable',
			attributeValue: '@@gold > 0',
			reason: expect.stringContaining('ancestor scopes'),
			offendingPart: '@@',
			details: { requestedDepth: 2, availableDepth: 1 },
		}]);
		expect(errors[0]?.source).toBe(element);
		expect(reportedIds).toEqual(['trip_a__choice']);
	});

	test('retains the same source element through ID and configuration fallbacks', () => {
		// Observe the source ID at reporting time while both logs retain the same live element reference.
		const element = document.createElement('gear-choice');
		element.id = '@choice';
		element.setAttribute('selected', '@gold += 1');
		const reportedIds: string[] = [];
		diagnostics.error = diagnostic => {
			reportedIds.push(diagnostic.source.id);
			errors.push(diagnostic);
		};
		expect(substituteInstanceDynamicAttributes(element, [], diagnostics)).toEqual([
			{ element, attributeName: 'id', rawValue: '@choice', resolvedValue: '__choice' },
			{ element, attributeName: 'selected', rawValue: '@gold += 1', resolvedValue: '__gold += 1' },
		]);
		expect(element.id).toBe('__choice');
		expect(element.getAttribute('selected')).toBe('__gold += 1');
		expect(errors).toEqual([
			{
				source: element,
				attributeName: 'id',
				attributeValue: '@choice',
				reason: expect.stringContaining('ancestor scopes'),
				offendingPart: '@',
				details: { requestedDepth: 1, availableDepth: 0 },
			},
			{
				source: element,
				attributeName: 'selected',
				attributeValue: '@gold += 1',
				reason: expect.stringContaining('ancestor scopes'),
				offendingPart: '@',
				details: { requestedDepth: 1, availableDepth: 0 },
			},
		]);
		for (const error of errors) expect(error.source).toBe(element);
		expect(reportedIds).toEqual(['@choice', '__choice']);
	});

	test('retains instance raw and resolved values after the configuration attribute is removed', () => {
		// Later configuration cleanup must not replace the strings retained by this substitution pass.
		const element = document.createElement('gear-choice');
		element.id = 'authored-choice';
		element.setAttribute('selected', '@gold += 1');
		const records = substituteInstanceDynamicAttributes(element, ['trip-a'], diagnostics);
		element.removeAttribute('selected');
		expect(records).toEqual([
			{ element, attributeName: 'selected', rawValue: '@gold += 1', resolvedValue: 'trip_a__gold += 1' },
		]);
	});
});

describe('substituteProvidedDynamicAttributes', () => {
	let window: Window;
	let document: Document;
	let errors: ConfigurationDiagnostic[];
	let diagnostics: Diagnostics;

	beforeEach(() => {
		// Isolate provided elements without connecting their runtime or the startup pipeline.
		window = new Window();
		// Bridge Happy DOM's declarations to browser DOM types at the fixture boundary.
		document = window.document as unknown as Document;
		errors = [];
		diagnostics = {
			error: diagnostic => { errors.push(diagnostic); },
			warn: () => {},
			stateChange: () => {},
		};
	});

	afterEach(async () => {
		// Release each isolated window even when an assertion fails.
		await window.happyDOM.close();
	});

	test.each([
		'wic-clipboard', 'wic-counter', 'wic-cloner', 'wic-cloner-remover', 'wic-summary', 'wic-reset',
	])('resolves the ID of %s without an opt-in list', tag => {
		// Every supported provided element retains its original ID alongside its resolved identity.
		const element = document.createElement(tag);
		element.id = '@control';
		const records = substituteProvidedDynamicAttributes(element, ['trip-a'], diagnostics);
		expect(records).toEqual([
			{ element, attributeName: 'id', rawValue: '@control', resolvedValue: 'trip_a__control' },
		]);
		expect(records?.[0]?.element).toBe(element);
		expect(element.id).toBe('trip_a__control');
		expect(element.hasAttribute('wic-dynamic')).toBe(false);
		expect(errors).toEqual([]);
	});

	test.each([
		['wic-counter', 'expression', ' @gold + @@silver ', ' trip_a__gold + season__silver '],
		['wic-counter', 'colors', '@accent: @@gold > 0', 'trip_a__accent: season__gold > 0'],
		['wic-cloner', 'location', '#@notes, #@@heading', '#trip_a__notes, #season__heading'],
		['wic-cloner', 'template', '@my-card', 'trip_a__my-card'],
		['wic-cloner-remover', 'for', '@@cards', 'season__cards'],
		['wic-summary', 'selector', '#@choice, #@@choice', '#trip_a__choice, #season__choice'],
		['wic-clipboard', 'expression-total', ' @gold + @@silver ', ' trip_a__gold + season__silver '],
		['wic-clipboard', 'selected-choice', '@gold += -2', 'trip_a__gold += -2'],
		['wic-clipboard', 'exclusive-choice', '@tools; @@gear', 'trip_a__tools; season__gear'],
		['wic-clipboard', 'colors-theme', '@accent: @@gold > 0', 'trip_a__accent: season__gold > 0'],
	] as const)('resolves %s %s while retaining its name and strings', (tag, name, rawValue, resolvedValue) => {
		// Each fixed field or clipboard prefix resolves values against the supplied nearest and outer scopes.
		const element = document.createElement(tag);
		element.id = 'authored-control';
		element.setAttribute(name, rawValue);
		const records = substituteProvidedDynamicAttributes(element, ['trip-a', 'season'], diagnostics);
		expect(records).toEqual([{ element, attributeName: name, rawValue, resolvedValue }]);
		expect(records?.[0]?.element).toBe(element);
		expect(element.getAttribute(name)).toBe(resolvedValue);
		expect(element.id).toBe('authored-control');
		expect(errors).toEqual([]);
	});

	test.each([
		['wic-clipboard', ['expression-total', 'selected-choice', 'exclusive-choice', 'colors-theme']],
		['wic-counter', ['expression', 'colors']],
		['wic-cloner', ['location', 'template']],
		['wic-cloner-remover', ['for']],
		['wic-summary', ['selector']],
		['wic-reset', []],
	] as const)('skips absent, empty and plain eligible values on %s', (tag, names) => {
		// No eligible dynamic value means no records, even when supported fields are present.
		const element = document.createElement(tag);
		expect(substituteProvidedDynamicAttributes(element, [], diagnostics)).toBeUndefined();
		for (const value of ['', 'plain-value']) {
			element.id = value;
			for (const name of names) element.setAttribute(name, value);
			const original = element.outerHTML;
			expect(substituteProvidedDynamicAttributes(element, [], diagnostics)).toBeUndefined();
			expect(element.outerHTML).toBe(original);
		}
		expect(errors).toEqual([]);
	});

	test.each([
		['wic-cloner', ['mode', 'order', 'limit']],
		['wic-cloner-remover', ['order']],
		['wic-clipboard', ['expression', 'selected', 'exclusive', 'colors', 'value', 'data-expression-total']],
	] as const)('leaves excluded configuration values on %s unchanged without scopes', (tag, names) => {
		// Dynamic-looking excluded values must neither resolve nor report missing scopes.
		const element = document.createElement(tag);
		for (const name of names) element.setAttribute(name, '@untouched');
		const original = element.outerHTML;
		expect(substituteProvidedDynamicAttributes(element, [], diagnostics)).toBeUndefined();
		expect(element.outerHTML).toBe(original);
		expect(errors).toEqual([]);
	});

	test('excludes the entire debug element, including its ID', () => {
		// Even names supported elsewhere remain outside dynamic substitution on wic-debug.
		const element = document.createElement('wic-debug');
		const names = ['id', 'keep-configurations', 'state-change', 'expression', 'expression-total'];
		for (const name of names) element.setAttribute(name, '@untouched');
		element.setAttribute('wic-dynamic', 'id;expression');
		const original = element.outerHTML;
		expect(substituteProvidedDynamicAttributes(element, [], diagnostics)).toBeUndefined();
		expect(element.outerHTML).toBe(original);
		expect(errors).toEqual([]);
	});

	test.each([
		['http://www.w3.org/1999/xhtml', 'wic-unknown'],
		['http://www.w3.org/1999/xhtml', 'div'],
		['http://www.w3.org/2000/svg', 'wic-counter'],
		['http://www.w3.org/1998/Math/MathML', 'wic-clipboard'],
	] as const)('leaves unrecognized element %s %s unchanged', (namespace, tag) => {
		// Matching configuration names cannot opt an unknown tag or a non-HTML element into this helper.
		const element = document.createElementNS(namespace, tag);
		for (const name of ['id', 'expression', 'expression-total']) element.setAttribute(name, '@untouched');
		element.setAttribute('wic-dynamic', 'id;expression');
		const original = element.outerHTML;
		expect(substituteProvidedDynamicAttributes(element, [], diagnostics)).toBeUndefined();
		expect(element.outerHTML).toBe(original);
		expect(errors).toEqual([]);
	});

	test('leaves ordinary attributes, text and descendants untouched despite an opt-in list', () => {
		// Provided-element handling visits only its supported attributes, regardless of ordinary opt-ins.
		const element = document.createElement('wic-counter');
		element.setAttribute('expression', '@gold');
		for (const name of ['title', 'class', 'href', 'data-label']) element.setAttribute(name, '@untouched');
		element.setAttribute('wic-dynamic', 'title;class;href;data-label');
		element.innerHTML = '<wic-counter id="@child" expression="@silver">@body</wic-counter>';
		const originalContent = element.innerHTML;
		expect(substituteProvidedDynamicAttributes(element, ['trip-a'], diagnostics)).toEqual([
			{ element, attributeName: 'expression', rawValue: '@gold', resolvedValue: 'trip_a__gold' },
		]);
		for (const name of ['title', 'class', 'href', 'data-label']) {
			expect(element.getAttribute(name)).toBe('@untouched');
		}
		expect(element.getAttribute('wic-dynamic')).toBe('title;class;href;data-label');
		expect(element.innerHTML).toBe(originalContent);
		expect(errors).toEqual([]);
	});

	test.each([
		['wic-counter', 'expression'],
		['wic-clipboard', 'expression-total'],
	] as const)('resolves %s ID before reporting errors in earlier-authored %s', (tag, name) => {
		// Authored attribute order cannot make configuration diagnostics observe the unresolved ID.
		const element = document.createElement(tag);
		element.setAttribute(name, '@gold + @@silver');
		element.id = '@control';
		const reportedIds: string[] = [];
		diagnostics.error = diagnostic => {
			reportedIds.push(diagnostic.source.id);
			errors.push(diagnostic);
		};
		expect(substituteProvidedDynamicAttributes(element, ['trip-a'], diagnostics)).toEqual([
			{ element, attributeName: 'id', rawValue: '@control', resolvedValue: 'trip_a__control' },
			{ element, attributeName: name, rawValue: '@gold + @@silver', resolvedValue: 'trip_a__gold + __silver' },
		]);
		expect(element.id).toBe('trip_a__control');
		expect(element.getAttribute(name)).toBe('trip_a__gold + __silver');
		expect(errors).toEqual([{
			source: element,
			attributeName: name,
			attributeValue: '@gold + @@silver',
			reason: expect.stringContaining('ancestor scopes'),
			offendingPart: '@@',
			details: { requestedDepth: 2, availableDepth: 1 },
		}]);
		expect(errors[0]?.source).toBe(element);
		expect(reportedIds).toEqual(['trip_a__control']);
	});

	test('retains the live source through ID and configuration fallbacks without scopes', () => {
		// ID diagnostics see the original ID; later diagnostics use the same element after its ID resolves.
		const element = document.createElement('wic-counter');
		element.id = '@counter';
		element.setAttribute('expression', '@gold');
		const reportedIds: string[] = [];
		diagnostics.error = diagnostic => {
			reportedIds.push(diagnostic.source.id);
			errors.push(diagnostic);
		};
		expect(substituteProvidedDynamicAttributes(element, [], diagnostics)).toEqual([
			{ element, attributeName: 'id', rawValue: '@counter', resolvedValue: '__counter' },
			{ element, attributeName: 'expression', rawValue: '@gold', resolvedValue: '__gold' },
		]);
		expect(element.id).toBe('__counter');
		expect(element.getAttribute('expression')).toBe('__gold');
		expect(errors).toEqual([
			{
				source: element,
				attributeName: 'id',
				attributeValue: '@counter',
				reason: expect.stringContaining('ancestor scopes'),
				offendingPart: '@',
				details: { requestedDepth: 1, availableDepth: 0 },
			},
			{
				source: element,
				attributeName: 'expression',
				attributeValue: '@gold',
				reason: expect.stringContaining('ancestor scopes'),
				offendingPart: '@',
				details: { requestedDepth: 1, availableDepth: 0 },
			},
		]);
		for (const error of errors) expect(error.source).toBe(element);
		expect(reportedIds).toEqual(['@counter', '__counter']);

		// Changing the source later does not replace the captured attribute-origin strings.
		element.id = 'edited-counter';
		expect(errors[0]?.source.id).toBe('edited-counter');
		expect(errors[0]?.attributeValue).toBe('@counter');
		expect(errors[1]?.attributeValue).toBe('@gold');
	});

	test('retains raw and resolved records after DOM edits and attribute removal', () => {
		// Saved strings remain available when later parsing rewrites or removes provided configuration.
		const element = document.createElement('wic-clipboard');
		element.setAttribute('selected-choice', '@gold += 1');
		const records = substituteProvidedDynamicAttributes(element, ['trip-a'], diagnostics);
		element.setAttribute('selected-choice', 'edited');
		expect(records).toEqual([
			{ element, attributeName: 'selected-choice', rawValue: '@gold += 1', resolvedValue: 'trip_a__gold += 1' },
		]);
		element.removeAttribute('selected-choice');
		expect(records).toEqual([
			{ element, attributeName: 'selected-choice', rawValue: '@gold += 1', resolvedValue: 'trip_a__gold += 1' },
		]);
		expect(records?.[0]?.element).toBe(element);
		expect(errors).toEqual([]);
	});
});

describe('prepareScope', () => {
	let window: Window;
	let document: Document;
	let allocateId: ReturnType<typeof createIdAllocator>;
	let warnings: ConfigurationDiagnostic[];
	let errors: ConfigurationDiagnostic[];
	let diagnostics: Diagnostics;

	beforeEach(() => {
		// Isolate scope elements, shared allocation state and diagnostic output for each test.
		window = new Window();
		// Bridge Happy DOM's declarations to the browser DOM types at the fixture boundary.
		document = window.document as unknown as Document;
		allocateId = createIdAllocator(document);
		warnings = [];
		errors = [];
		diagnostics = {
			error: diagnostic => { errors.push(diagnostic); },
			warn: diagnostic => { warnings.push(diagnostic); },
			stateChange: () => {},
		};
	});

	afterEach(async () => {
		// Release each isolated window even when an assertion fails.
		await window.happyDOM.close();
	});

	test('leaves an element without scope unchanged and consumes no automatic ID', () => {
		// An unrelated element must not acquire an ID or advance the shared allocator.
		const element = document.createElement('section');
		element.setAttribute('class', 'ordinary');
		const original = element.outerHTML;
		expect(prepareScope(element, allocateId, diagnostics)).toBeUndefined();
		expect(element.outerHTML).toBe(original);
		expect(allocateId(document.createElement('p'))).toBe('p_1');
		expect(warnings).toEqual([]);
		expect(errors).toEqual([]);
	});

	test('recognizes a bare scope and assigns a missing ID without a warning', () => {
		// Presence with an empty value establishes a scope and leaves the authored setting available.
		const element = document.createElement('section');
		element.setAttribute('scope', '');
		expect(prepareScope(element, allocateId, diagnostics)).toBe('section_1');
		expect(element.id).toBe('section_1');
		expect(element.getAttribute('scope')).toBe('');
		expect(warnings).toEqual([]);
		expect(errors).toEqual([]);
	});

	test('uses the same ID sequence as other consumers and scope element types', () => {
		// A preceding instance allocation and two scope elements all share the supplied service.
		expect(allocateId(document.createElement('my-choice'))).toBe('my-choice_1');
		const section = document.createElement('section');
		const aside = document.createElement('aside');
		section.setAttribute('scope', '');
		aside.setAttribute('scope', '');
		expect(prepareScope(section, allocateId, diagnostics)).toBe('section_2');
		expect(prepareScope(aside, allocateId, diagnostics)).toBe('aside_3');
	});

	test('preserves an assigned scope ID on repeated preparation without consuming another number', () => {
		// Rechecking the same element retains its identity for later callers.
		const element = document.createElement('section');
		element.setAttribute('scope', '');
		expect(prepareScope(element, allocateId, diagnostics)).toBe('section_1');
		expect(prepareScope(element, allocateId, diagnostics)).toBe('section_1');
		expect(allocateId(document.createElement('p'))).toBe('p_2');
	});

	test.each(['authored-id', '', '@child'])('preserves authored ID %j without advancing allocation', id => {
		// Scope handling preserves even empty or dynamic authored IDs for later processing.
		const element = document.createElement('section');
		element.id = id;
		element.setAttribute('scope', '');
		expect(prepareScope(element, allocateId, diagnostics)).toBe(id);
		expect(element.getAttribute('id')).toBe(id);
		expect(allocateId(document.createElement('p'))).toBe('p_1');
	});

	test.each(['ignored-name', 'false', ' \t '])('warns about ignored scope value %j after assigning an ID', value => {
		// Non-empty values do not disable or name the scope; warnings retain their exact authored text.
		const element = document.createElement('section');
		element.setAttribute('scope', value);
		expect(prepareScope(element, allocateId, diagnostics)).toBe('section_1');
		expect(element.id).toBe('section_1');
		expect(element.getAttribute('scope')).toBe(value);
		expect(warnings).toEqual([{
			source: element,
			attributeName: 'scope',
			attributeValue: value,
			reason: expect.stringContaining('ignores its value'),
		}]);
		expect(warnings[0]?.source).toBe(element);
		expect(errors).toEqual([]);
	});

	test('reports the source element without replacing its authored empty ID', () => {
		// Reporting retains the scope element itself and leaves the authored empty ID untouched.
		const element = document.createElement('article');
		element.id = '';
		element.setAttribute('scope', 'ignored-name');
		expect(prepareScope(element, allocateId, diagnostics)).toBe('');
		expect(element.getAttribute('id')).toBe('');
		expect(warnings).toEqual([{
			source: element,
			attributeName: 'scope',
			attributeValue: 'ignored-name',
			reason: expect.stringContaining('ignores its value'),
		}]);
		expect(warnings[0]?.source).toBe(element);
	});
});
