import { setTemplateMarkup, templateElements } from './fixtures/template-markup.ts';
import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import { diagnostics, type ConfigurationDiagnostic } from '../src/diagnostics.ts';
import { expandInstance, traverseElements } from '../src/template-expansion.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import { getWicState, initializeWicState } from '../src/wic-state.ts';
import { nextIdNumber } from './fixtures/id-sequence.ts';

describe('expandInstance', () => {
	let window: Window;
	let document: Document;
	let errorSpy: Mock<typeof diagnostics.error>;

	beforeEach(() => {
		// Keep definitions and replacement nodes isolated between tests.
		window = new Window();
		// Happy DOM's declarations differ from lib.dom; bridge only at the fixture boundary.
		document = window.document as unknown as Document;
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(() => {});
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		// Release the isolated DOM even when an assertion fails.
		await window.happyDOM.close();
	});

	test('inherits ordinary and configuration defaults while preserving existing and empty overrides', () => {
		// Give the declaration defaults that exercise ordinary HTML and WIC configuration alike.
		document.body.innerHTML = `
			<template id="my-choice" class="default" title="Default" data-note="note"
				selectable="ready" contributions="gold += 2" hidden>
				<p>Saved content</p>
			</template>
			<my-choice></my-choice>
			<my-choice class="authored" title="" data-note="" selectable="" contributions="(" hidden=""></my-choice>
		`;
		const saved = discoverTemplates(document).get('my-choice')!;
		const [inherited, overridden] = Array.from(document.querySelectorAll('my-choice'));
		const inheritedRecord = expandInstance(inherited!, saved);
		const overrideRecord = expandInstance(overridden!, saved);

		// Missing attributes inherit verbatim; presence alone prevents replacement or class merging.
		for (const [name, value] of saved.attributes) {
			if (name !== 'id') expect(inherited!.getAttribute(name)).toBe(value);
		}
		expect(overridden!.getAttribute('class')).toBe('authored');
		expect(overridden!.getAttribute('title')).toBe('');
		expect(overridden!.getAttribute('data-note')).toBe('');
		expect(overridden!.getAttribute('selectable')).toBe('');
		expect(overridden!.getAttribute('contributions')).toBe('(');
		expect(overridden!.getAttribute('hidden')).toBe('');
		expect(inherited!.textContent?.trim()).toBe('Saved content');
		expect(inheritedRecord.attributes.get('contributions')).toMatchObject({
			kind: 'contributions', originalValue: 'gold += 2', resolvedValue: 'gold += 2',
		});
		expect(inheritedRecord.attributes.get('contributions')).not.toBe(saved.configurations.get('contributions'));
		expect(overrideRecord.attributes.size).toBe(0);
	});

	test('allocates a missing instance ID without inheriting the declaration ID or using a reserved ID', () => {
		const next = nextIdNumber(document);
		document.body.innerHTML = `
			<template id="my-choice"></template>
			<my-choice selectable></my-choice>
			<my-choice></my-choice>
			<my-choice id=""></my-choice>
			<my-choice id="label"></my-choice>
			<my-choice id="" selectable></my-choice>
		`;
		const saved = discoverTemplates(document).get('my-choice')!;
		const [automatic, unnamed, emptyId, named, selectableWithEmptyId] = Array.from(document.querySelectorAll('my-choice'));
		expandInstance(automatic!, saved, new Set([`my-choice_${next}`]));
		expandInstance(unnamed!, saved);
		expandInstance(emptyId!, saved);
		expandInstance(named!, saved);
		expandInstance(selectableWithEmptyId!, saved);

		expect(automatic!.id).toBe(`my-choice_${next + 1}`);
		expect(unnamed!.hasAttribute('id')).toBe(false);
		expect(emptyId!.getAttribute('id')).toBe('');
		expect(named!.id).toBe('label');
		expect(selectableWithEmptyId!.getAttribute('id')).toBe('');
	});

	test.each([
		{ name: 'no behavior', defaults: '', attributes: '', selectable: false, reactive: false },
		{ name: 'incomplete template lock', defaults: 'lock="("', attributes: '', selectable: false, reactive: true },
		{
			name: 'incomplete template selectable',
			defaults: 'selectable="("', attributes: '', selectable: true, reactive: true,
		},
		{ name: 'bare template selectable', defaults: 'selectable', attributes: '', selectable: true, reactive: true },
		{
			name: 'incomplete instance selectable',
			defaults: '', attributes: 'selectable="("', selectable: true, reactive: true,
		},
		{ name: 'empty instance contributions', defaults: '', attributes: 'contributions=""', selectable: false, reactive: true },
		{
			name: 'template contributions and instance selectable',
			defaults: 'contributions="invalid expression"', attributes: 'selectable=""', selectable: true, reactive: true,
		},
	])('retains post-default presence and assigns IDs based on it for $name', scenario => {
		// Presence determines reactivity before a receiver validates the supplied values.
		document.body.innerHTML = `
			<template id="my-choice" ${scenario.defaults}></template>
			<my-choice ${scenario.attributes}></my-choice>
		`;
		const saved = discoverTemplates(document).get('my-choice')!;
		const instance = document.querySelector('my-choice')!;
		const record = expandInstance(instance, saved);

		expect(record.reactive).toBe(scenario.reactive);
		if (scenario.reactive) {
			expect(instance.id).toMatch(/^my-choice_\d+$/);
		} else expect(instance.hasAttribute('id')).toBe(false);

		// Removing or adding attributes leaves saved selectable presence and reactivity unchanged.
		instance.removeAttribute('selectable');
		instance.removeAttribute('contributions');
		expect(record.selectablePresent).toBe(scenario.selectable);
		expect(record.reactive).toBe(scenario.reactive);
		instance.setAttribute('selectable', 'later');
		instance.setAttribute('contributions', 'later');
		expect(record.selectablePresent).toBe(scenario.selectable);
		expect(record.reactive).toBe(scenario.reactive);
		expect(record.template).toBe(saved);
	});

	test('keeps arguments local and substitutes only defaults and cloned attribute values', () => {
		setTemplateMarkup(document.body, `
			<template id="tag-choice" arguments="Name;name;names;cost" title="Name, name, names" data-cost="cost">
				<p data-name="Name" data-cost="cost">Name <p? for="name">name</p?></p>
			</template>
			<tag-choice id="name" data-cost="cost"
				with="name: first; Name: John; 'name': Bob; names: name; cost: 1; cost:; extra: ignored">
				<arguments name="ignored"></arguments>
				<r! for="name"><i title="name">name</i></r!>
			</tag-choice>
			<tag-choice title="" with="Name: second; cost: 2"></tag-choice>
			<tag-choice></tag-choice>
		`);
		const saved = discoverTemplates(document).get('tag-choice')!;
		const [first, second, missing] = Array.from(document.querySelectorAll('tag-choice'));
		const supplied = first!.querySelector('i')!;
		saved.element.setAttribute('arguments', 'other');
		expandInstance(first!, saved);
		expandInstance(second!, saved);
		expandInstance(missing!, saved);

		// The placeholder matched its original name. Its replacement participates in substitution as a clone.
		expect(first!.id).toBe('name');
		expect(first!.getAttribute('data-cost')).toBe('cost');
		expect(first!.getAttribute('title')).toBe('John, Bob, name');
		expect(first!.querySelector('p')?.getAttribute('data-name')).toBe('John');
		expect(first!.querySelector('p')?.getAttribute('data-cost')).toBe('');
		expect(first!.querySelector('i')?.getAttribute('title')).toBe('Bob');
		expect(first!.querySelector('p')?.textContent).toBe('Name name');
		expect(supplied.getAttribute('title')).toBe('name');
		expect(first!.hasAttribute('arguments')).toBe(false);
		expect(first!.querySelector('arguments')).toBeNull();

		expect(second!.getAttribute('title')).toBe('');
		expect(second!.getAttribute('data-cost')).toBe('2');
		expect(second!.querySelector('p')?.getAttribute('data-name')).toBe('second');
		expect(missing!.getAttribute('title')).toBe(', , ');
		expect(missing!.getAttribute('data-cost')).toBe('');
		expect(saved.cloneContent().querySelector('p')?.getAttribute('data-name')).toBe('Name');
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('reports malformed assignments on the instance and keeps the last valid decoded name', () => {
		document.body.innerHTML = `
			<template id="my-card" arguments="'item:cost': 5; label: local" title="item:cost|label"></template>
			<my-card with="'item:cost': 4; label: ' a;b '; label; 'item:cost': '2'bad"></my-card>
		`;
		const card = document.querySelector('my-card')!;
		const value = card.getAttribute('with');
		expandInstance(card, discoverTemplates(document).get('my-card')!);
		expect(card.getAttribute('title')).toBe('4| a;b ');
		expect(errorSpy).toHaveBeenCalledTimes(2);
		for (const offendingPart of ['label', "'item:cost': '2'bad"]) {
			expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
				source: card, attributeName: 'with', attributeValue: value, offendingPart,
			}));
		}
	});

	test('applies defaults with each declaration’s incoming values and forwards surviving inputs', () => {
		setTemplateMarkup(document.body, `
			<template id="half-price" inherit="middle-choice" arguments="FULL_PRICE: 8;kind;note: local"
				data-original-price="FULL_PRICE" class="kind" title="note"
				with="price: FULL_PRICE / 3; price: FULL_PRICE / 2; note:">
				<r! for="label"><em data-kind="kind" data-price="FULL_PRICE"></em></r!>
			</template>
			<template id="middle-choice" inherit="base-choice" data-literal="price" $
				with="price: 99; note: middle; unit: pc"></template>
			<template id="base-choice" arguments="price;note;kind;unit;FULL_PRICE: base" class="base" title="base"
				selectable="gold >= price" hide="soldOut" data-price="price" data-info="kind|note|unit"
				data-full="FULL_PRICE">
				<p? for="label"></p?>
			</template>
			<half-price with="FULL_PRICE: 10; kind: rope; unit: m"></half-price>
			<half-price selectable="" class=""
				with="FULL_PRICE: 20; price: 1; price: 5; kind: silk; unit: yd; note: initial"></half-price>
			<half-price></half-price>
			<half-price with="price:; note:"></half-price>
		`);
		const saved = discoverTemplates(document).get('half-price')!;
		const [first, second, missing, empty] = Array.from(document.querySelectorAll('half-price'));
		const record = expandInstance(first!, saved);
		expandInstance(second!, saved);
		expandInstance(missing!, saved);
		expandInstance(empty!, saved);

		// The local note default controls the title. The base receives the explicitly forwarded empty note.
		expect(first!.getAttribute('title')).toBe('local');
		expect(first!.getAttribute('class')).toBe('rope');
		expect(first!.getAttribute('data-original-price')).toBe('10');
		expect(first!.getAttribute('data-literal')).toBe('price');
		expect(first!.getAttribute('data-info')).toBe('rope||m');
		expect(first!.getAttribute('selectable')).toBe('gold >= price');
		expect(first!.querySelector('em')?.getAttribute('data-kind')).toBe('rope');
		expect(first!.querySelector('em')?.getAttribute('data-price')).toBe('10');
		expect(first!.getAttributeNode('$')).not.toBe(second!.getAttributeNode('$'));
		expect(record.attributes.get('selectable')?.templateArguments?.[0]?.values?.get('price')).toBe('10 / 2');
		expect(record.attributes.get('hide')?.originalValue).toBe('soldOut');
		expect(second!.getAttribute('selectable')).toBe('');
		expect(second!.getAttribute('class')).toBe('');
		expect(second!.getAttribute('title')).toBe('initial');
		expect(second!.getAttribute('data-price')).toBe('5');
		expect(second!.getAttribute('data-info')).toBe('silk|initial|yd');
		expect(missing!.getAttribute('data-price')).toBe('8 / 2');
		expect(missing!.getAttribute('data-full')).toBe('base');
		expect(missing!.getAttribute('data-info')).toBe('||pc');
		expect(empty!.getAttribute('data-price')).toBe('');
		expect(empty!.getAttribute('title')).toBe('');
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('uses only direct sources, takes the last duplicate, and distinguishes missing from empty for', () => {
		// Nested sources and a source without for must not compete with direct named or empty-name sources.
		setTemplateMarkup(document.body, `
			<template id="my-choice">
				<h2><p? for="title">Title default</p?></h2>
				<p><p? for="nested">Nested default</p?></p>
				<footer><p? for="">Empty default</p?></footer>
				<aside><p? for="empty-content">Content default</p?></aside>
			</template>
			<my-choice>
				<r! for="title">First</r!>
				<div><r! for="nested">Not a direct source</r!></div>
				<r! for="title">Last</r!>
				<div><r! for="title">Nested last</r!></div>
				<r! for="">Empty name</r!>
				<r! for="empty-content"></r!>
				<r!>Missing name</r!>
			</my-choice>
		`);
		const saved = discoverTemplates(document).get('my-choice')!;
		const instance = document.querySelector('my-choice')!;
		expandInstance(instance, saved);

		// Source wrappers and unused authored content are replaced by resolved template content.
		expect(instance.querySelector('h2')?.textContent).toBe('Last');
		expect(instance.querySelector('p')?.textContent).toBe('Nested default');
		expect(instance.querySelector('footer')?.textContent).toBe('Empty name');
		expect(instance.querySelector('aside')?.textContent).toBe('');
		expect(templateElements(instance, 'r!')).toHaveLength(0);
		expect(templateElements(instance, 'p?')).toHaveLength(0);
	});

	test('recognizes the new element names and leaves the old names as ordinary markup', () => {
		setTemplateMarkup(document.body, `
			<template id="my-choice">
				<header><p? for="title">Default</p?></header>
				<placeholder for="title"><b>Ordinary content</b></placeholder>
			</template>
			<my-choice id="legacy"><replacement for="title">Old source</replacement></my-choice>
			<my-choice id="current"><r! for="title">New source</r!></my-choice>
		`);
		const saved = discoverTemplates(document).get('my-choice')!;
		const legacy = document.getElementById('legacy')!;
		const current = document.getElementById('current')!;
		expandInstance(legacy, saved);
		expandInstance(current, saved);

		expect(legacy.querySelector('header')?.textContent).toBe('Default');
		expect(current.querySelector('header')?.textContent).toBe('New source');
		for (const instance of [legacy, current]) {
			expect(instance.querySelector('placeholder > b')?.textContent).toBe('Ordinary content');
		}
	});

	test('deep-copies one source independently into repeated placeholders with distinct defaults', () => {
		// The same saved definition supports both different defaults and a shared supplied source.
		setTemplateMarkup(document.body, `
			<template id="my-choice">
				<header>
					<p? for="title"><b>First default</b></p?>
				</header>
				<footer>
					<p? for="title"><i>Second default</i></p?>
				</footer>
			</template>
			<my-choice></my-choice>
			<my-choice>
				<r! for="title">
					Before <span data-note="original"><b>Tent</b></span>
				</r!>
			</my-choice>
		`);
		const saved = discoverTemplates(document).get('my-choice')!;
		const [defaults, supplied] = Array.from(document.querySelectorAll('my-choice'));
		const source = templateElements(supplied!, 'r!')[0]!;
		const sourceMarkup = source.innerHTML;
		expandInstance(defaults!, saved);
		expandInstance(supplied!, saved);
		const header = supplied!.querySelector('header')!;
		const footer = supplied!.querySelector('footer')!;

		// Source markup survives alongside template indentation; mutations stay local to each destination.
		expect(header.innerHTML).toContain(sourceMarkup);
		expect(footer.innerHTML).toContain(sourceMarkup);
		header.querySelector('span')!.setAttribute('data-note', 'changed');
		header.querySelector('b')!.textContent = 'Changed';
		expect(footer.querySelector('span')?.getAttribute('data-note')).toBe('original');
		expect(footer.querySelector('b')?.textContent).toBe('Tent');
		expect(source.querySelector('span')?.getAttribute('data-note')).toBe('original');
		expect(source.querySelector('b')?.textContent).toBe('Tent');
		expect(defaults!.querySelector('header')?.textContent?.trim()).toBe('First default');
		expect(defaults!.querySelector('footer')?.textContent?.trim()).toBe('Second default');
		expect(templateElements(defaults!, 'p?')).toHaveLength(0);
	});

	test('preserves an ignored missing-for placeholder and its own content', () => {
		// Missing for is not equivalent to the valid empty name.
		setTemplateMarkup(document.body, `
			<template id="my-choice">
				<p? class="ignored"><b>Retained</b></p?>
			</template>
			<my-choice>
				<r! for="">Empty source</r!>
				<r!>Missing source</r!>
			</my-choice>
		`);
		const saved = discoverTemplates(document).get('my-choice')!;
		const instance = document.querySelector('my-choice')!;
		expandInstance(instance, saved);

		// Ignoring the placeholder retains its wrapper rather than promoting or replacing its children.
		expect(templateElements(instance, 'p?')[0]?.getAttribute('class')).toBe('ignored');
		expect(templateElements(instance, 'p?')[0]?.querySelector('b')?.textContent).toBe('Retained');
	});

	test('resolves promoted original defaults and leaves discarded default branches absent', () => {
		// One outer default survives while another is replaced before its nested placeholder matters.
		setTemplateMarkup(document.body, `
			<template id="my-choice">
				<section>
					<p? for="outer">
						<b>Before</b>
						<p? for="inner">Inner default</p?>
					</p?>
				</section>
				<article>
					<p? for="discard">
						<discarded-choice></discarded-choice>
						<p? for="inner">Discarded default</p?>
					</p?>
				</article>
			</template>
			<my-choice>
				<r! for="inner"><em>Promoted</em></r!>
				<r! for="discard"><strong>Replacement</strong></r!>
			</my-choice>
		`);
		const saved = discoverTemplates(document).get('my-choice')!;
		const instance = document.querySelector('my-choice')!;
		expandInstance(instance, saved);

		// Surviving original descendants resolve, while no discarded node reappears in the result.
		expect(instance.querySelector('section b')?.textContent).toBe('Before');
		expect(instance.querySelector('section em')?.textContent).toBe('Promoted');
		expect(instance.querySelector('article strong')?.textContent).toBe('Replacement');
		expect(instance.querySelector('article em')).toBeNull();
		expect(instance.querySelector('discarded-choice')).toBeNull();
		expect(templateElements(instance, 'p?')).toHaveLength(0);
	});

	test.each([
		{ name: 'title', extra: '<r! for="title">Tent</r!>' },
		{ name: 'title', extra: '' },
		{ name: 'body', extra: '' },
	])('preserves supplied $name placeholders with extra sources = $extra', scenario => {
		// Supplied placeholder markup is content, including a placeholder matching its own source name.
		setTemplateMarkup(document.body, `
			<template id="my-choice">
				<main><p? for="body">Default body</p?></main>
			</template>
			<my-choice>
				<r! for="body">
					<p? for="${scenario.name}"><b>Fallback title</b></p?>
				</r!>
				${scenario.extra}
			</my-choice>
		`);
		const saved = discoverTemplates(document).get('my-choice')!;
		const instance = document.querySelector('my-choice')!;
		expandInstance(instance, saved);
		const placeholder = instance.querySelector('main')!.firstElementChild!;
		expect(placeholder.localName).toBe('p?');

		// Inserted placeholders survive even when a matching direct replacement could otherwise replace them.
		expect(placeholder.getAttribute('for')).toBe(scenario.name);
		expect(placeholder.querySelector('b')?.textContent).toBe('Fallback title');
		expect(templateElements(instance, 'p?')).toHaveLength(1);
	});

	test('forwards parent content inside a nested replacement while keeping the nested instance unexpanded', () => {
		// Original placeholders inside a nested replacement still belong to the current parent scope.
		setTemplateMarkup(document.body, `
			<template id="my-day">
				<my-choice>
					<r! for="title"><p? for="first-title">Rope</p?></r!>
				</my-choice>
			</template>
			<template id="my-choice" selectable>
				<h2><p? for="title">Untitled</p?></h2>
			</template>
			<my-day>
				<r! for="first-title"><b>Tent</b></r!>
			</my-day>
		`);
		const templates = discoverTemplates(document);
		const instance = document.querySelector('my-day')!;
		expandInstance(instance, templates.get('my-day')!);
		const nested = instance.querySelector('my-choice')!;

		// This helper prepares the next scope's source without applying its template or configuration.
		expect(templateElements(nested, 'r!').find(element => element.getAttribute('for') === 'title')
			?.querySelector(':scope > b')?.textContent).toBe('Tent');
		expect(templateElements(nested, 'p?')).toHaveLength(0);
		expect(nested.querySelector('h2')).toBeNull();
		expect(nested.hasAttribute('selectable')).toBe(false);
		expect(nested.hasAttribute('id')).toBe(false);
	});

	test('takes the nearest supplied argument and replacement independently, including empty inputs', () => {
		setTemplateMarkup(document.body, `
			<template id="base-card" arguments="arg: base" title="arg"><p? for="text">Base</p?></template>
			<template id="middle-card" inherit="base-card" with="arg: middle">
				<r! for="text">Middle</r!>
			</template>
			<template id="top-card" inherit="middle-card" with="arg: earlier; arg: value1">
				<r! for="text">Earlier</r!><r! for="text">Content 1</r!>
			</template>
			<top-card with="arg: ignored; arg: value2"><r! for="text">Earlier</r!><r! for="text">Content 2</r!></top-card>
			<top-card with="arg:"><r! for="text"></r!></top-card>
			<top-card></top-card>
			<top-card with="arg: supplied"></top-card>
		`);
		const saved = discoverTemplates(document).get('top-card')!;
		const results = Array.from(document.querySelectorAll('top-card'), card => {
			expandInstance(card, saved);
			return [card.getAttribute('title'), card.textContent];
		});
		expect(results).toEqual([
			['value2', 'Content 2'], ['', ''], ['value1', 'Content 1'], ['supplied', 'Content 1'],
		]);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('forwards replacements through specializations and promotes the last direct source', () => {
		setTemplateMarkup(document.body, `
			<template id="named-choice" inherit="Middle-Choice" class="">
				<r! for="name">
					<strong><p? for="salutation">Mr.</p?> <p? for="given-name"></p?></strong>
				</r!>
			</template>
			<template id="Middle-Choice" inherit="Base-Choice" title="Middle choice">
				<r! for="name"><strong><p? for="name">Unnamed</p?></strong></r!>
				<r! for="note">Earlier direct source</r!>
				<p? for="note-source"><r! for="note">Default note</r!></p?>
				<div><r! for="note">Nested source</r!></div>
			</template>
			<template id="Base-Choice" class="base" title="Base choice" data-source="base">
				<h2><p? for="name">Base name</p?></h2>
				<p><p? for="value">Base value</p?></p>
				<aside><p? for="note">Base note</p?></aside>
			</template>
			<named-choice>
				<r! for="salutation">Dr.</r!><r! for="given-name">Bob</r!>
				<r! for="value">10</r!>
			</named-choice>
			<named-choice title="">
				<r! for="name">Earlier</r!><r! for="name">Rope</r!>
				<r! for="note-source"><r! for="note">Middle note</r!></r!>
				<r! for="note">Instance note</r!><r! for="note"></r!>
			</named-choice>
		`);
		const saved = discoverTemplates(document).get('named-choice')!;
		const [fallback, overridden] = Array.from(document.querySelectorAll('named-choice'));
		expandInstance(fallback!, saved);
		expandInstance(overridden!, saved);

		// Each specialization forwards untouched inputs and supplies its surviving direct replacements.
		expect(fallback!.querySelector('h2 strong')?.textContent?.trim()).toBe('Dr. Bob');
		expect(fallback!.querySelector('p')?.textContent).toBe('10');
		expect(fallback!.querySelector('aside')?.textContent).toBe('Default note');
		expect(overridden!.querySelector('h2')?.textContent).toBe('Rope');
		expect(overridden!.querySelector('aside')?.textContent).toBe('');
		expect(templateElements(fallback!, 'r!')).toHaveLength(0);
		expect(templateElements(fallback!, 'p?')).toHaveLength(0);
		expect(fallback!.getAttribute('title')).toBe('Middle choice');
		expect(fallback!.getAttribute('class')).toBe('');
		expect(fallback!.getAttribute('data-source')).toBe('base');
		expect(fallback!.hasAttribute('inherit')).toBe(false);
		expect(overridden!.getAttribute('title')).toBe('');
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('copies native template content without resolving its inert placeholders or nested instances', () => {
		// Both saved defaults and supplied content can carry native template boundaries.
		setTemplateMarkup(document.body, `
			<template id="my-choice">
				<template data-kind="default">
					<p? for="title"><b>Inert default</b></p?>
					<inner-choice></inner-choice>
				</template>
				<p? for="body">Default body</p?>
			</template>
			<my-choice>
				<r! for="title">Tent</r!>
				<r! for="body">
					<template data-kind="supplied">
						<p? for="title">Inert supplied</p?>
					</template>
				</r!>
			</my-choice>
		`);
		const saved = discoverTemplates(document).get('my-choice')!;
		const instance = document.querySelector('my-choice')!;
		const sourceTemplate = instance.querySelector('template')!;
		expandInstance(instance, saved);
		const defaultTemplate = instance.querySelector<HTMLTemplateElement>('template[data-kind="default"]')!;
		const suppliedTemplate = instance.querySelector<HTMLTemplateElement>('template[data-kind="supplied"]')!;

		// Native template fragments keep their original wrappers and remain independent copies.
		expect(templateElements(defaultTemplate.content, 'p?')[0]?.querySelector('b')?.textContent).toBe('Inert default');
		expect(defaultTemplate.content.querySelector('inner-choice')?.hasAttribute('id')).toBe(false);
		expect(templateElements(suppliedTemplate.content, 'p?')[0]?.textContent).toBe('Inert supplied');
		templateElements(suppliedTemplate.content, 'p?')[0]!.textContent = 'Changed';
		expect(templateElements(sourceTemplate.content, 'p?')[0]?.textContent).toBe('Inert supplied');
		expect(templateElements(instance, 'p?')).toHaveLength(0);
	});

	test('keeps saved attributes and unexpanded content reusable across separate instances', () => {
		// Save once, then remove the declaration so all expansions must use the retained definition.
		setTemplateMarkup(document.body, `
			<template id="my-choice" class="default">
				<h2>
					<p? for="title"><b>Default</b></p?>
				</h2>
			</template>
			<my-choice>
				<r! for="title"><i>First</i></r!>
			</my-choice>
			<my-choice>
				<r! for="title"><i>Second</i></r!>
			</my-choice>
			<my-choice></my-choice>
		`);
		const saved = discoverTemplates(document).get('my-choice')!;
		const originalAttributes = Array.from(saved.attributes);
		document.querySelector('template')!.remove();
		const [first, second, defaults] = Array.from(document.querySelectorAll('my-choice'));
		expandInstance(first!, saved);
		first!.setAttribute('class', 'changed');
		first!.querySelector('i')!.textContent = 'Changed';
		expandInstance(second!, saved);
		expandInstance(defaults!, saved);

		// Later instances and future copies retain defaults and never inherit another instance's supplied content.
		expect(second!.getAttribute('class')).toBe('default');
		expect(second!.querySelector('i')?.textContent).toBe('Second');
		expect(defaults!.getAttribute('class')).toBe('default');
		expect(defaults!.querySelector('b')?.textContent).toBe('Default');
		expect(Array.from(saved.attributes)).toEqual(originalAttributes);
		expect(templateElements(saved.cloneContent(), 'p?').find(element => element.getAttribute('for') === 'title')
			?.querySelector('b')?.textContent).toBe('Default');
		expect(saved.cloneContent().querySelector('i')).toBeNull();
	});
});

describe('traverseElements', () => {
	let window: Window;
	let document: Document;
	let errors: ConfigurationDiagnostic[];
	let warnings: ConfigurationDiagnostic[];
	let errorSpy: Mock<typeof diagnostics.error>;
	let warnSpy: Mock<typeof diagnostics.warn>;

	beforeEach(() => {
		// Use actual preparation services in an isolated document for each integration case.
		window = new Window();
		// Happy DOM's declarations differ from lib.dom; bridge only at the fixture boundary.
		document = window.document as unknown as Document;
		errors = [];
		warnings = [];
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(diagnostic => { errors.push(diagnostic); });
		warnSpy = spyOn(diagnostics, 'warn').mockImplementation(diagnostic => { warnings.push(diagnostic); });
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		warnSpy.mockRestore();
		// Release the isolated DOM even when an assertion fails.
		await window.happyDOM.close();
	});

	function createState(keepConfigurations = false, nestingLimit?: number) {
		initializeWicState(discoverTemplates(document, keepConfigurations), keepConfigurations, nestingLimit);
		return getWicState();
	}

	test.each([false, true])('keeps authored nodes in order and prepares their descendants (keep=%j)', keep => {
		setTemplateMarkup(document.body, `
			<template id="frame" arguments="PRICE" title="PRICE" keep-content="base">
				<b>Discarded</b>
			</template>
			<template id="offer" inherit="frame" with="PRICE: COST" arguments="COST" class="COST">
				<r! for="item">Skipped</r!>
			</template>
			<template id="leaf"><i>Expanded</i></template>
			<offer id="box" with="COST: 7">Lead<!--comment--><p? for="item">Default</p?><r! for="item">Input</r!>
				<leaf title="COST"></leaf><wic-show expression="PRICE"></wic-show>End</offer>
			<offer></offer>
			<leaf keep-content="false">Original</leaf>
		`);
		const [box, empty] = Array.from(document.querySelectorAll('offer'));
		const original = Array.from(box!.childNodes);
		const leaf = document.querySelector('leaf[keep-content]')!;
		const frame = document.getElementById('frame')!;
		const state = createState(keep);
		const { wicElementsConfigurations } = traverseElements(document, state);

		expect(box!.childNodes.length).toBe(original.length);
		original.forEach((node, index) => expect(box!.childNodes[index]).toBe(node));
		expect(box!.getAttribute('title')).toBe('7');
		expect(box!.className).toBe('7');
		expect(box!.hasAttribute('keep-content')).toBe(false);
		expect(box!.getAttribute('with')).toBe(keep ? 'COST: 7' : null);
		expect(templateElements(box!, 'p?')[0]?.textContent).toBe('Default');
		expect(templateElements(box!, 'r!')[0]?.textContent).toBe('Input');
		expect(box!.querySelector('leaf i')?.textContent).toBe('Expanded');
		expect(box!.querySelector('leaf')?.getAttribute('title')).toBe('COST');
		const expression = wicElementsConfigurations.get(box!.querySelector('wic-show')!)?.attributes.get('expression');
		expect(expression?.originalValue).toBe('PRICE');
		expect(expression?.templateArguments).toBeUndefined();
		expect(empty!.childNodes.length).toBe(0);
		expect(leaf.textContent).toBe('Original');
		expect(leaf.getAttribute('keep-content')).toBe(keep ? '' : null);
		if (keep) expect(frame.getAttribute('keep-content')).toBe('');
		expect(warnings).toHaveLength(2);
		for (const [source, attributeValue] of [[frame, 'base'], [leaf, 'false']]) {
			expect(warnings).toContainEqual(expect.objectContaining({ source, attributeName: 'keep-content', attributeValue }));
		}
		expect(errors).toEqual([]);
	});

	test('promotes original nodes with unwrap and preserves the enclosing template’s substitutions', () => {
		setTemplateMarkup(document.body, `
			<template id="shell" unwrap arguments="INNER"><b>Discarded</b></template>
			<template id="panel" inherit="shell" keep-content></template>
			<template id="outer" arguments="OUT">
				<panel with="INNER: ignored"><p? for="body"></p?></panel>
			</template>
			<section><shell keep-content>Before<!--middle--><em>After</em></shell></section>
			<outer with="OUT: 3"><r! for="body"><wic-show title="OUT INNER" expression="OUT + INNER"></wic-show></r!></outer>
		`);
		const section = document.querySelector('section')!;
		const original = Array.from(section.firstElementChild!.childNodes);
		const { wicElementsConfigurations } = traverseElements(document, createState());

		expect(section.childNodes.length).toBe(original.length);
		original.forEach((node, index) => expect(section.childNodes[index]).toBe(node));
		const display = document.querySelector('outer > wic-show')!;
		expect(display.getAttribute('title')).toBe('3 INNER');
		const passes = wicElementsConfigurations.get(display)?.attributes.get('expression')?.templateArguments;
		expect(passes).toHaveLength(1);
		expect(passes?.[0]?.values?.get('OUT')).toBe('3');
		expect(errors).toEqual([]);
		expect(warnings).toEqual([]);
	});

	test('visits authored markup under discarded template tags as ordinary content', () => {
		document.body.innerHTML = `
			<template id="missing-branch" inherit="missing-base"><p>Discarded</p></template>
			<template id="missing-base" inherit="unknown-choice"><p>Discarded</p></template>
			<template id="cyclic-first" inherit="cyclic-second"><p>Discarded</p></template>
			<template id="cyclic-second" inherit="cyclic-first"><p>Discarded</p></template>
			<template id="valid-choice"><p>Expanded</p></template>
			<missing-branch id="ordinary">
				<cyclic-first><valid-choice id="valid">Authored</valid-choice></cyclic-first>
			</missing-branch>
		`;
		const state = createState();
		const missing = document.querySelector('missing-branch')!;
		const cyclic = document.querySelector('cyclic-first')!;
		const valid = document.querySelector('valid-choice')!;
		const { wicElementsConfigurations } = traverseElements(document, state);

		expect(missing.firstElementChild).toBe(cyclic);
		expect(cyclic.firstElementChild).toBe(valid);
		expect(valid.firstElementChild?.textContent).toBe('Expanded');
		expect(Array.from(wicElementsConfigurations.keys())).toEqual([valid]);
		expect(Array.from(state.sources.keys())).toEqual(['valid-choice', 'valid']);
	});

	test('advances bare index markers after preparing ordinary and template wrapper children', () => {
		document.body.innerHTML = `
			<template id="my-choice"></template>
			<template id="my-group" $><my-choice id="choice$"></my-choice></template>
			<div index>
				<div $><my-choice id="choice$"></my-choice></div>
				<my-group></my-group>
				<my-choice id="choice$"></my-choice>
			</div>
		`;
		traverseElements(document, createState());

		expect(Array.from(document.querySelectorAll('my-choice'), choice => choice.id)).toEqual(['choice0', 'choice1', 'choice2']);
		expect(errors).toEqual([]);
	});

	test('starts template index scopes from the winning defaults after arguments and dynamic substitution', () => {
		document.body.innerHTML = `
			<template id="my-choice"></template>
			<template id="numbered-group" arguments="start" index="start">
				<my-choice id="item$-$$"></my-choice>
			</template>
			<template id="inherited-group" inherit="numbered-group" arguments="offset" with="start: offset">
			</template>
			<template id="fixed-group" inherit="numbered-group" index=" 005 "></template>
			<section index="12">
				<inherited-group id="inherited$" $ with="offset: $"></inherited-group>
				<inherited-group id="empty$" index $ with="offset: 17"></inherited-group>
				<fixed-group id="fixed$" $ with="start: 19"></fixed-group>
				<numbered-group id="missing$"></numbered-group>
				<numbered-group id="explicit$" index="3" with="start: 99"></numbered-group>
			</section>
		`;
		const state = createState(true);
		traverseElements(document, state);

		const groups = Array.from(document.querySelector('section')!.children);
		expect(groups.map(group => group.id)).toEqual(['inherited12', 'empty13', 'fixed14', 'missing15', 'explicit15']);
		expect(groups.map(group => group.firstElementChild?.id)).toEqual([
			'item12-12', 'item0-13', 'item5-14', 'item0-15', 'item3-15',
		]);
		expect(groups.map(group => group.getAttribute('index'))).toEqual(['12', '', '005', '', '3']);
		expect(state.templates.get('numbered-group')?.element.getAttribute('index')).toBe('start');
		expect(errors).toEqual([]);
		expect(warnings).toEqual([]);
	});

	test('prepares unwrapped descendants in sibling order and ignores the removed instance attributes', () => {
		setTemplateMarkup(document.body, [
			'<template id="named-label" inherit="base-label" class="wrapper-default"></template>',
			'<template id="base-label" unwrap>start<!--between-->',
			'<label-choice id="@label$" $><r! for="text"><p? for="text">Default</p?></r!>',
			'</label-choice><wic-show id="@second$" expression="2" $></wic-show>end</template>',
			'<template id="label-choice"><b><p? for="text">Unnamed</p?></b></template>',
			'<section id="trip" scope index><wic-show id="@before$" expression="1" $></wic-show>',
			'<named-label id="wrapper$" scope="ignored" index="ignored" $="ignored" lock="(">',
			'<r! for="text">Rope</r!></named-label>',
			'<wic-show id="@after$" expression="3" $></wic-show></section>',
		].join(''));
		const section = document.querySelector('section')!;
		const wrapper = document.querySelector('named-label')!;
		const [before, , after] = Array.from(section.children);
		const state = createState(false, 2);
		const { wicElementsConfigurations } = traverseElements(section, state);

		const label = section.querySelector('label-choice')!;
		const second = section.querySelector('wic-show[id="_trip_second2"]')!;
		expect(label.querySelector('b')?.textContent).toBe('Rope');
		expect(section.childNodes.length).toBe(7);
		expect(section.childNodes[0]).toBe(before!);
		expect(section.childNodes[1]?.textContent).toBe('start');
		expect(section.childNodes[2]?.nodeName).toBe('#comment');
		expect(section.childNodes[3]).toBe(label);
		expect(section.childNodes[4]).toBe(second);
		expect(section.childNodes[5]?.textContent).toBe('end');
		expect(section.childNodes[6]).toBe(after!);
		expect(Array.from(wicElementsConfigurations.keys(), element => element.id)).toEqual([
			'_trip_before0', '_trip_label1', '_trip_second2', '_trip_after3',
		]);
		expect(wrapper.parentNode).toBeNull();
		expect(wrapper.id).toBe('wrapper$');
		expect(wrapper.hasAttribute('class')).toBe(false);
		expect(wrapper.hasAttribute('unwrap')).toBe(false);
		expect(state.preparedElements.has(wrapper)).toBe(false);
		expect(state.preparedScopeIds.has(wrapper)).toBe(false);
		expect(state.preparedIndexScopes.has(wrapper)).toBe(false);
		expect(state.sources.has('wrapper$')).toBe(false);
		expect(state.sources.has('wrapper1')).toBe(false);
		expect(errors).toEqual([]);
		expect(warnings).toEqual([]);
	});

	test('keeps forwarded arguments for configurations on promoted descendants', () => {
		document.body.innerHTML = `
			<template id="priced-label" arguments="cost" inherit="base-label" title="cost" lock="cost" with="amount: cost + 1">
			</template>
			<template id="base-label" unwrap arguments="amount;target" class="wrapper">
				<inner-label id="target" title="Cost amount" with="value: amount">
				</inner-label>
			</template>
			<template id="inner-label" arguments="value" title="value" selectable="value > 0">
				<wic-show expression="value"></wic-show>
			</template>
			<section id="trip" scope index>
				<priced-label id="wrapper" with="cost: 2; target: @label$"></priced-label>
			</section>
		`;
		const wrapper = document.getElementById('wrapper')!;
		const state = createState(true);
		const { wicElementsConfigurations } = traverseElements(document, state);

		expect(wrapper.hasAttribute('class')).toBe(false);
		expect(wrapper.hasAttribute('title')).toBe(false);
		expect(wrapper.hasAttribute('lock')).toBe(false);
		expect(state.sources.has('wrapper')).toBe(false);
		const label = document.querySelector('inner-label')!;
		expect(label.id).toBe('_trip_label0');
		expect(state.sources.get(label.id)?.element).toBe(label);
		expect(label.getAttribute('title')).toBe('Cost 2 + 1');
		const selectable = wicElementsConfigurations.get(label)?.attributes.get('selectable');
		expect(selectable?.originalValue).toBe('value > 0');
		expect(selectable?.templateArguments?.[0]?.values?.get('value')).toBe('2 + 1');
		expect(label.querySelector('wic-show')?.getAttribute('expression')).toBe('value');
		expect(errors).toEqual([]);
	});

	test('keeps an unwrapped invocation active while expanding promoted children', () => {
		document.body.innerHTML = `
			<template id="wrapped-choice" inherit="base-choice"></template>
			<template id="base-choice" unwrap>
				<nested-choice id="refused">Authored</nested-choice>
			</template>
			<template id="nested-choice"><b>Expanded</b></template>
			<section>
				<wrapped-choice id="removed"></wrapped-choice>
				<nested-choice id="independent"></nested-choice>
			</section>
		`;
		const wrapper = document.getElementById('removed')!;
		const independent = document.getElementById('independent')!;
		const state = createState(false, 1);
		const { wicElementsConfigurations } = traverseElements(document, state);

		const refused = document.getElementById('refused')!;
		expect(refused.parentElement?.localName).toBe('section');
		expect(refused.textContent).toBe('Authored');
		expect(state.sources.has('refused')).toBe(false);
		expect(state.preparedElements.has(refused)).toBe(false);
		expect(independent.querySelector('b')?.textContent).toBe('Expanded');
		expect(Array.from(wicElementsConfigurations.keys())).toEqual([independent]);
		expect(errors).toHaveLength(1);
		expect(errors[0]?.source).toBe(wrapper);
		expect(errors[0]?.reason).toBe('Template nesting limit exceeded.');
		expect(errors[0]?.details).toEqual({ templateId: 'nested-choice', limit: 1 });
	});

	test('selects attribute processors by HTML namespace and element name', () => {
		document.body.innerHTML = `
			<section id="trip" scope>
				<div id="@ordinary" wic-dynamic="id"></div>
				<wic-show id="@counter" title="@title" wic-dynamic="title" expression="0"></wic-show>
				<wic-debug id="@debug" wic-dynamic="id"></wic-debug>
				<wic-unknown id="@unknown" wic-dynamic="id"></wic-unknown>
				<svg><wic-show id="@foreign" wic-dynamic="id"></wic-show></svg>
			</section>
		`;
		const section = document.querySelector('section')!;
		const [ordinary, counter, debug, unknown, svg] = Array.from(section.children);
		const foreign = svg!.firstElementChild!;

		const { wicElementsConfigurations } = traverseElements(section, createState());

		expect(Array.from(wicElementsConfigurations.keys())).toEqual([counter!]);
		expect(ordinary!.id).toBe('_trip_ordinary');
		expect(ordinary!.hasAttribute('wic-dynamic')).toBe(false);
		expect(counter!.id).toBe('_trip_counter');
		expect(counter!.getAttribute('title')).toBe('@title');
		expect(counter!.getAttribute('wic-dynamic')).toBe('title');
		expect([debug!.id, unknown!.id, foreign.id]).toEqual(['@debug', '@unknown', '@foreign']);
		expect([debug, unknown, foreign].map(element => element!.getAttribute('wic-dynamic'))).toEqual(['id', 'id', 'id']);
		expect(errors).toEqual([]);
	});

	test('allocates IDs for fragment scopes and warns about ignored values with actual sources', () => {
		const next = nextIdNumber(document);
		const fragment = document.createDocumentFragment();
		const plain = document.createElement('p');
		const bare = document.createElement('section');
		bare.setAttribute('scope', '');
		const authored = document.createElement('aside');
		authored.id = '';
		authored.setAttribute('scope', ' \t ');
		const generated = document.createElement('aside');
		generated.setAttribute('scope', 'false');
		fragment.append(plain, bare, authored, generated);
		const state = createState(true);

		traverseElements(fragment, state);

		expect(plain.hasAttribute('id')).toBe(false);
		expect(state.preparedScopeIds.has(plain)).toBe(false);
		expect(state.preparedScopeIds.get(bare)).toBe(`section_${next}`);
		expect(state.preparedScopeIds.get(authored)).toBe('');
		expect(state.preparedScopeIds.get(generated)).toBe(`aside_${next + 1}`);
		expect([bare, authored, generated].map(element => element.id)).toEqual([`section_${next}`, '', `aside_${next + 1}`]);
		expect([bare, authored, generated].map(element => element.getAttribute('scope'))).toEqual(['', '', '']);
		expect(warnings).toEqual([{
			source: authored, attributeName: 'scope', attributeValue: ' \t ',
			reason: 'The scope attribute ignores its value.',
		}, {
			source: generated, attributeName: 'scope', attributeValue: 'false',
			reason: 'The scope attribute ignores its value.',
		}]);
		expect(warnings[0]?.source).toBe(authored);
		expect(warnings[1]?.source).toBe(generated);
		expect(errors).toEqual([]);
	});

	test('reserves removed source IDs when allocating for scopes and instances', () => {
		const next = nextIdNumber(document);
		document.body.innerHTML = `
			<template id="section_${next}"></template>
			<template id="my-choice_${next + 2}"></template>
			<template id="my-choice"></template>
			<section scope><my-choice selectable></my-choice></section>
		`;
		const state = createState();

		traverseElements(document, state);

		expect(document.querySelector('section')?.id).toBe(`section_${next + 1}`);
		expect(document.querySelector('my-choice')?.id).toBe(`my-choice_${next + 3}`);
		expect(document.querySelector('template')).toBeNull();
	});

	test.each(['lock', 'force-select', 'freeze', 'hide', 'exclusive', 'colors'])(
		'assigns an ID without validating the instance %s configuration', attribute => {
			document.body.innerHTML = `
				<template id="my-choice"></template>
				<my-choice ${attribute}="{missing}"></my-choice>
			`;
			const instance = document.querySelector('my-choice')!;

			traverseElements(document, createState());

			expect(instance.id).toMatch(/^my-choice_\d+$/);
			expect(instance.getAttribute(attribute)).toBe('{missing}');
			expect(errors).toEqual([]);
		},
	);

	test('assigns a static instance an ID for its inherited scope and substitutes descendant IDs', () => {
		const next = nextIdNumber(document);
		document.body.innerHTML = `
			<template id="my-panel" scope><my-label id="@label"></my-label></template>
			<template id="my-label"><b>Expanded</b></template>
			<my-panel></my-panel>
		`;

		traverseElements(document, createState());

		const panel = document.querySelector('my-panel')!;
		expect(panel.id).toBe(`my-panel_${next}`);
		expect(panel.hasAttribute('scope')).toBe(false);
		expect(panel.querySelector('my-label')?.id).toBe(`_my_panel_${next}_label`);
		expect(panel.querySelector('my-label > b')?.textContent).toBe('Expanded');
		expect(errors).toEqual([]);
	});

	test('uses the expanded scope identity for supplied descendants and leaves expressions for later resolution', () => {
		setTemplateMarkup(document.body, `
			<template id="my-week" scope contributions="@tokens += 1">
				<wic-show id="@display" expression="@tokens"></wic-show>
				<p? for="link"><a href="#@default">Default</a></p?>
			</template>
			<section id="year-a" scope>
				<my-week id="@week">
					<r! for="link">
						<a href="#@tokens-@@goal" wic-dynamic="href">Supplied</a>
					</r!>
				</my-week>
			</section>
		`);
		const state = createState();
		const { wicElementsConfigurations } = traverseElements(document, state);
		const section = document.querySelector('section')!;
		const week = document.querySelector('my-week')!;
		const counter = week.querySelector('wic-show')!;
		const link = week.querySelector('a')!;

		expect(week.id).toBe('_year_a_week');
		expect(state.preparedScopeIds.get(week)).toBe(week.id);
		expect(counter.id).toBe('__year_a_week_display');
		expect(link.getAttribute('href')).toBe('#__year_a_week_tokens-_year_a_goal');
		expect([section, week].every(element => !element.hasAttribute('scope'))).toBe(true);
		expect(link.hasAttribute('wic-dynamic')).toBe(false);
		expect(wicElementsConfigurations.get(week)?.attributes.get('contributions')?.resolvedValue).toBe('@tokens += 1');
		expect(wicElementsConfigurations.get(counter)?.attributes.get('expression')?.resolvedValue).toBe('@tokens');
		expect(Array.from(wicElementsConfigurations.keys())).toEqual([week, counter]);
		expect(state.sources.get(week.id)).toBe(wicElementsConfigurations.get(week));
		expect(state.sources.get(counter.id)).toBe(wicElementsConfigurations.get(counter));
		expect(errors).toEqual([]);
	});

	test('preserves the captured parent source when a descendant visit edits its DOM attributes', () => {
		document.body.innerHTML = `
			<template id="my-choice" contributions="gold += 1">
				<section scope="ignored"><wic-clipboard id="rules"></wic-clipboard><wic-reset></wic-reset></section>
			</template>
			<my-choice id="rope"></my-choice>
		`;
		const choice = document.querySelector('my-choice')!;
		warnSpy.mockImplementation(() => {
			choice.id = 'edited';
			choice.setAttribute('contributions', 'gold += 99');
		});
		const state = createState();
		const { wicElementsConfigurations } = traverseElements(choice, state);
		const clipboard = state.sources.get('rules')!.element;
		const reset = choice.querySelector('wic-reset')!;
		const instance = wicElementsConfigurations.get(choice)!;

		expect(warnSpy).toHaveBeenCalledTimes(1);
		expect(choice.id).toBe('edited');
		expect(choice.getAttribute('contributions')).toBe('gold += 99');
		expect(instance.attributes.get('contributions')?.originalValue).toBe('gold += 1');
		expect(Array.from(wicElementsConfigurations.values(), ({ element, id, receiver }) =>
			[element, id, receiver])).toEqual([
			[choice, 'rope', true],
			[clipboard, 'rules', false],
			[reset, null, true],
		]);
		expect(clipboard.isConnected).toBe(false);
		expect(wicElementsConfigurations.get(reset)?.attributes.size).toBe(0);
		expect(state.sources.get('rope')).toBe(instance);
		expect(state.sources.get('rules')).toBe(wicElementsConfigurations.get(clipboard));
		expect(state.sources.has('edited')).toBe(false);
		expect(errors).toEqual([]);
	});

	test('uses saved scope IDs along the actual ancestor chain on a later traversal', () => {
		document.body.innerHTML = `
			<template id="my-choice"><p>Saved</p></template>
			<section id="first-year" scope>
				<article id="saved-week" scope><my-choice id="@original"></my-choice></article>
			</section>
			<aside id="second-year" scope></aside>
		`;
		const state = createState();
		traverseElements(document, state);
		const original = document.querySelector('my-choice')!;
		const paragraph = original.firstElementChild;
		const inner = document.querySelector('article')!;
		const destination = document.querySelector('aside')!;
		inner.id = 'edited-week';
		destination.id = 'edited-year';
		destination.append(inner);
		const later = document.createElement('my-choice');
		later.id = '@later-@@year';
		inner.append(later);

		const { wicElementsConfigurations } = traverseElements(inner, state);

		expect(later.id).toBe('_saved_week_later-_second_year_year');
		expect(Array.from(wicElementsConfigurations.keys())).toEqual([later]);
		expect(original.id).toBe('_saved_week_original');
		expect(original.firstElementChild).toBe(paragraph);
		expect(errors).toEqual([]);
	});

	test('counts an authored empty scope ID as a level when visiting descendants', () => {
		document.body.innerHTML = `
			<aside id="" scope><a href="#@tokens-@@missing" wic-dynamic="href">Link</a></aside>
		`;
		const state = createState();
		traverseElements(document, state);
		const link = document.querySelector('a')!;

		expect(link.getAttribute('href')).toBe('#__tokens-__missing');
		expect(errors).toHaveLength(1);
		expect(errors[0]?.source).toBe(link);
		expect(errors[0]?.offendingPart).toBe('@@');
		expect(errors[0]?.details).toEqual({ requestedDepth: 2, availableDepth: 1 });
	});

	test('forwards content through multiple levels of template expansion', () => {
		// Each level resolves its own original placeholder before its nested instances read their sources.
		setTemplateMarkup(document.body, `
			<template id="my-day">
				<my-group>
					<r! for="heading"><p? for="first-title">Rope</p?></r!>
				</my-group>
			</template>
			<template id="my-group">
				<my-choice>
					<r! for="title"><p? for="heading">Group default</p?></r!>
				</my-choice>
				<my-choice>
					<r! for="title"><p? for="heading">Other default</p?></r!>
				</my-choice>
			</template>
			<template id="my-choice" selectable="true">
				<h2><p? for="title">Untitled</p?></h2>
			</template>
			<my-day>
				<r! for="first-title"><b>Tent</b></r!>
			</my-day>
		`);
		const state = createState();
		const records = traverseElements(document, state).wicElementsConfigurations;
		const choices = Array.from(document.querySelectorAll('my-choice'));

		// Records follow the surviving parent-before-child hierarchy and preserve inherited configuration presence.
		expect(Array.from(records.keys(), element => element.localName)).toEqual([
			'my-day', 'my-group', 'my-choice', 'my-choice',
		]);
		expect(choices.map(choice => records.get(choice))).toMatchObject([
			{ kind: 'instance', selectablePresent: true }, { kind: 'instance', selectablePresent: true },
		]);
		expect(document.querySelector('my-day')?.hasAttribute('id')).toBe(false);
		expect(document.querySelector('my-group')?.hasAttribute('id')).toBe(false);
		expect(choices.every(choice => choice.hasAttribute('id'))).toBe(true);
		expect(choices.map(choice => choice.querySelector('h2 b')?.textContent)).toEqual(['Tent', 'Tent']);
		expect(templateElements(document, 'r!')).toHaveLength(0);
		expect(templateElements(document, 'p?')).toHaveLength(0);
		expect(errors).toEqual([]);
	});

	test('expands instances introduced by supplied content after the parent discards its authored branches', () => {
		// A supplied instance survives, while a nested invocation in an unused source must disappear untouched.
		setTemplateMarkup(document.body, `
			<template id="my-panel">
				<main>
					<p? for="body"><discarded-choice></discarded-choice></p?>
				</main>
			</template>
			<template id="my-choice">
				<h2><p? for="title">Default</p?></h2>
			</template>
			<template id="discarded-choice"><discarded-choice></discarded-choice></template>
			<my-panel>
				<r! for="body">
					<section>
						<my-choice>
							<r! for="title"><b>Supplied</b></r!>
						</my-choice>
					</section>
				</r!>
				<r! for="unused">
					<discarded-choice scope wic-dynamic="title" title="@untouched"></discarded-choice>
				</r!>
			</my-panel>
		`);
		const state = createState();
		const unused = Array.from(document.querySelector('my-panel')!.children)
			.find(child => child.localName === 'r!' && child.getAttribute('for') === 'unused')!;
		const discarded = unused.querySelector(':scope > discarded-choice')!;
		const records = traverseElements(document, state).wicElementsConfigurations;

		// Only content reached after parent resolution receives records.
		expect(Array.from(records.keys(), element => element.localName)).toEqual(['my-panel', 'my-choice']);
		expect(document.querySelector('my-panel main my-choice h2 b')?.textContent).toBe('Supplied');
		expect(document.querySelector('discarded-choice')).toBeNull();
		expect(discarded.hasAttribute('id')).toBe(false);
		expect(discarded.getAttribute('scope')).toBe('');
		expect(discarded.getAttribute('wic-dynamic')).toBe('title');
		expect(discarded.getAttribute('title')).toBe('@untouched');
		expect(errors).toEqual([]);
	});

	test('leaves native template content inert and skips provided elements in discarded defaults', () => {
		setTemplateMarkup(document.body, `
			<template id="my-panel">
				<template id="late-choice" scope>
					<wic-show id="@inert" expression="@tokens" scope></wic-show>
					<my-panel></my-panel>
				</template>
				<late-choice>Authored content</late-choice>
				<p? for="body">
					<wic-show id="@discarded" scope></wic-show>
				</p?>
			</template>
			<my-panel><r! for="body"><wic-reset></wic-reset></r!></my-panel>
		`);
		const state = createState();
		const { wicElementsConfigurations } = traverseElements(document, state);
		const panel = document.querySelector('my-panel')!;
		const inert = panel.querySelector('template')!;
		const counter = inert.content.querySelector('wic-show')!;
		const late = panel.querySelector('late-choice')!;
		const reset = panel.querySelector('wic-reset')!;

		expect(Array.from(wicElementsConfigurations.keys())).toEqual([panel, reset]);
		expect(wicElementsConfigurations.get(panel)?.kind).toBe('instance');
		expect(wicElementsConfigurations.get(reset)?.kind).toBe('reset');
		expect(inert.getAttribute('scope')).toBe('');
		expect(counter.id).toBe('@inert');
		expect(counter.getAttribute('scope')).toBe('');
		expect(inert.content.querySelector('my-panel')?.hasAttribute('id')).toBe(false);
		expect(late.textContent).toBe('Authored content');
		expect(late.hasAttribute('id')).toBe(false);
		expect(panel.querySelector('wic-show')).toBeNull();
		expect(errors).toEqual([]);
	});

	test('refuses a replacement-introduced invocation before preparing any of its subtree', () => {
		setTemplateMarkup(document.body, `
			<template id="my-panel"><p? for="body"></p?></template>
			<template id="Child-Choice" selectable="true"><p>Expanded</p></template>
			<my-panel>
				<r! for="body">
					<child-choice scope contributions="@tokens += 1">
						<wic-show id="@display" expression="@tokens"></wic-show>
						<a href="#@tokens" wic-dynamic="href">Untouched</a>
					</child-choice>
				</r!>
			</my-panel>
			<child-choice></child-choice>
		`);
		const state = createState(false, 1);
		const { wicElementsConfigurations } = traverseElements(document, state);
		const panel = document.querySelector('my-panel')!;
		const refused = panel.querySelector('child-choice')!;
		const sibling = document.querySelector('body > child-choice')!;

		expect(Array.from(wicElementsConfigurations.keys())).toEqual([panel, sibling]);
		expect(refused.hasAttribute('id')).toBe(false);
		expect(refused.hasAttribute('selectable')).toBe(false);
		expect(refused.getAttribute('scope')).toBe('');
		expect(refused.querySelector('wic-show')?.id).toBe('@display');
		expect(refused.querySelector('a')?.getAttribute('wic-dynamic')).toBe('href');
		expect(sibling.querySelector('p')?.textContent).toBe('Expanded');
		expect(errors).toEqual([{
			source: panel,
			reason: 'Template nesting limit exceeded.',
			details: { templateId: 'Child-Choice', limit: 1 },
		}]);
		expect(errors[0]?.source).toBe(panel);
	});

	test.each([false, true])('terminates same-template defaults with a forwarded replacement list = %j', supplied => {
		// The original default invokes the same template with a replacement that terminates its own default.
		setTemplateMarkup(document.body, `
			<template id="list-choice">
				<p? for="body">
					<list-choice>
						<r! for="body">
							<p? for="rest"><b>Default end</b></p?>
						</r!>
					</list-choice>
				</p?>
			</template>
			<list-choice></list-choice>
		`);
		const root = document.querySelector('list-choice')!;
		if (supplied) {
			setTemplateMarkup(root, `
				<r! for="rest">
					<list-choice>
						<r! for="body"><i>Forwarded end</i></r!>
					</list-choice>
				</r!>
			`);
		}
		const state = createState();
		const records = traverseElements(root, state).wicElementsConfigurations;

		// Forwarded replacements terminate the recursive default after the expected finite nesting.
		expect(records.size).toBe(supplied ? 3 : 2);
		expect(Array.from(records.keys()).every(element => element.localName === 'list-choice')).toBe(true);
		expect(root.querySelector(supplied ? 'i' : 'b')?.textContent).toBe(supplied ? 'Forwarded end' : 'Default end');
		expect(templateElements(root, 'p?')).toHaveLength(0);
		expect(templateElements(root, 'r!')).toHaveLength(0);
		expect(errors).toEqual([]);
	});
});
