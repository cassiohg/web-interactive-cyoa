import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import { diagnostics, type ConfigurationDiagnostic } from '../src/diagnostics.ts';
import { createIdAllocator } from '../src/id-allocator.ts';
import { createPreparation } from '../src/template-expansion.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import { createTemplateNestingGuard } from '../src/template-nesting.ts';

describe('configuration capture during preparation', () => {
	let window: Window;
	let document: Document;
	let errors: ConfigurationDiagnostic[];
	let errorSpy: Mock<typeof diagnostics.error>;
	let warnSpy: Mock<typeof diagnostics.warn>;

	beforeEach(() => {
		// Each fixture runs discovery, expansion, capture, and resolution against its own actual DOM elements.
		window = new Window();
		document = window.document as unknown as Document;
		errors = [];
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(diagnostic => { errors.push(diagnostic); });
		warnSpy = spyOn(diagnostics, 'warn').mockImplementation(() => {});
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		warnSpy.mockRestore();
		// Release the fixture's DOM even when an assertion fails.
		await window.happyDOM.close();
	});

	/** Prepares authored markup through the actual services; capture runs before each owner's children are visited. */
	function prepareMarkup(markup: string, keepConfigurations = false) {
		document.body.innerHTML = markup;
		const templates = discoverTemplates(document);
		const allocateId = createIdAllocator(document);
		const guard = createTemplateNestingGuard();
		return createPreparation(templates, allocateId, guard, keepConfigurations)(document);
	}

	test('stores every instance configuration by its actual element and attribute name after defaults', () => {
		const prepared = prepareMarkup(`
			<template id="my-choice" selectable="ready" lock="false" force-select="chosen"
				freeze="false" hide="hiddenChoice" selected="gold += 2" exclusive="gear" colors="rich: gold > 0">
				<p>Choice</p>
			</template>
			<my-choice id="rope" title="Rope" expression="ordinary"></my-choice>
		`);
		const choice = document.querySelector('my-choice')!;
		const attributes = prepared.instances.get(choice)!.attributes;
		const record = prepared.instances.get(choice)!;

		// The actual source keys one record containing its captured attributes and saved expansion metadata.
		expect(Array.from(prepared.instances.keys())).toEqual([choice]);
		expect(attributes).toBeInstanceOf(Map);
		const captured = new Map(Array.from(attributes, ([name, value]) => [
			name, [value.kind, value.originalValue, value.resolvedValue],
		]));
		expect(captured).toEqual(new Map<string, (string | undefined)[]>([
			['id', [undefined, 'rope', 'rope']],
			['selectable', ['expression', 'ready', 'ready']],
			['lock', ['expression', 'false', 'false']],
			['force-select', ['expression', 'chosen', 'chosen']],
			['freeze', ['expression', 'false', 'false']],
			['hide', ['expression', 'hiddenChoice', 'hiddenChoice']],
			['selected', ['contributions', 'gold += 2', 'gold += 2']],
			['exclusive', ['groups', 'gear', 'gear']],
			['colors', ['colors', 'rich: gold > 0', 'rich: gold > 0']],
		]));
		expect(record.attributes).toBe(attributes);
		expect(record.template.id).toBe('my-choice');
		expect(record.selectablePresent).toBe(true);
		expect(record.selectedPresent).toBe(true);
		expect(errors).toEqual([]);
	});

	test('captures inherited defaults and empty overrides while omitting absent configuration', () => {
		const prepared = prepareMarkup(`
			<template id="my-choice" selectable="ready" selected="gold += 2"></template>
			<template id="bare-choice"></template>
			<my-choice id="empty" selectable="" selected=""></my-choice>
			<my-choice id="inherited"></my-choice>
			<bare-choice id="missing"></bare-choice>
			<bare-choice id="malformed" selectable="(" selected="gold += ("></bare-choice>
		`);
		const empty = document.getElementById('empty')!;
		const inherited = document.getElementById('inherited')!;
		const missing = document.getElementById('missing')!;
		const malformed = document.getElementById('malformed')!;

		// Supported attributes enter the map only when present after defaults; empty overrides still count as present.
		expect(Array.from(prepared.instances.get(empty)!.attributes.keys())).toEqual(['id', 'selectable', 'selected']);
		for (const [name, kind] of [['selectable', 'expression'], ['selected', 'contributions']] as const) {
			expect(prepared.instances.get(empty)?.attributes.get(name)).toMatchObject({
				kind, originalValue: '', resolvedValue: '',
			});
		}
		expect(new Set(prepared.instances.get(inherited)!.attributes.keys())).toEqual(new Set(['id', 'selectable', 'selected']));
		expect(prepared.instances.get(inherited)?.attributes.get('selectable')).toMatchObject({
			kind: 'expression', originalValue: 'ready', resolvedValue: 'ready',
		});
		expect(prepared.instances.get(inherited)?.attributes.get('selected')).toMatchObject({
			kind: 'contributions', originalValue: 'gold += 2', resolvedValue: 'gold += 2',
		});
		expect(Array.from(prepared.instances.get(missing)!.attributes)).toEqual([
			['id', { kind: undefined, originalValue: 'missing', resolvedValue: 'missing' }],
		]);
		expect(prepared.instances.get(missing)?.attributes.has('selectable')).toBe(false);
		expect(prepared.instances.get(missing)?.attributes.has('selected')).toBe(false);
		expect(prepared.instances.get(malformed)?.attributes.get('selectable')).toMatchObject({
			originalValue: '(', resolvedValue: '', definition: null, resolved: null,
		});
		expect(prepared.instances.get(malformed)?.attributes.get('selected')).toMatchObject({
			originalValue: 'gold += (', resolvedValue: '', definition: { kind: 'contributions', items: [] },
		});
		expect(malformed.hasAttribute('selectable')).toBe(false);
		expect(malformed.hasAttribute('selected')).toBe(false);
		for (const [element, record] of prepared.instances) {
			expect(record.selectablePresent).toBe(element !== missing);
			expect(record.selectedPresent).toBe(element !== missing);
		}
		// Capture preserves rejected text and presence while source validation reports each unusable expression.
		expect(errors.map(error => [error.source.id, error.attributeName, error.attributeValue])).toEqual([
			['empty', 'selected', ''],
			['malformed', 'selectable', '('],
			['malformed', 'selected', 'gold += ('],
		]);
	});

	test('captures clipboard prefixes and counter attributes without unrelated HTML attributes', () => {
		const prepared = prepareMarkup(`
			<wic-clipboard id="rules" expression-cost="base + 2" selected-gear="gold += -2"
				exclusive-hands="right_hand" colors-look="bright: true" expression-empty="" expression-="0"
				expression="ordinary" selected="ordinary" expressionish="ordinary" title="Rules"></wic-clipboard>
			<wic-counter id="display" expression="gold" colors="rich: gold > 0" selected="ordinary"></wic-counter>
		`);
		const clipboard = Array.from(prepared.providedElements.keys()).find(owner => owner.localName === 'wic-clipboard')!;
		const counter = document.querySelector('wic-counter')!;

		// Each full clipboard name remains the lookup key; no suffix or unrelated attribute is substituted for it.
		expect(Array.from(prepared.providedElements.get(clipboard)!, ([name, value]) => [
			name, value.kind, value.resolvedValue,
		])).toEqual([
			['id', undefined, 'rules'],
			['expression-cost', 'expression', 'base + 2'],
			['selected-gear', 'contributions', 'gold += -2'],
			['exclusive-hands', 'groups', 'right_hand'],
			['colors-look', 'colors', 'bright: true'],
			['expression-empty', 'expression', ''],
			['expression-', 'expression', '0'],
		]);
		expect(Array.from(prepared.providedElements.get(counter)!, ([name, value]) => [
			name, value.kind, value.resolvedValue,
		])).toEqual([
			['id', undefined, 'display'],
			['expression', 'expression', 'gold'],
			['colors', 'colors', 'rich: gold > 0'],
		]);
		for (const attributes of prepared.providedElements.values()) {
			for (const value of attributes.values()) expect(value.originalValue).toBe(value.resolvedValue);
		}
	});

	test('retains provided owners with missing or empty identities and configuration', () => {
		const prepared = prepareMarkup(`
			<wic-counter></wic-counter>
			<wic-counter id="" expression="" colors=""></wic-counter>
			<wic-clipboard></wic-clipboard>
			<wic-cloner></wic-cloner>
			<wic-cloner-remover></wic-cloner-remover>
			<wic-summary></wic-summary>
			<wic-reset></wic-reset>
		`);
		const [missing, empty] = Array.from(document.querySelectorAll('wic-counter'));

		// Recognized owners survive even with empty maps; missing identities do not trigger automatic allocation.
		expect(Array.from(prepared.providedElements.keys(), element => element.localName)).toEqual([
			'wic-counter', 'wic-counter', 'wic-clipboard', 'wic-cloner', 'wic-cloner-remover', 'wic-summary', 'wic-reset',
		]);
		expect(document.querySelector('wic-clipboard')).toBeNull();
		for (const [element, attributes] of prepared.providedElements) {
			if (element === empty) continue;
			expect(Array.from(attributes)).toEqual([]);
			expect(element.hasAttribute('id')).toBe(false);
		}
		expect(prepared.providedElements.get(missing!)?.has('expression')).toBe(false);
		expect(prepared.providedElements.get(missing!)?.has('colors')).toBe(false);
		expect(Array.from(prepared.providedElements.get(empty!)!.keys())).toEqual(['id', 'expression', 'colors']);
		expect(Array.from(prepared.providedElements.get(empty!)!.values(), value => [
			value.originalValue, value.resolvedValue,
		])).toEqual([['', ''], ['', ''], ['', '']]);
		expect(errors).toHaveLength(2);
		for (const error of errors) expect(error.source).toBe(empty!);
		expect(errors.map(error => [error.attributeName, error.attributeValue])).toEqual([
			['expression', ''], ['colors', ''],
		]);
	});

	test.each([false, true])('captures substitution originals in the owner maps with keep-configurations=%j', keep => {
		const prepared = prepareMarkup(`
			<template id="my-choice" selected="@gold += 2; @weight += copy('@rules', 'expression-cost')" selectable="ready">
			</template>
			<section id="trip-a" scope>
				<my-choice id="@rope" exclusive="gear" colors="rich: @gold > 0"></my-choice>
				<wic-clipboard id="@rules" expression-cost="@base + 2" selected-gear="gold += 1"
					exclusive-hands="@hand" colors-look="bright: @gold > 0"></wic-clipboard>
				<wic-counter id="@display" expression="@gold" colors="rich: gold > 0"></wic-counter>
			</section>
		`, keep);
		const choice = document.querySelector('my-choice')!;
		const clipboard = Array.from(prepared.providedElements.keys()).find(owner => owner.localName === 'wic-clipboard')!;
		const counter = document.querySelector('wic-counter')!;
		const attributes = prepared.instances.get(choice)!.attributes;

		// The same map contains both complete dynamic originals and unchanged values; no sparse lookup is needed later.
		expect(attributes.get('id')).toEqual({ kind: undefined, originalValue: '@rope', resolvedValue: 'trip_a__rope' });
		expect(attributes.get('selectable')).toMatchObject({
			kind: 'expression', originalValue: 'ready', resolvedValue: 'ready',
		});
		expect(attributes.get('selected')).toMatchObject({
			kind: 'contributions',
			originalValue: "@gold += 2; @weight += copy('@rules', 'expression-cost')",
			resolvedValue: 'trip_a__gold += 2; trip_a__weight += (trip_a__base + 2)',
		});
		expect(attributes.get('colors')).toMatchObject({
			kind: 'colors', originalValue: 'rich: @gold > 0', resolvedValue: 'rich: trip_a__gold > 0',
		});
		expect(prepared.providedElements.get(clipboard)?.get('id')).toEqual({
			kind: undefined, originalValue: '@rules', resolvedValue: 'trip_a__rules',
		});
		expect(prepared.providedElements.get(clipboard)?.get('expression-cost')).toMatchObject({
			kind: 'expression', originalValue: '@base + 2', resolvedValue: '@base + 2',
		});
		expect(prepared.providedElements.get(counter)?.get('expression')).toMatchObject({
			kind: 'expression', originalValue: '@gold', resolvedValue: 'trip_a__gold',
		});
		expect(errors).toEqual([]);
	});

	test('finishes parent capture before visiting a descendant that changes the parent attributes', () => {
		warnSpy.mockImplementation(() => {
			// The descendant's scope warning happens during its visit, after its parent's capture point.
			document.querySelector('my-choice')!.setAttribute('selected', 'gold += 99');
		});
		const prepared = prepareMarkup(`
			<template id="my-choice" selected="gold += 1">
				<section scope="ignored"></section>
			</template>
			<my-choice id="rope"></my-choice>
		`);
		const choice = document.querySelector('my-choice')!;

		// A separate post-traversal capture pass would incorrectly save the later value instead of this prepared value.
		expect(choice.hasAttribute('selected')).toBe(false);
		expect(prepared.instances.get(choice)?.attributes.get('selected')).toMatchObject({
			kind: 'contributions', originalValue: 'gold += 1', resolvedValue: 'gold += 1',
		});
		expect(errors).toEqual([]);
	});

	test('keeps actual source keys, stored values, and expansion metadata after DOM changes and wrapper removal', () => {
		const prepared = prepareMarkup(`
			<template id="my-choice"></template>
			<my-choice id="rope" selectable="(" selected="gold += ("></my-choice>
			<wic-clipboard id="rules" selected-gear="gold += 2"><p>Rules</p></wic-clipboard>
		`);
		const choice = document.querySelector('my-choice')!;
		const clipboard = Array.from(prepared.providedElements.keys()).find(owner => owner.localName === 'wic-clipboard')!;
		const attributes = prepared.instances.get(choice)!.attributes;
		const record = prepared.instances.get(choice)!;
		const clipboardAttributes = prepared.providedElements.get(clipboard)!;

		// Presentation changes and wrapper promotion do not replace the maps or metadata owned by these actual keys.
		choice.id = 'changed';
		choice.removeAttribute('selectable');
		choice.setAttribute('selected', 'gold += 99');
		choice.remove();
		clipboard.removeAttribute('selected-gear');
		expect(document.querySelector('body > p')?.textContent).toBe('Rules');
		expect(prepared.instances.get(choice)!.attributes).toBe(attributes);
		expect(prepared.instances.get(choice)).toBe(record);
		expect(Array.from(prepared.instances.keys())).toEqual([choice]);
		expect(choice.isConnected).toBe(false);
		expect(attributes.get('id')).toEqual({ kind: undefined, originalValue: 'rope', resolvedValue: 'rope' });
		expect(attributes.get('selectable')).toMatchObject({
			kind: 'expression', originalValue: '(', resolvedValue: '', definition: null, resolved: null,
		});
		expect(attributes.get('selected')).toMatchObject({
			kind: 'contributions', originalValue: 'gold += (', resolvedValue: '', definition: { kind: 'contributions', items: [] },
		});
		expect(record.selectablePresent).toBe(true);
		expect(record.selectedPresent).toBe(true);
		expect(prepared.providedElements.get(clipboard)).toBe(clipboardAttributes);
		expect(clipboard.isConnected).toBe(false);
		expect(clipboardAttributes.get('id')).toEqual({ kind: undefined, originalValue: 'rules', resolvedValue: 'rules' });
		expect(clipboardAttributes.get('selected-gear')).toMatchObject({
			kind: 'contributions', originalValue: 'gold += 2', resolvedValue: 'gold += 2',
		});
		expect(errors).toHaveLength(2);
		for (const error of errors) expect(error.source).toBe(choice);
		expect(errors.map(error => [error.attributeName, error.attributeValue])).toEqual([
			['selectable', '('], ['selected', 'gold += ('],
		]);
	});

	test('leaves native template contents inert and excludes provided elements in discarded defaults', () => {
		// Only surviving replacement content participates in preparation.
		const result = prepareMarkup(`
			<template id="my-panel">
				<template scope wic-dynamic="id">
					<wic-counter id="@inert" expression="@tokens" scope wic-dynamic="id"></wic-counter>
					<a href="#@inert" wic-dynamic="href">Inert</a>
				</template>
				<placeholder for="body">
					<wic-counter expression="@@discarded" scope wic-dynamic="id"></wic-counter>
				</placeholder>
			</template>
			<my-panel>
				<replacement for="body"><wic-reset></wic-reset></replacement>
			</my-panel>
		`);
		const panel = document.querySelector('my-panel')!;
		const inertTemplate = panel.querySelector('template')!;
		const inertCounter = inertTemplate.content.querySelector('wic-counter')!;
		const reset = panel.querySelector('wic-reset')!;

		// Native content keeps its authored attributes and never enters any preparation collection.
		expect(Array.from(result.providedElements.keys())).toEqual([reset]);
		expect(inertTemplate.hasAttribute('id')).toBe(false);
		expect(inertTemplate.getAttribute('scope')).toBe('');
		expect(inertTemplate.getAttribute('wic-dynamic')).toBe('id');
		expect(inertCounter.id).toBe('@inert');
		expect(inertCounter.getAttribute('expression')).toBe('@tokens');
		expect(inertCounter.getAttribute('scope')).toBe('');
		expect(inertCounter.getAttribute('wic-dynamic')).toBe('id');
		expect(inertTemplate.content.querySelector('a')!.getAttribute('wic-dynamic')).toBe('href');
		expect(result.providedElements.get(inertCounter)).toBeUndefined();
		expect(panel.querySelector('wic-counter')).toBeNull();
		expect(errors).toEqual([]);
	});
});
