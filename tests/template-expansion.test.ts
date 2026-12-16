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
		{ name: 'no behavior', defaults: '', attributes: '', selectable: false, contributions: false },
		{ name: 'incomplete template lock', defaults: 'lock="("', attributes: '', selectable: false, contributions: false },
		{
			name: 'incomplete template selectable',
			defaults: 'selectable="("', attributes: '', selectable: true, contributions: false,
		},
		{ name: 'bare template selectable', defaults: 'selectable', attributes: '', selectable: true, contributions: false },
		{
			name: 'incomplete instance selectable',
			defaults: '', attributes: 'selectable="("', selectable: true, contributions: false,
		},
		{ name: 'empty instance contributions', defaults: '', attributes: 'contributions=""', selectable: false, contributions: true },
		{
			name: 'template contributions and instance selectable',
			defaults: 'contributions="invalid expression"', attributes: 'selectable=""', selectable: true, contributions: true,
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

		if (scenario.defaults || scenario.attributes) {
			expect(instance.id).toMatch(/^my-choice_\d+$/);
		} else expect(instance.hasAttribute('id')).toBe(false);

		// Both removals and later additions leave the lifetime configuration presence unchanged.
		instance.removeAttribute('selectable');
		instance.removeAttribute('contributions');
		expect(record.selectablePresent).toBe(scenario.selectable);
		expect(record.contributionsPresent).toBe(scenario.contributions);
		instance.setAttribute('selectable', 'later');
		instance.setAttribute('contributions', 'later');
		expect(record.selectablePresent).toBe(scenario.selectable);
		expect(record.contributionsPresent).toBe(scenario.contributions);
		expect(record.template).toBe(saved);
	});

	test('keeps arguments local and substitutes only defaults and cloned attribute values', () => {
		document.body.innerHTML = `
			<template id="tag-choice" arguments="Name;name;names;cost" title="Name, name, names" data-cost="cost">
				<p data-name="Name" data-cost="cost">Name <placeholder for="name">name</placeholder></p>
			</template>
			<tag-choice id="name" data-cost="cost">
				<arguments name="first" cost="1"></arguments>
				<arguments NAME="John" names="name" cost="" extra="ignored"></arguments>
				<div><arguments name="nested"></arguments></div>
				<replacement for="name"><i title="name">name</i></replacement>
			</tag-choice>
			<tag-choice title=""><arguments name="second" cost="2"></arguments></tag-choice>
			<tag-choice></tag-choice>
		`;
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
		expect(first!.getAttribute('title')).toBe('John, John, name');
		expect(first!.querySelector('p')?.getAttribute('data-name')).toBe('John');
		expect(first!.querySelector('p')?.getAttribute('data-cost')).toBe('');
		expect(first!.querySelector('i')?.getAttribute('title')).toBe('John');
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

	test('applies defaults with each declaration’s incoming values and forwards surviving inputs', () => {
		document.body.innerHTML = `
			<template id="half-price" inherit="middle-choice" arguments="price;kind;note"
				data-original-price="price" class="kind" title="note">
				<arguments price="price / 3" note="earlier"></arguments>
				<placeholder for="discount"><arguments price="price / 2" note=""></arguments></placeholder>
				<div><arguments price="nested"></arguments></div>
				<replacement for="label"><em data-kind="kind" data-price="price"></em></replacement>
			</template>
			<template id="middle-choice" inherit="base-choice" data-literal="price" $></template>
			<template id="base-choice" arguments="price;note;kind;unit" class="base" title="base"
				selectable="gold >= price" hide="soldOut" data-price="price" data-info="kind|note|unit">
				<placeholder for="label"></placeholder>
			</template>
			<half-price>
				<arguments price="10" kind="rope" unit="m"></arguments>
			</half-price>
			<half-price selectable="" class="">
				<arguments price="20" kind="silk" unit="yd" note="initial"></arguments>
				<replacement for="discount"><arguments price="price / 4" note="later"></arguments></replacement>
			</half-price>
		`;
		const saved = discoverTemplates(document).get('half-price')!;
		const [first, second] = Array.from(document.querySelectorAll('half-price'));
		const record = expandInstance(first!, saved);
		expandInstance(second!, saved);

		// An empty default blocks the base, and the intermediate declaration forwards arguments without using them.
		expect(first!.getAttribute('title')).toBe('');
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
		expect(second!.getAttribute('data-price')).toBe('20 / 4');
		expect(second!.getAttribute('data-info')).toBe('silk|later|yd');
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('uses only direct sources, takes the last duplicate, and distinguishes missing from empty for', () => {
		// Nested sources and a source without for must not compete with direct named or empty-name sources.
		document.body.innerHTML = `
			<template id="my-choice">
				<h2><placeholder for="title">Title default</placeholder></h2>
				<p><placeholder for="nested">Nested default</placeholder></p>
				<footer><placeholder for="">Empty default</placeholder></footer>
				<aside><placeholder for="empty-content">Content default</placeholder></aside>
			</template>
			<my-choice>
				<replacement for="title">First</replacement>
				<div><replacement for="nested">Not a direct source</replacement></div>
				<replacement for="title">Last</replacement>
				<div><replacement for="title">Nested last</replacement></div>
				<replacement for="">Empty name</replacement>
				<replacement for="empty-content"></replacement>
				<replacement>Missing name</replacement>
			</my-choice>
		`;
		const saved = discoverTemplates(document).get('my-choice')!;
		const instance = document.querySelector('my-choice')!;
		expandInstance(instance, saved);

		// Source wrappers and unused authored content are replaced by resolved template content.
		expect(instance.querySelector('h2')?.textContent).toBe('Last');
		expect(instance.querySelector('p')?.textContent).toBe('Nested default');
		expect(instance.querySelector('footer')?.textContent).toBe('Empty name');
		expect(instance.querySelector('aside')?.textContent).toBe('');
		expect(instance.querySelector('replacement')).toBeNull();
		expect(instance.querySelector('placeholder')).toBeNull();
	});

	test('deep-copies one source independently into repeated placeholders with distinct defaults', () => {
		// The same saved definition supports both different defaults and a shared supplied source.
		document.body.innerHTML = `
			<template id="my-choice">
				<header>
					<placeholder for="title"><b>First default</b></placeholder>
				</header>
				<footer>
					<placeholder for="title"><i>Second default</i></placeholder>
				</footer>
			</template>
			<my-choice></my-choice>
			<my-choice>
				<replacement for="title">
					Before <span data-note="original"><b>Tent</b></span>
				</replacement>
			</my-choice>
		`;
		const saved = discoverTemplates(document).get('my-choice')!;
		const [defaults, supplied] = Array.from(document.querySelectorAll('my-choice'));
		const source = supplied!.querySelector('replacement')!;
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
		expect(defaults!.querySelector('placeholder')).toBeNull();
	});

	test('preserves an ignored missing-for placeholder and its own content', () => {
		// Missing for is not equivalent to the valid empty name.
		document.body.innerHTML = `
			<template id="my-choice">
				<placeholder class="ignored"><b>Retained</b></placeholder>
			</template>
			<my-choice>
				<replacement for="">Empty source</replacement>
				<replacement>Missing source</replacement>
			</my-choice>
		`;
		const saved = discoverTemplates(document).get('my-choice')!;
		const instance = document.querySelector('my-choice')!;
		expandInstance(instance, saved);

		// Ignoring the placeholder retains its wrapper rather than promoting or replacing its children.
		expect(instance.querySelector('placeholder')?.getAttribute('class')).toBe('ignored');
		expect(instance.querySelector('placeholder b')?.textContent).toBe('Retained');
	});

	test('resolves promoted original defaults and leaves discarded default branches absent', () => {
		// One outer default survives while another is replaced before its nested placeholder matters.
		document.body.innerHTML = `
			<template id="my-choice">
				<section>
					<placeholder for="outer">
						<b>Before</b>
						<placeholder for="inner">Inner default</placeholder>
					</placeholder>
				</section>
				<article>
					<placeholder for="discard">
						<discarded-choice></discarded-choice>
						<placeholder for="inner">Discarded default</placeholder>
					</placeholder>
				</article>
			</template>
			<my-choice>
				<replacement for="inner"><em>Promoted</em></replacement>
				<replacement for="discard"><strong>Replacement</strong></replacement>
			</my-choice>
		`;
		const saved = discoverTemplates(document).get('my-choice')!;
		const instance = document.querySelector('my-choice')!;
		expandInstance(instance, saved);

		// Surviving original descendants resolve, while no discarded node reappears in the result.
		expect(instance.querySelector('section b')?.textContent).toBe('Before');
		expect(instance.querySelector('section em')?.textContent).toBe('Promoted');
		expect(instance.querySelector('article strong')?.textContent).toBe('Replacement');
		expect(instance.querySelector('article em')).toBeNull();
		expect(instance.querySelector('discarded-choice')).toBeNull();
		expect(instance.querySelector('placeholder')).toBeNull();
	});

	test.each([
		{ name: 'title', extra: '<replacement for="title">Tent</replacement>' },
		{ name: 'title', extra: '' },
		{ name: 'body', extra: '' },
	])('preserves supplied $name placeholders with extra sources = $extra', scenario => {
		// Supplied placeholder markup is content, including a placeholder matching its own source name.
		document.body.innerHTML = `
			<template id="my-choice">
				<main><placeholder for="body">Default body</placeholder></main>
			</template>
			<my-choice>
				<replacement for="body">
					<placeholder for="${scenario.name}"><b>Fallback title</b></placeholder>
				</replacement>
				${scenario.extra}
			</my-choice>
		`;
		const saved = discoverTemplates(document).get('my-choice')!;
		const instance = document.querySelector('my-choice')!;
		expandInstance(instance, saved);
		const placeholder = instance.querySelector('main > placeholder')!;

		// Inserted placeholders survive even when a matching direct replacement could otherwise replace them.
		expect(placeholder.getAttribute('for')).toBe(scenario.name);
		expect(placeholder.querySelector('b')?.textContent).toBe('Fallback title');
		expect(instance.querySelectorAll('placeholder')).toHaveLength(1);
	});

	test('forwards parent content inside a nested replacement while keeping the nested instance unexpanded', () => {
		// Original placeholders inside a nested replacement still belong to the current parent scope.
		document.body.innerHTML = `
			<template id="my-day">
				<my-choice>
					<replacement for="title"><placeholder for="first-title">Rope</placeholder></replacement>
				</my-choice>
			</template>
			<template id="my-choice" selectable>
				<h2><placeholder for="title">Untitled</placeholder></h2>
			</template>
			<my-day>
				<replacement for="first-title"><b>Tent</b></replacement>
			</my-day>
		`;
		const templates = discoverTemplates(document);
		const instance = document.querySelector('my-day')!;
		expandInstance(instance, templates.get('my-day')!);
		const nested = instance.querySelector('my-choice')!;

		// This helper prepares the next scope's source without applying its template or configuration.
		expect(nested.querySelector('replacement[for="title"] > b')?.textContent).toBe('Tent');
		expect(nested.querySelector('placeholder')).toBeNull();
		expect(nested.querySelector('h2')).toBeNull();
		expect(nested.hasAttribute('selectable')).toBe(false);
		expect(nested.hasAttribute('id')).toBe(false);
	});

	test('forwards replacements through specializations and promotes the last direct source', () => {
		document.body.innerHTML = `
			<template id="named-choice" inherit="Middle-Choice" class="">
				<replacement for="name">
					<placeholder for="salutation">Mr.</placeholder> <placeholder for="name"></placeholder>
				</replacement>
			</template>
			<template id="Middle-Choice" inherit="Base-Choice" title="Middle choice">
				<replacement for="name"><strong><placeholder for="name">Unnamed</placeholder></strong></replacement>
				<replacement for="note">Earlier direct source</replacement>
				<placeholder for="note-source"><replacement for="note">Default note</replacement></placeholder>
				<div><replacement for="note">Nested source</replacement></div>
			</template>
			<template id="Base-Choice" class="base" title="Base choice" data-source="base">
				<h2><placeholder for="name">Base name</placeholder></h2>
				<p><placeholder for="value">Base value</placeholder></p>
				<aside><placeholder for="note">Base note</placeholder></aside>
			</template>
			<named-choice>
				<replacement for="salutation">Dr.</replacement><replacement for="name">Bob</replacement>
				<replacement for="value">10</replacement><replacement for="note">Instance note</replacement>
			</named-choice>
			<named-choice title="">
				<replacement for="name">Rope</replacement>
				<replacement for="note-source"><replacement for="note"></replacement></replacement>
				<replacement for="note">Instance note</replacement>
			</named-choice>
		`;
		const saved = discoverTemplates(document).get('named-choice')!;
		const [fallback, overridden] = Array.from(document.querySelectorAll('named-choice'));
		expandInstance(fallback!, saved);
		expandInstance(overridden!, saved);

		// Each specialization forwards untouched inputs and supplies its surviving direct replacements.
		expect(fallback!.querySelector('h2 strong')?.textContent?.trim()).toBe('Dr. Bob');
		expect(fallback!.querySelector('p')?.textContent).toBe('10');
		expect(fallback!.querySelector('aside')?.textContent).toBe('Default note');
		expect(overridden!.querySelector('h2 strong')?.textContent?.trim()).toBe('Mr. Rope');
		expect(overridden!.querySelector('aside')?.textContent).toBe('');
		expect(fallback!.querySelector('replacement, placeholder')).toBeNull();
		expect(fallback!.getAttribute('title')).toBe('Middle choice');
		expect(fallback!.getAttribute('class')).toBe('');
		expect(fallback!.getAttribute('data-source')).toBe('base');
		expect(fallback!.hasAttribute('inherit')).toBe(false);
		expect(overridden!.getAttribute('title')).toBe('');
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('copies native template content without resolving its inert placeholders or nested instances', () => {
		// Both saved defaults and supplied content can carry native template boundaries.
		document.body.innerHTML = `
			<template id="my-choice">
				<template data-kind="default">
					<placeholder for="title"><b>Inert default</b></placeholder>
					<inner-choice></inner-choice>
				</template>
				<placeholder for="body">Default body</placeholder>
			</template>
			<my-choice>
				<replacement for="title">Tent</replacement>
				<replacement for="body">
					<template data-kind="supplied">
						<placeholder for="title">Inert supplied</placeholder>
					</template>
				</replacement>
			</my-choice>
		`;
		const saved = discoverTemplates(document).get('my-choice')!;
		const instance = document.querySelector('my-choice')!;
		const sourceTemplate = instance.querySelector('template')!;
		expandInstance(instance, saved);
		const defaultTemplate = instance.querySelector<HTMLTemplateElement>('template[data-kind="default"]')!;
		const suppliedTemplate = instance.querySelector<HTMLTemplateElement>('template[data-kind="supplied"]')!;

		// Native template fragments keep their original wrappers and remain independent copies.
		expect(defaultTemplate.content.querySelector('placeholder b')?.textContent).toBe('Inert default');
		expect(defaultTemplate.content.querySelector('inner-choice')?.hasAttribute('id')).toBe(false);
		expect(suppliedTemplate.content.querySelector('placeholder')?.textContent).toBe('Inert supplied');
		suppliedTemplate.content.querySelector('placeholder')!.textContent = 'Changed';
		expect(sourceTemplate.content.querySelector('placeholder')?.textContent).toBe('Inert supplied');
		expect(instance.querySelector('placeholder')).toBeNull();
	});

	test('keeps saved attributes and unexpanded content reusable across separate instances', () => {
		// Save once, then remove the declaration so all expansions must use the retained definition.
		document.body.innerHTML = `
			<template id="my-choice" class="default">
				<h2>
					<placeholder for="title"><b>Default</b></placeholder>
				</h2>
			</template>
			<my-choice>
				<replacement for="title"><i>First</i></replacement>
			</my-choice>
			<my-choice>
				<replacement for="title"><i>Second</i></replacement>
			</my-choice>
			<my-choice></my-choice>
		`;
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
		expect(saved.cloneContent().querySelector('placeholder[for="title"] b')?.textContent).toBe('Default');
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
		initializeWicState(discoverTemplates(document), keepConfigurations, nestingLimit);
		return getWicState();
	}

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
			<template id="inherited-group" inherit="numbered-group" arguments="offset">
				<arguments start="offset"></arguments>
			</template>
			<template id="fixed-group" inherit="numbered-group" index=" 005 "></template>
			<section index="12">
				<inherited-group id="inherited$" $><arguments offset="$"></arguments></inherited-group>
				<inherited-group id="empty$" index $><arguments offset="17"></arguments></inherited-group>
				<fixed-group id="fixed$" $><arguments start="19"></arguments></fixed-group>
				<numbered-group id="missing$"></numbered-group>
				<numbered-group id="explicit$" index="3"><arguments start="99"></arguments></numbered-group>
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
		document.body.innerHTML = [
			'<template id="named-label" inherit="base-label" class="wrapper-default"></template>',
			'<template id="base-label" unwrap>start<!--between-->',
			'<label-choice id="@label$" $><replacement for="text"><placeholder for="text">Default</placeholder></replacement>',
			'</label-choice><wic-show id="@second$" expression="2" $></wic-show>end</template>',
			'<template id="label-choice"><b><placeholder for="text">Unnamed</placeholder></b></template>',
			'<section id="trip" scope index><wic-show id="@before$" expression="1" $></wic-show>',
			'<named-label id="wrapper$" scope="ignored" index="ignored" $="ignored" lock="(">',
			'<replacement for="text">Rope</replacement></named-label>',
			'<wic-show id="@after$" expression="3" $></wic-show></section>',
		].join('');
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
			<template id="priced-label" arguments="cost" inherit="base-label" title="cost" lock="cost">
				<arguments amount="cost + 1"></arguments>
			</template>
			<template id="base-label" unwrap arguments="amount;target" class="wrapper">
				<inner-label id="target" title="Cost amount">
					<arguments value="amount"></arguments>
				</inner-label>
			</template>
			<template id="inner-label" arguments="value" title="value" selectable="value > 0">
				<wic-show expression="value"></wic-show>
			</template>
			<section id="trip" scope index>
				<priced-label id="wrapper"><arguments cost="2" target="@label$"></arguments></priced-label>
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
				<my-choice ${attribute}="copy(missing)"></my-choice>
			`;
			const instance = document.querySelector('my-choice')!;

			traverseElements(document, createState());

			expect(instance.id).toMatch(/^my-choice_\d+$/);
			expect(instance.getAttribute(attribute)).toBe('copy(missing)');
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
		document.body.innerHTML = `
			<template id="my-week" scope contributions="@tokens += 1">
				<wic-show id="@display" expression="@tokens"></wic-show>
				<placeholder for="link"><a href="#@default">Default</a></placeholder>
			</template>
			<section id="year-a" scope>
				<my-week id="@week">
					<replacement for="link">
						<a href="#@tokens-@@goal" wic-dynamic="href">Supplied</a>
					</replacement>
				</my-week>
			</section>
		`;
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
		document.body.innerHTML = `
			<template id="my-day">
				<my-group>
					<replacement for="heading"><placeholder for="first-title">Rope</placeholder></replacement>
				</my-group>
			</template>
			<template id="my-group">
				<my-choice>
					<replacement for="title"><placeholder for="heading">Group default</placeholder></replacement>
				</my-choice>
				<my-choice>
					<replacement for="title"><placeholder for="heading">Other default</placeholder></replacement>
				</my-choice>
			</template>
			<template id="my-choice" selectable="true">
				<h2><placeholder for="title">Untitled</placeholder></h2>
			</template>
			<my-day>
				<replacement for="first-title"><b>Tent</b></replacement>
			</my-day>
		`;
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
		expect(document.querySelector('replacement, placeholder')).toBeNull();
		expect(errors).toEqual([]);
	});

	test('expands instances introduced by supplied content after the parent discards its authored branches', () => {
		// A supplied instance survives, while a nested invocation in an unused source must disappear untouched.
		document.body.innerHTML = `
			<template id="my-panel">
				<main>
					<placeholder for="body"><discarded-choice></discarded-choice></placeholder>
				</main>
			</template>
			<template id="my-choice">
				<h2><placeholder for="title">Default</placeholder></h2>
			</template>
			<template id="discarded-choice"><discarded-choice></discarded-choice></template>
			<my-panel>
				<replacement for="body">
					<section>
						<my-choice>
							<replacement for="title"><b>Supplied</b></replacement>
						</my-choice>
					</section>
				</replacement>
				<replacement for="unused">
					<discarded-choice scope wic-dynamic="title" title="@untouched"></discarded-choice>
				</replacement>
			</my-panel>
		`;
		const state = createState();
		const discarded = document.querySelector('my-panel > replacement[for="unused"] > discarded-choice')!;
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
		document.body.innerHTML = `
			<template id="my-panel">
				<template id="late-choice" scope>
					<wic-show id="@inert" expression="@tokens" scope></wic-show>
					<my-panel></my-panel>
				</template>
				<late-choice>Authored content</late-choice>
				<placeholder for="body">
					<wic-show id="@discarded" scope></wic-show>
				</placeholder>
			</template>
			<my-panel><replacement for="body"><wic-reset></wic-reset></replacement></my-panel>
		`;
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
		document.body.innerHTML = `
			<template id="my-panel"><placeholder for="body"></placeholder></template>
			<template id="Child-Choice" selectable="true"><p>Expanded</p></template>
			<my-panel>
				<replacement for="body">
					<child-choice scope contributions="@tokens += 1">
						<wic-show id="@display" expression="@tokens"></wic-show>
						<a href="#@tokens" wic-dynamic="href">Untouched</a>
					</child-choice>
				</replacement>
			</my-panel>
			<child-choice></child-choice>
		`;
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
		document.body.innerHTML = `
			<template id="list-choice">
				<placeholder for="body">
					<list-choice>
						<replacement for="body">
							<placeholder for="rest"><b>Default end</b></placeholder>
						</replacement>
					</list-choice>
				</placeholder>
			</template>
			<list-choice></list-choice>
		`;
		const root = document.querySelector('list-choice')!;
		if (supplied) {
			root.innerHTML = `
				<replacement for="rest">
					<list-choice>
						<replacement for="body"><i>Forwarded end</i></replacement>
					</list-choice>
				</replacement>
			`;
		}
		const state = createState();
		const records = traverseElements(root, state).wicElementsConfigurations;

		// Forwarded replacements terminate the recursive default after the expected finite nesting.
		expect(records.size).toBe(supplied ? 3 : 2);
		expect(Array.from(records.keys()).every(element => element.localName === 'list-choice')).toBe(true);
		expect(root.querySelector(supplied ? 'i' : 'b')?.textContent).toBe(supplied ? 'Forwarded end' : 'Default end');
		expect(root.querySelector('placeholder, replacement')).toBeNull();
		expect(errors).toEqual([]);
	});
});
