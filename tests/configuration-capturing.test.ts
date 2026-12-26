import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import {
	captureInstanceConfiguration, processOrdinaryAttributes, processProvidedConfiguration,
} from '../src/configuration-capturing.ts';
import type { CapturedAttribute, CapturedAttributes, ConfigurationKind } from '../src/configuration-data.ts';
import { EMPTY_SCOPE, extendScope, type ScopeCache } from '../src/configuration-scopes.ts';
import { diagnostics } from '../src/diagnostics.ts';
import { discoverTemplates } from '../src/template-discovery.ts';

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

function processProvided(element: Element, scope = EMPTY_SCOPE, templates = discoverTemplates(document)) {
	return processProvidedConfiguration(element, scope, templates);
}

describe('captureInstanceConfiguration', () => {
	test('captures supported values as authored except the bound ID', () => {
		const instance = elementFrom(
			'<gear-choice selectable="" contributions=" @gold += 1 " title="@title" wic-dynamic="title" id="@choice">'
			+ '<span title="@child">@body</span></gear-choice>',
		);
		const attributes: CapturedAttributes = new Map();
		const scope = extendScope(children, EMPTY_SCOPE, 'trip-a');
		const content = instance.innerHTML;

		captureInstanceConfiguration(instance, scope, attributes);

		expect([...attributes]).toEqual([
			['id', capture(undefined, '@choice', 'trip-achoice')],
			['selectable', capture('expression', '')],
			['contributions', capture('contributions', ' @gold += 1 ')],
		]);
		expect(instance.id).toBe('trip-achoice');
		expect(instance.getAttribute('contributions')).toBe(' @gold += 1 ');
		expect(instance.getAttribute('title')).toBe('@title');
		expect(instance.innerHTML).toBe(content);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('preserves a matching inherited record and replaces one with a different authored value', () => {
		const instance = elementFrom('<gear-choice lock="ready" selectable=""></gear-choice>');
		const inheritedLock: CapturedAttribute = {
			kind: 'expression', originalValue: 'ready', resolvedValue: 'ready',
		};
		const inheritedSelectable: CapturedAttribute = {
			kind: 'expression', originalValue: 'allowed', resolvedValue: 'allowed',
		};
		const attributes: CapturedAttributes = new Map([
			['lock', inheritedLock], ['selectable', inheritedSelectable],
		]);

		captureInstanceConfiguration(instance, EMPTY_SCOPE, attributes);
		instance.setAttribute('lock', 'edited');
		instance.removeAttribute('selectable');

		expect(attributes.get('lock')).toBe(inheritedLock);
		expect(attributes.get('selectable')).toEqual(capture('expression', ''));
		expect(attributes.get('selectable')).not.toBe(inheritedSelectable);
		expect(attributes.has('id')).toBe(false);
	});
});

describe('processProvidedConfiguration', () => {
	test('normalizes the roll counter during capture and retains the authored tally list for later use', () => {
		const scope = extendScope(children, EMPTY_SCOPE, '123');
		const roll = elementFrom('<wic-roll id="gold@" counter="gold@" min="1" max="6" tallies="@"></wic-roll>');
		const { attributes } = processProvided(roll, scope);
		expect(roll.id).toBe('gold123');
		expect(attributes.get('counter')?.resolvedValue).toBe('gold_123');
		expect(attributes.get('tallies')?.resolvedValue).toBe('@');
	});


	test('reports a missing required attribute and returns an empty attribute map', () => {
		const counter = elementFrom('<wic-show title="@title"></wic-show>');
		expect(processProvided(counter).attributes.size).toBe(0);
		expect(counter.hasAttribute('id')).toBe(false);
		expect(errorSpy).toHaveBeenCalledTimes(1);
		expect(errorSpy).toHaveBeenCalledWith({
			source: counter, attributeName: 'expression', attributeValue: null,
			reason: 'The wic-show element requires the expression attribute.',
		});
		expect(errorSpy.mock.calls[0]?.[0].source).toBe(counter);
	});

	test('captures a bare required attribute as a present empty value', () => {
		const counter = elementFrom('<wic-show expression></wic-show>');
		expect(processProvided(counter).attributes.get('expression')).toEqual(capture('expression', ''));
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('saves arbitrary clipboard strings and keeps its stored text after DOM changes', () => {
		const clipboard = elementFrom(
			'<wic-clipboard expression-total=" @gold + @@silver " id="@rules" contributions-gear="" expression-="0"'
			+ ' expression="@ordinary" title="@title" scope index $ $$></wic-clipboard>',
		);
		const scope = extendScope(children, EMPTY_SCOPE, 'trip-a');
		const configuration = processProvided(clipboard, scope);

		expect(clipboard.id).toBe('trip-arules');
		expect(clipboard.getAttribute('expression-total')).toBe(' @gold + @@silver ');
		expect(clipboard.getAttribute('expression')).toBe('@ordinary');
		clipboard.removeAttribute('expression-total');
		clipboard.remove();

		expect(configuration.element).toBe(clipboard);
		expect([...configuration.attributes]).toEqual([
			['id', capture(undefined, '@rules', 'trip-arules')],
			['expression-total', capture(undefined, ' @gold + @@silver ')],
			['contributions-gear', capture(undefined, '')],
			['expression-', capture(undefined, '0')],
			['expression', capture(undefined, '@ordinary')],
			['title', capture(undefined, '@title')],
		]);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('resolves dynamic control settings after the ID and saves fixed settings literally', () => {
		const cloner = elementFrom(
			'<wic-cloner location="#@@here" template="@Gear" mode="@fixed" id="@cloner"></wic-cloner>'
			+ '<template id="trip-aGear"></template>',
		);
		const templates = discoverTemplates(document, false);
		const scope = extendScope(children, EMPTY_SCOPE, 'trip-a');
		const idsAtDiagnostic: string[] = [];
		errorSpy.mockImplementation(diagnostic => { idsAtDiagnostic.push(diagnostic.source.id); });

		const configuration = processProvided(cloner, scope, templates);
		const { attributes } = configuration;

		expect(idsAtDiagnostic).toEqual(['trip-acloner', 'trip-acloner']);
		expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
			source: cloner, attributeName: 'location', attributeValue: '#@@here',
		}));
		expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
			source: cloner, attributeName: 'mode', attributeValue: '@fixed', offendingPart: '@fixed',
		}));
		expect([...attributes]).toEqual([
			['id', capture(undefined, '@cloner', 'trip-acloner')],
			['location', capture(undefined, '#@@here', '#__here')],
			['template', capture(undefined, '@Gear', 'trip-aGear')],
			['mode', { ...capture(undefined, '@fixed'), rejected: true }],
		]);
		expect(configuration.kind === 'cloner' && configuration.template).toBe(templates.get('trip-agear')!);
		expect(document.querySelector('template')).toBeNull();
		expect(cloner.getAttribute('location')).toBe('#__here');
		expect(cloner.getAttribute('mode')).toBe('@fixed');
	});

	test('reports a missing summary selector during capture and leaves a bare selector for the document query', () => {
		const summary = elementFrom('<wic-summary></wic-summary>');
		expect(processProvided(summary).attributes.has('selector')).toBe(false);
		expect(errorSpy).toHaveBeenCalledWith({
			source: summary, attributeName: 'selector', attributeValue: null,
			reason: 'The wic-summary element requires the selector attribute.',
		});

		summary.setAttribute('selector', '');
		expect(processProvided(summary).attributes.get('selector')).toEqual(capture(undefined, ''));
		expect(errorSpy).toHaveBeenCalledTimes(1);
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

		expect(link.getAttribute('href')).toBe('#kept-@scopenotes');
		expect(link.id).toBe('kept-@scopelink');
		expect(link.getAttribute('title')).toBe('@untouched');
		expect(link.getAttribute('data-empty')).toBe('');
		expect(link.hasAttribute('missing')).toBe(false);
		expect(link.getAttribute('wic-dynamic')).toBe(directive);
		expect(link.innerHTML).toBe(content);
		expect(errorSpy).not.toHaveBeenCalled();
	});
});
