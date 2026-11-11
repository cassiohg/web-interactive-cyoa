import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import {
	processInstanceConfiguration, processOrdinaryAttributes, processProvidedConfiguration,
} from '../src/configuration-capturing.ts';
import type { CapturedAttribute, CapturedAttributes, ConfigurationKind } from '../src/configuration-data.ts';
import { EMPTY_SCOPE, extendScope, type ScopeCache } from '../src/configuration-scopes.ts';
import { diagnostics } from '../src/diagnostics.ts';

let window: Window;
let document: Document;
let children: ScopeCache;
let errorSpy: Mock<typeof diagnostics.error>;

beforeEach(() => {
	window = new Window();
	document = window.document as unknown as Document;
	children = new WeakMap();
	errorSpy = spyOn(diagnostics, 'error').mockImplementation(() => {});
});

afterEach(async () => {
	errorSpy.mockRestore();
	await window.happyDOM.close();
});

function elementFrom(markup: string): Element {
	document.body.innerHTML = markup;
	return document.body.firstElementChild!;
}

function capture(kind: ConfigurationKind | undefined, originalValue: string, resolvedValue = originalValue) {
	return { kind, originalValue, resolvedValue };
}

function processProvided(element: Element, scope = EMPTY_SCOPE): CapturedAttributes {
	const owners = new Map<Element, CapturedAttributes>();
	processProvidedConfiguration(element, scope, owners);
	return owners.get(element)!;
}

describe('processInstanceConfiguration', () => {
	test('captures supported values as authored except the bound ID', () => {
		const instance = elementFrom(
			'<gear-choice selectable="" selected=" @gold += 1 " title="@title" wic-dynamic="title" id="@choice">'
			+ '<span title="@child">@body</span></gear-choice>',
		);
		const attributes: CapturedAttributes = new Map();
		const scope = extendScope(children, EMPTY_SCOPE, 'trip-a');
		const content = instance.innerHTML;

		processInstanceConfiguration(instance, scope, attributes);

		expect([...attributes]).toEqual([
			['id', capture(undefined, '@choice', 'trip_a__choice')],
			['selectable', capture('expression', '')],
			['selected', capture('contributions', ' @gold += 1 ')],
		]);
		expect(instance.id).toBe('trip_a__choice');
		expect(instance.getAttribute('selected')).toBe(' @gold += 1 ');
		expect(instance.getAttribute('title')).toBe('@title');
		expect(instance.innerHTML).toBe(content);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('preserves a matching inherited record and replaces one with a different authored value', () => {
		const instance = elementFrom('<gear-choice lock="ready" selectable=""></gear-choice>');
		const inheritedLock: CapturedAttribute = {
			kind: 'expression', originalValue: 'ready', resolvedValue: 'ready',
			definition: { kind: 'expression', text: 'ready', parts: { segments: ['ready'] } },
		};
		const inheritedSelectable: CapturedAttribute = {
			kind: 'expression', originalValue: 'allowed', resolvedValue: 'allowed',
			definition: { kind: 'expression', text: 'allowed', parts: { segments: ['allowed'] } },
		};
		const attributes: CapturedAttributes = new Map([
			['lock', inheritedLock], ['selectable', inheritedSelectable],
		]);

		processInstanceConfiguration(instance, EMPTY_SCOPE, attributes);
		instance.setAttribute('lock', 'edited');
		instance.removeAttribute('selectable');

		expect(attributes.get('lock')).toBe(inheritedLock);
		expect(attributes.get('selectable')).toEqual(capture('expression', ''));
		expect(attributes.get('selectable')).not.toBe(inheritedSelectable);
		expect(attributes.has('id')).toBe(false);
	});
});

describe('processProvidedConfiguration', () => {
	test('registers an owner with no supported attributes', () => {
		const counter = elementFrom('<wic-counter title="@title"></wic-counter>');
		expect(processProvided(counter).size).toBe(0);
		expect(counter.hasAttribute('id')).toBe(false);
	});

	test('saves the clipboard’s full authored names and keeps its stored text after DOM changes', () => {
		const clipboard = elementFrom(
			'<wic-clipboard expression-total=" @gold + @@silver " id="@rules" selected-gear="" expression-="0"'
			+ ' expression="@ordinary" title="@title"></wic-clipboard>',
		);
		const scope = extendScope(children, EMPTY_SCOPE, 'trip-a');
		const owners = new Map<Element, CapturedAttributes>();
		processProvidedConfiguration(clipboard, scope, owners);

		expect(clipboard.id).toBe('trip_a__rules');
		expect(clipboard.getAttribute('expression-total')).toBe(' @gold + @@silver ');
		expect(clipboard.getAttribute('expression')).toBe('@ordinary');
		clipboard.removeAttribute('expression-total');
		clipboard.remove();

		expect(owners.size).toBe(1);
		expect([...owners.get(clipboard)!]).toEqual([
			['id', capture(undefined, '@rules', 'trip_a__rules')],
			['expression-total', capture('expression', ' @gold + @@silver ')],
			['selected-gear', capture('contributions', '')],
			['expression-', capture('expression', '0')],
		]);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('resolves dynamic control settings after the ID and saves fixed settings literally', () => {
		const cloner = elementFrom('<wic-cloner location="#@@here" mode="@fixed" id="@cloner"></wic-cloner>');
		const scope = extendScope(children, EMPTY_SCOPE, 'trip-a');
		const idsAtDiagnostic: string[] = [];
		errorSpy.mockImplementation(diagnostic => { idsAtDiagnostic.push(diagnostic.source.id); });

		const attributes = processProvided(cloner, scope);

		expect(idsAtDiagnostic).toEqual(['trip_a__cloner']);
		expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
			source: cloner, attributeName: 'location', attributeValue: '#@@here',
		}));
		expect([...attributes]).toEqual([
			['id', capture(undefined, '@cloner', 'trip_a__cloner')],
			['location', capture(undefined, '#@@here', '#__here')],
			['mode', capture(undefined, '@fixed')],
		]);
		expect(cloner.getAttribute('location')).toBe('#__here');
		expect(cloner.getAttribute('mode')).toBe('@fixed');
	});
});

describe('processOrdinaryAttributes', () => {
	test.each([null, '', ' ; \t ; '])('reports directive presence even without applicable names: %j', directive => {
		const link = elementFrom('<a id="@link" href="#@notes"></a>');
		if (directive !== null) link.setAttribute('wic-dynamic', directive);
		const original = link.outerHTML;

		expect(processOrdinaryAttributes(link, EMPTY_SCOPE)).toBe(directive !== null);
		expect(link.outerHTML).toBe(original);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('substitutes each opted-in attribute once, ignoring aliases, missing names and descendants', () => {
		const link = elementFrom('<a id="@link" href="#@notes" title="@untouched" data-empty="">'
			+ '<span title="@child">@body</span></a>');
		const directive = ' ; href; HREF ; missing ; id; data-empty; ';
		link.setAttribute('wic-dynamic', directive);
		const content = link.innerHTML;
		const scope = extendScope(children, EMPTY_SCOPE, 'kept-@scope');

		expect(processOrdinaryAttributes(link, scope)).toBe(true);

		expect(link.getAttribute('href')).toBe('#kept_@scope__notes');
		expect(link.id).toBe('kept_@scope__link');
		expect(link.getAttribute('title')).toBe('@untouched');
		expect(link.getAttribute('data-empty')).toBe('');
		expect(link.hasAttribute('missing')).toBe(false);
		expect(link.getAttribute('wic-dynamic')).toBe(directive);
		expect(link.innerHTML).toBe(content);
		expect(errorSpy).not.toHaveBeenCalled();
	});
});
