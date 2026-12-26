import { setTemplateMarkup } from './fixtures/template-markup.ts';
import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { flush } from '@solidjs/signals';
import { Window } from 'happy-dom';
import { initializeClicks } from '../src/clicks.ts';
import { diagnostics } from '../src/diagnostics.ts';
import { initializeElements } from '../src/elements-initialization.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import { getWicState, initializeWicState } from '../src/wic-state.ts';

describe('initializeElements', () => {
	let window: Window;
	let document: Document;
	let errorSpy: Mock<typeof diagnostics.error>;
	let warnSpy: Mock<typeof diagnostics.warn>;

	beforeEach(() => {
		window = new Window();
		document = window.document as unknown as Document;
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(() => {});
		warnSpy = spyOn(diagnostics, 'warn').mockImplementation(() => {});
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		warnSpy.mockRestore();
		await window.happyDOM.close();
	});

	test.each([false, true])('publishes configurations with keepConfigurations=%j', keepConfigurations => {
		document.body.innerHTML = `
			<template id="my-choice"></template>
			<section id="trip" scope>
				<my-choice id="choice" hide="{rules:expression-cost}"
					lock="[1]" selectable="" contributions="invalid += [1]"></my-choice>
				<wic-clipboard id="rules" scope expression-cost="@cost + 2" expression-bad="[1]">
					<p id="@notes" wic-dynamic="id">Rule notes</p>
					<my-choice id="discarded-choice" lock="[1]"></my-choice>
				</wic-clipboard>
				<wic-show expression="@cost"></wic-show>
			</section>
		`;
		initializeWicState(discoverTemplates(document, keepConfigurations), keepConfigurations);
		const section = document.querySelector('section')!;
		const choice = document.getElementById('choice')!;
		const clipboard = document.querySelector<HTMLElement>('wic-clipboard')!;
		const notes = clipboard.querySelector('p')!;
		const discardedChoice = clipboard.querySelector('my-choice')!;
		const counter = document.querySelector('wic-show')!;

		const { wicElementsConfigurations, wicElementsWithTargets } = initializeElements(document);

		const instance = wicElementsConfigurations.get(choice)!;
		const source = wicElementsConfigurations.get(clipboard)!.attributes;
		expect(wicElementsWithTargets.size).toBe(0);
		expect(instance.attributes.get('hide')).toMatchObject({
			originalValue: '{rules:expression-cost}', resolvedValue: '_trip_cost + 2',
		});
		expect(instance.attributes.get('lock')?.resolved).toBeNull();
		expect(instance.attributes.get('selectable')?.resolved).toBeNull();
		expect(instance.attributes.get('contributions')?.resolvedValue).toBe('');
		expect(source.get('expression-cost')).toMatchObject({
			originalValue: '@cost + 2', resolvedValue: '@cost + 2',
		});
		expect(source.get('expression-bad')?.originalValue).toBe('[1]');
		expect(wicElementsConfigurations.get(counter)?.attributes.get('expression')?.resolvedValue).toBe('_trip_cost');

		// Publication distinguishes accepted receivers, reusable definitions, and rejected scalars.
		expect(choice.getAttribute('hide')).toBe(keepConfigurations ? '_trip_cost + 2' : null);
		expect(choice.getAttribute('lock')).toBeNull();
		expect(choice.getAttribute('selectable')).toBe(keepConfigurations ? '' : null);
		expect(choice.getAttribute('contributions')).toBe(keepConfigurations ? '' : null);
		expect(choice.hasAttribute('freeze')).toBe(false);
		expect(choice.id).toBe('choice');
		expect(clipboard.getAttribute('expression-cost')).toBe(keepConfigurations ? '@cost + 2' : null);
		expect(clipboard.getAttribute('expression-bad')).toBe(keepConfigurations ? '[1]' : null);
		expect(counter.getAttribute('expression')).toBe(keepConfigurations ? '_trip_cost' : null);
		expect(errorSpy.mock.calls.map(([diagnostic]) => diagnostic.attributeName).sort()).toEqual([
			'contributions', 'lock',
		]);

		expect(notes.id).toBe('@notes');
		expect(notes.getAttribute('wic-dynamic')).toBe('id');
		expect(notes.isConnected).toBe(false);
		expect(discardedChoice.isConnected).toBe(false);
		expect(wicElementsConfigurations.has(discardedChoice)).toBe(false);
		expect(getWicState().sources.has('discarded-choice')).toBe(false);
		expect(clipboard.childNodes).toHaveLength(0);
		expect(clipboard.isConnected).toBe(keepConfigurations);
		expect(Array.from(section.children)).toEqual(keepConfigurations ? [choice, clipboard, counter] : [choice, counter]);
	});

	test.each([false, true])('applies optional defaults and preserves authored empties with keepConfigurations=%j', keepConfigurations => {
		document.body.innerHTML = `
			<template id="my-choice" colors="warm: true" hide="true"></template>
			<my-choice id="inherited"></my-choice>
			<my-choice id="explicit" colors="" hide=" "></my-choice>
			<my-choice id="bare" colors hide></my-choice>
			<wic-clipboard id="rules" colors-empty=" ; ; "></wic-clipboard>
			<my-choice id="copied" colors="{rules:colors-empty}" hide></my-choice>
			<wic-show id="required" expression=" \t ">Discarded content</wic-show>
		`;
		initializeWicState(discoverTemplates(document, keepConfigurations), keepConfigurations);
		const { wicElementsConfigurations } = initializeElements(document);

		const inherited = document.getElementById('inherited')!;
		expect(inherited.classList.contains('warm')).toBe(true);
		expect(inherited.hasAttribute('hidden')).toBe(true);
		for (const id of ['explicit', 'bare', 'copied']) {
			const choice = document.getElementById(id)!;
			const { attributes } = wicElementsConfigurations.get(choice)!;
			expect(choice.classList.contains('warm')).toBe(false);
			expect(choice.hasAttribute('hidden')).toBe(false);
			expect(choice.getAttribute('colors')).toBe(keepConfigurations ? '' : null);
			expect(choice.getAttribute('hide')).toBe(keepConfigurations ? '' : null);
			expect(attributes.get('hide')).toMatchObject({
				originalValue: id === 'explicit' ? ' ' : '', resolvedValue: '', resolved: null,
			});
		}
		const required = document.getElementById('required')!;
		expect(required.textContent).toBe('');
		expect(required.classList.contains('error')).toBe(true);
		expect(required.hasAttribute('expression')).toBe(false);
		expect(errorSpy.mock.calls).toEqual([[expect.objectContaining({
			source: required, attributeName: 'expression', attributeValue: ' \t ',
		})]]);
	});

	test.each([false, true])('resolves inherited expressions and masks rejected overrides (%j)', keepConfigurations => {
		document.body.innerHTML = `
			<template id="special-choice" inherit="base-choice"></template>
			<template id="broken-choice" inherit="special-choice" hide="("></template>
			<template id="unwrapped-choice" inherit="special-choice" unwrap></template>
			<template id="base-choice" hide="@cost === 0"><strong>Choice</strong></template>
			<section id="trip" scope>
				<special-choice id="inherited"></special-choice>
				<broken-choice id="masked"></broken-choice>
				<wic-show id="inherited-copy" expression="{unwrapped-choice:hide}"></wic-show>
				<wic-show id="masked-template-copy" expression="{broken-choice:hide}"></wic-show>
				<wic-show id="masked-instance-copy" expression="{masked:hide}"></wic-show>
				<wic-show id="completed-copy" expression="{masked:hide}1)"></wic-show>
			</section>
		`;
		const brokenTemplate = document.getElementById('broken-choice')!;
		initializeWicState(discoverTemplates(document, keepConfigurations), keepConfigurations);
		expect(errorSpy).not.toHaveBeenCalled();
		const { wicElementsConfigurations } = initializeElements(document);

		const inherited = document.getElementById('inherited')!;
		const inheritedCopy = document.getElementById('inherited-copy')!;
		expect(inherited.hasAttribute('hidden')).toBe(true);
		expect(inheritedCopy.textContent).toBe('true');
		expect(wicElementsConfigurations.get(inheritedCopy)?.attributes.get('expression')?.resolvedValue)
			.toBe('_trip_cost === 0');
		const masked = document.getElementById('masked')!;
		expect(masked.querySelector('strong')?.textContent).toBe('Choice');
		expect(masked.hasAttribute('hide')).toBe(false);
		expect(masked.hasAttribute('hidden')).toBe(false);
		expect(wicElementsConfigurations.get(masked)?.attributes.get('hide')).toMatchObject({
			originalValue: '(', resolved: null,
		});
		expect(brokenTemplate.getAttribute('hide')).toBe('(');
		expect(document.getElementById('completed-copy')?.textContent).toBe('1');
		expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
			source: masked, attributeName: 'hide', attributeValue: '(', offendingPart: '(',
		}));
		for (const [id, target] of [['masked-template-copy', 'broken-choice'], ['masked-instance-copy', 'masked']] as const) {
			const copy = document.getElementById(id)!;
			expect(copy.classList.contains('error')).toBe(true);
			expect(copy.hasAttribute('expression')).toBe(false);
			expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
				source: copy, attributeName: 'expression', attributeValue: `{${target}:hide}`, offendingPart: '(',
			}));
		}
		expect(errorSpy).toHaveBeenCalledTimes(3);
	});

	test.each([false, true])('uses the arguments and scope of each receiver when copying a saved string (keep=%j)', keep => {
		document.body.innerHTML = `
			<template id="base-choice" arguments="soldOut;tagged" selectable="true" contributions="base += 9"
				hide="soldOut" colors="tagged: true"></template>
			<template id="offer-choice" inherit="base-choice" arguments="price;reward"
				selectable="{@rules$:check}" contributions="{@rules$:rewards}"></template>
			<template id="shop-choice" inherit="offer-choice"></template>
			<template id="label-choice" inherit="shop-choice" unwrap></template>
			<template id="reader-choice" arguments="price;reward;soldOut;tagged"
				selectable="{bridge:rule}" contributions="{offer:contributions}"
				hide="{shop-choice:hide}" colors="{label-choice:colors}"></template>
			<section id="red" scope index>
				<shop-choice id="offer" with="price: @floor$; reward: @gold$; soldOut: false; tagged: red-tag">
				</shop-choice>
			</section>
			<section id="blue" scope index>
				<span $></span>
				<reader-choice id="buyer" with="price: @target$; reward: @silver$; soldOut: true; tagged: blue-tag">
				</reader-choice>
				<reader-choice id="peer" hide="{offer:hide}" with="price: 4; reward: @gold$; soldOut: true; tagged: peer-tag">
				</reader-choice>
			</section>
			<wic-clipboard id="bridge" rule="{offer:selectable}"></wic-clipboard>
			<wic-clipboard id="_red_rules0" check="@cost$ > price" rewards="reward += 2; @wood$ += 1"></wic-clipboard>
			<wic-clipboard id="_blue_rules1" check="@cost$ >= price" rewards="reward += 2; @wood$ += 3"></wic-clipboard>
		`;
		const templates = discoverTemplates(document, keep);
		expect(errorSpy).not.toHaveBeenCalled();
		initializeWicState(templates, keep);
		initializeElements(document);

		const { sources } = getWicState();
		const offer = sources.get('offer')!.attributes;
		expect(offer.get('selectable')).toMatchObject({
			originalValue: '{@rules$:check}', resolvedValue: '_red_cost0 > _red_floor0',
		});
		expect(offer.get('hide')).toMatchObject({ originalValue: 'soldOut', resolvedValue: 'false' });
		expect(offer.get('colors')?.resolvedValue).toBe('red-tag: true');
		expect(offer.get('contributions')?.resolvedValue).toBe('_red_gold0 += 2; _red_wood0 += 1');
		expect(sources.get('label-choice')?.attributes.get('contributions')?.originalValue).toBe('{@rules$:rewards}');

		for (const [id, price, reward, tag] of [
			['buyer', '_blue_target1', '_blue_silver1', 'blue-tag'], ['peer', '4', '_blue_gold1', 'peer-tag'],
		] as const) {
			const { element, attributes } = sources.get(id)!;
			const resolved = `_blue_cost1 >= ${price}`;
			expect(attributes.get('selectable')).toMatchObject({
				originalValue: '{bridge:rule}', resolvedValue: resolved,
			});
			expect(attributes.get('contributions')?.resolvedValue).toBe(`${reward} += 2; _blue_wood1 += 3`);
			expect(attributes.get('colors')?.resolvedValue).toBe(`${tag}: true`);
			expect(element.getAttribute('selectable')).toBe(keep ? resolved : null);
			expect(element.classList.contains(tag)).toBe(true);
		}
		expect(sources.get('buyer')?.attributes.get('hide')?.resolvedValue).toBe('true');
		expect(sources.get('peer')?.attributes.get('hide')?.resolvedValue).toBe('soldOut');
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('forwards whole lists through parsed assignments and evaluates copied text in the retained receiver scope', () => {
		document.body.innerHTML = `
			<template id="base-reward" arguments="ITEMS" force-select="true" contributions="{rules:list}"></template>
			<template id="reward" inherit="base-reward" arguments="REWARDS; LABEL" with="ITEMS: REWARDS" title="LABEL"></template>
			<template id="bundle" arguments="ITEMS;LABEL">
				<reward keep-content with="REWARDS: ITEMS; LABEL: original">
					<wic-show expression="@gold$ + @wood$"></wic-show>
				</reward>
			</template>
			<wic-clipboard id="rules" list="ITEMS"></wic-clipboard>
			<section id="trip" scope index>
				<bundle with="ITEMS: '@gold$ += 2; @wood$ += 3'; LABEL: title"></bundle>
			</section>
		`;
		initializeWicState(discoverTemplates(document, true), true);
		initializeElements(document);
		const reward = document.querySelector('reward')!;
		expect(reward.getAttribute('title')).toBe('original');
		expect(reward.getAttribute('contributions')).toBe('_trip_gold0 += 2; _trip_wood0 += 3');
		expect(reward.querySelector('wic-show')?.textContent).toBe('5');
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('validates defaults after argument substitution for empty, invalid, overridden and valid instances', () => {
		document.body.innerHTML = `
			<template id="base-choice" selectable="false" contributions="base += 1" lock="true"></template>
			<template id="item-choice" inherit="base-choice" arguments="gate;items;target"
				selectable="gate" contributions="items" lock="(" hide="{target:flag}"></template>
			<item-choice id="missing"></item-choice>
			<item-choice id="invalid" with="gate: {rules:gate}; items: 'bad; gold += 1'">
			</item-choice>
			<item-choice id="overridden" selectable contributions with="gate: {bad}; items: bad">
			</item-choice>
			<item-choice id="valid" with="gate: true; items: 'gold += 2; wood += 1'; target: rules">
			</item-choice>
			<wic-clipboard id="target" flag="false"></wic-clipboard>
			<wic-clipboard id="rules" gate="true" flag="true"></wic-clipboard>
		`;
		const templates = discoverTemplates(document, true);
		expect(errorSpy).not.toHaveBeenCalled();
		initializeWicState(templates, true);
		initializeElements(document);
		const { sources } = getWicState();

		// Empty values keep presence. The rejected lock masks the base even without an attribute in the DOM.
		for (const id of ['missing', 'overridden', 'invalid', 'valid']) {
			const record = sources.get(id)!;
			expect(record).toMatchObject({ selectablePresent: true, reactive: true });
			expect(record.element.hasAttribute('lock')).toBe(false);
			expect(record.attributes.get('lock')).toMatchObject({ originalValue: '(', resolved: null });
			expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
				source: record.element, attributeName: 'lock', attributeValue: '(', offendingPart: '(',
			}));
			if (id === 'missing' || id === 'overridden') {
				expect(record.element.getAttribute('selectable')).toBe('');
				expect(record.element.getAttribute('contributions')).toBe('');
			}
		}
		const invalid = sources.get('invalid')!;
		expect(invalid.element.hasAttribute('selectable')).toBe(false);
		expect(invalid.element.getAttribute('contributions')).toBe('gold += 1');
		expect(errorSpy).toHaveBeenCalledTimes(6);
		expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
			source: invalid.element, attributeName: 'selectable', attributeValue: 'gate', offendingPart: '{rules:gate}',
			reason: expect.stringContaining('Unable to parse expression:'),
		}));
		expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
			source: invalid.element, attributeName: 'contributions', attributeValue: 'items', offendingPart: 'bad',
		}));
		expect(sources.get('valid')!.element.getAttribute('selectable')).toBe('true');
		expect(sources.get('valid')!.element.getAttribute('contributions')).toBe('gold += 2; wood += 1');
		expect(sources.get('valid')!.element.getAttribute('hide')).toBe('false');
		expect(templates.get('item-choice')!.element.getAttribute('contributions')).toBe('items');
	});

	test('applies late arguments in expansion order across a forwarded replacement and an unwrap', () => {
		setTemplateMarkup(document.body, `
			<template id="wrapper-base" unwrap arguments="forwarded"><p? for="content"></p?></template>
			<template id="wrapper-choice" inherit="wrapper-base" arguments="parent;slug" with="forwarded: @amount$">
				<r! for="content">
					<child-choice id="@slug$" colors="{parts:colors}" with="child: @bonus$">
						<r! for="view"><p? for="caller-view"></p?></r!>
					</child-choice>
				</r!>
			</template>
			<template id="child-choice" arguments="child" selectable="{parts:check}">
				<p? for="view"></p?>
			</template>
			<wic-clipboard id="parts" colors="tag: parent === 5 && child === 0" check="child === 4"
				value="parent * child + @bonus$"></wic-clipboard>
			<section id="trip" scope index>
				<child-choice selectable="" force-select="true" contributions="@amount$ += 5; @bonus$ += 4"></child-choice>
				<wrapper-choice id="discarded" with="parent: forwarded; slug: card">
					<r! for="caller-view">
						<wic-show id="@slug$-text" expression="{parts:value}"></wic-show>
					</r!>
				</wrapper-choice>
			</section>
		`);
		initializeWicState(discoverTemplates(document, true), true);
		const { wicElementsConfigurations } = initializeElements(document);
		const choice = document.querySelector<HTMLElement>('#_trip_card0')!;
		const display = document.querySelector('#_trip_card0-text')!;

		expect(getWicState().sources.has('discarded')).toBe(false);
		expect(choice.parentElement?.id).toBe('trip');
		expect(display.parentElement).toBe(choice);
		expect(choice.classList.contains('tag')).toBe(true);
		expect(choice.getAttribute('colors')).toBe('tag: _trip_amount0 === 5 && child === 0');
		expect(choice.getAttribute('selectable')).toBe('_trip_bonus0 === 4');
		expect(display.textContent).toBe('24');
		expect(wicElementsConfigurations.get(display)?.attributes.get('expression')).toMatchObject({
			originalValue: '{parts:value}', resolvedValue: '_trip_amount0 * _trip_bonus0 + _trip_bonus0',
		});
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test.each([false, true])('validates empty provided settings by element with keepConfigurations=%j', keepConfigurations => {
		document.body.innerHTML = `
			<template id="my-choice"></template>
			<my-choice id="on-page"></my-choice>
			<wic-cloner template="my-choice" location=" " mode order=""></wic-cloner>
			<wic-cloner-remover id="blank-remover" for="" order=" " class="locked"></wic-cloner-remover>
			<wic-decrement id="missing-decrement"></wic-decrement>
			<wic-decrement id="blank-decrement" for=" "></wic-decrement>
			<wic-decrement id="wrong-decrement" for="on-page"></wic-decrement>
			<wic-picker id="page-picker" template selector="#on-page" menu-empty=" "></wic-picker>
			<wic-picker id="template-picker" template="my-choice" selector=" "></wic-picker>
			<wic-picker id="sourceless-picker" template="" selector></wic-picker>
		`;
		initializeWicState(discoverTemplates(document, keepConfigurations), keepConfigurations);
		const { wicElementsWithTargets } = initializeElements(document);
		const cloner = document.querySelector('wic-cloner')!;
		const remover = document.querySelector('wic-cloner-remover')!;
		const pagePicker = document.getElementById('page-picker')!;
		const templatePicker = document.getElementById('template-picker')!;
		const sourcelessPicker = document.getElementById('sourceless-picker')!;

		expect(wicElementsWithTargets.get(cloner)).toMatchObject({ locationTarget: null, mode: 'child', order: 'after' });
		expect(cloner.classList.contains('error')).toBe(true);
		expect(cloner.classList.contains('locked')).toBe(false);
		expect(wicElementsWithTargets.get(remover)).toMatchObject({ cloner: null, order: 'last' });
		expect(remover.classList.contains('error')).toBe(true);
		expect(remover.classList.contains('locked')).toBe(false);
		expect(getWicState().lookupStates('blank-remover')).toMatchObject({ locked: false });
		const wrongDecrement = document.getElementById('wrong-decrement')!;
		expect(Array.from(document.querySelectorAll('wic-decrement.error'))).toEqual([wrongDecrement]);
		expect(document.querySelectorAll('wic-decrement.locked')).toHaveLength(0);
		expect(sourcelessPicker.classList.contains('error')).toBe(true);
		expect(wicElementsWithTargets.get(pagePicker)).toMatchObject({ template: null, menuEmpty: null });
		const { entries } = getWicState().pickers;
		expect(Array.from(entries.get(pagePicker)!.matches)).toEqual([document.getElementById('on-page')!]);
		expect(Array.from(entries.get(templatePicker)!.matches, element => element.localName)).toEqual(['my-choice']);
		for (const [element, attributes] of [
			[cloner, { mode: '', order: '' }], [remover, { order: ' ' }],
			[document.getElementById('blank-decrement')!, { for: ' ' }],
			[pagePicker, { template: '', 'menu-empty': ' ' }], [templatePicker, { selector: ' ' }],
			[sourcelessPicker, { template: '', selector: '' }],
		] as const) {
			for (const [name, value] of Object.entries(attributes)) {
				expect(element.getAttribute(name)).toBe(keepConfigurations ? value : null);
			}
		}
		expect(cloner.hasAttribute('location')).toBe(false);
		expect(remover.hasAttribute('for')).toBe(false);
		expect(wrongDecrement.hasAttribute('for')).toBe(false);
		expect(errorSpy).toHaveBeenCalledTimes(4);
		expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
			source: cloner, attributeName: 'location', attributeValue: ' ',
		}));
		expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
			source: remover, attributeName: 'for', attributeValue: '',
		}));
		expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
			source: wrongDecrement, attributeName: 'for', attributeValue: 'on-page',
		}));
		expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
			source: sourcelessPicker, reason: 'The wic-picker element requires a nonempty selector or template.',
		}));
	});

	test('rejects an inherited unwrap template as a cloner or picker source', () => {
		document.body.innerHTML = `
			<template id="unwrapped-choice" inherit="base-choice"></template>
			<template id="base-choice" unwrap><my-choice selectable></my-choice></template>
			<template id="my-choice"></template>
			<my-choice id="on-page" selectable></my-choice>
			<div id="location"></div>
			<wic-cloner id="cloner" template="unwrapped-choice" location="#location"></wic-cloner>
			<wic-picker id="picker" template="unwrapped-choice" selector="#on-page"></wic-picker>
		`;
		initializeWicState(discoverTemplates(document, true), true);
		const { wicElementsWithTargets } = initializeElements(document);
		initializeClicks(document);

		const cloner = document.getElementById('cloner')!;
		const picker = document.getElementById('picker')!;
		for (const element of [cloner, picker]) {
			expect(element.classList.contains('error')).toBe(true);
			expect(element.hasAttribute('template')).toBe(false);
			expect(wicElementsWithTargets.get(element)).toMatchObject({ template: null });
			expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
				source: element, attributeName: 'template', attributeValue: 'unwrapped-choice',
			}));
		}
		cloner.click();
		expect(document.getElementById('location')!.childNodes).toHaveLength(0);
		expect(getWicState().pickers.entries.get(picker)?.matches.size).toBe(0);
		expect(errorSpy).toHaveBeenCalledTimes(2);
	});

	test('applies picker source errors and falls back when only menu-empty is rejected', () => {
		document.body.innerHTML = `
			<template id="my-choice"></template>
			<my-choice id="choice" selectable></my-choice>
			<wic-picker id="bad-selector" template="my-choice" selector="["></wic-picker>
			<wic-picker id="bad-template" selector="#choice" template="missing"></wic-picker>
			<wic-picker id="fallback" selector="#choice" menu-empty="missing" freeze="selected('choice')"></wic-picker>
			<wic-show id="picker-frozen" expression="frozen('fallback')"></wic-show>
			<wic-show id="picker-locked" expression="locked('fallback')"></wic-show>`;
		initializeWicState(discoverTemplates(document, true), true);
		initializeElements(document);
		initializeClicks(document);

		const { entries } = getWicState().pickers;
		const badSelector = document.getElementById('bad-selector')!;
		const badTemplate = document.getElementById('bad-template')!;
		const fallback = document.getElementById('fallback')!;
		const frozen = document.getElementById('picker-frozen')!;
		const locked = document.getElementById('picker-locked')!;
		for (const [picker, attribute] of [[badSelector, 'selector'], [badTemplate, 'template']] as const) {
			expect(picker.classList.contains('error')).toBe(true);
			expect(picker.hasAttribute(attribute)).toBe(false);
			expect(entries.get(picker)?.matches.size ?? 0).toBe(0);
		}
		expect(fallback.classList.contains('error')).toBe(false);
		expect(fallback.hasAttribute('menu-empty')).toBe(false);
		expect(entries.get(fallback)?.configuration.menuEmpty).toBeNull();
		expect(frozen.textContent).toBe('false');
		expect(locked.classList.contains('error')).toBe(true);
		const choice = document.getElementById('choice')!;
		expect(Array.from(entries.get(fallback)!.matches)).toEqual([choice]);
		fallback.id = 'edited';
		choice.click();
		flush();
		expect(fallback.classList.contains('frozen')).toBe(true);
		expect(frozen.textContent).toBe('true');
		choice.click();
		flush();
		expect(fallback.classList.contains('frozen')).toBe(false);
		expect(frozen.textContent).toBe('false');
		expect(errorSpy.mock.calls.map(([diagnostic]) => [diagnostic.source.id, diagnostic.attributeName]).sort())
			.toEqual([
				['bad-selector', 'selector'], ['bad-template', 'template'], ['edited', 'menu-empty'], ['picker-locked', 'expression'],
			]);
	});

	test.each([false, true])('wic-show clears .error on an empty result with keepConfigurations=%j', keepConfigurations => {
		document.body.innerHTML = `
			<template id="my-choice"></template>
			<my-choice id="fail" selectable></my-choice>
			<my-choice id="blank" selectable></my-choice>
			<wic-clipboard id="rules" expression-value="2"></wic-clipboard>
			<wic-show id="status" expression="selected('fail') ? frozen('rules') : selected('blank') ? '' : 7"></wic-show>
			<wic-show id="copied" expression="{rules:expression-value}"></wic-show>
			<wic-show id="bad-copy" expression="{missing:expression-value}"></wic-show>`;
		initializeWicState(discoverTemplates(document, keepConfigurations), keepConfigurations);
		initializeElements(document);
		initializeClicks(document);

		const status = document.getElementById('status')!;
		const fail = document.getElementById('fail')!;
		expect(document.getElementById('copied')?.textContent).toBe('2');
		expect(document.getElementById('bad-copy')?.classList.contains('error')).toBe(true);
		expect(status.textContent).toBe('7');
		expect(status.classList.contains('error')).toBe(false);
		fail.click();
		flush();
		expect(status.textContent).toBe('');
		expect(status.classList.contains('error')).toBe(true);
		expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
			source: status, attributeName: 'expression', reason: 'The target with ID "rules" has no frozen state.',
		}));
		document.getElementById('blank')!.click();
		fail.click();
		flush();
		expect(status.textContent).toBe('');
		expect(status.classList.contains('error')).toBe(false);
	});

	test('checks copy addresses and receiver expressions after traversal', () => {
		document.body.innerHTML = `
			<template id="my-choice" selectable="true"></template>
			<section id="trip" scope>
				<my-choice id="@choice" hide="{later}" selectable="[1]"></my-choice>
				<a id="@link" wic-dynamic="id">Later sibling</a>
			</section>
		`;
		const choice = document.querySelector('my-choice')!;
		const link = document.querySelector('a')!;
		initializeWicState(discoverTemplates(document), false);

		const observations: string[][] = [];
		errorSpy.mockImplementation(({ attributeName }) => {
			observations.push([attributeName!, choice.id, link.id]);
		});
		const instance = initializeElements(document).wicElementsConfigurations.get(choice)!;

		expect(observations.sort()).toEqual([
			['hide', '_trip_choice', '_trip_link'],
			['selectable', '_trip_choice', '_trip_link'],
		]);
		expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
			source: choice, attributeName: 'selectable', attributeValue: '[1]',
		}));
		expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
			source: choice, attributeName: 'hide', attributeValue: '{later}', offendingPart: '{later}',
			reason: 'Expected a copy address with an ID and an attribute name separated by one unquoted colon.',
		}));
		expect(instance).toMatchObject({ kind: 'instance', selectablePresent: true });
		expect(instance.attributes.get('selectable')?.resolved).toBeNull();
	});

	test('uses the receiver index through nested copies and advances for a bare marker alone', () => {
		document.body.innerHTML = `
			<template id="my-choice"></template>
			<wic-clipboard id="bridge" expression-gate="{rules:expression-gate}"></wic-clipboard>
			<section id="team$" scope>
				<div index>
					<my-choice id="copy-only" $ selectable="{bridge:expression-gate}"></my-choice>
					<my-choice id="reader$" $ selectable="{bridge:expression-gate}"></my-choice>
					<my-choice id="reader$" $ selectable="{bridge:expression-gate}"></my-choice>
				</div>
				<div index>
					<my-choice id="@choice$" $ selectable></my-choice>
					<my-choice id="@choice$" $ selectable></my-choice>
					<my-choice id="@choice$" selectable></my-choice>
				</div>
			</section>
			<wic-clipboard id="rules" expression-gate="selected('@choice$')"></wic-clipboard>
		`;
		initializeWicState(discoverTemplates(document, false), false);
		const { wicElementsConfigurations } = initializeElements(document);
		const choices = Array.from(document.querySelectorAll('my-choice'));
		expect(choices.map(choice => choice.id)).toEqual([
			'copy-only', 'reader1', 'reader2', '_team$_choice0', '_team$_choice1', '_team$_choice2',
		]);
		const resolved = choices.slice(0, 3)
			.map(choice => wicElementsConfigurations.get(choice)?.attributes.get('selectable')?.resolvedValue);
		expect(resolved)
			.toEqual(["selected('_team$_choice0')", "selected('_team$_choice1')", "selected('_team$_choice2')"]);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('binds index parameters in copy addresses and advances each scope selected by a bare marker', () => {
		document.body.innerHTML = String.raw`
			<template id="my-choice"></template>
			<wic-clipboard id="gate0" expression-check0="true"></wic-clipboard>
			<wic-clipboard id="bridge" expression-check="{missing$$:expression-check}"></wic-clipboard>
			<div index>
				<div index>
					<my-choice id="receiver" $$ hide="{'gate$$':'EXPRESSION-CHECK$$'}"></my-choice>
					<my-choice id="missing" $$ hide="{bridge:expression-check}"></my-choice>
					<my-choice id="inner$"></my-choice>
				</div>
				<my-choice id="fallback$$" $$></my-choice>
				<my-choice id="outer$"></my-choice>
			</div>
		`;
		const bridge = document.getElementById('bridge')!;
		initializeWicState(discoverTemplates(document, false), false);
		const { wicElementsConfigurations } = initializeElements(document);
		const choices = Array.from(document.querySelectorAll('my-choice'));
		expect(choices.map(choice => choice.id)).toEqual(['receiver', 'missing', 'inner0', 'fallback0', 'outer2']);
		expect(wicElementsConfigurations.get(choices[0]!)?.attributes.get('hide')?.resolvedValue).toBe('true');
		expect(wicElementsConfigurations.get(choices[1]!)?.attributes.get('hide')?.resolved).toBeNull();
		expect(errorSpy).toHaveBeenCalledTimes(2);
		expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
			source: bridge, attributeName: 'expression-check', attributeValue: '{missing$$:expression-check}',
			details: expect.objectContaining({ id: 'missing1', attribute: 'expression-check' }),
		}));
		expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
			source: choices[3], attributeName: 'id', offendingPart: '$$', details: { requestedDepth: 2, availableDepth: 1 },
		}));
	});

	test('advances each selected scope after its marked element and children read it', () => {
		document.body.innerHTML = `
			<template id="my-choice"></template>
			<template id="group-choice">
				<my-choice id="before$-$$"></my-choice>
				<my-choice id="tick$-$$" $></my-choice>
				<my-choice id="after$-$$"></my-choice>
			</template>
			<wic-clipboard id="rules" expression-check="$ === $$"></wic-clipboard>
			<div index>
				<div index>
					<group-choice id="outer$$-group$-again$" $ $$ hide="{rules:expression-check}"></group-choice>
					<my-choice id="next$-$$" $></my-choice>
					<my-choice id="tail$-$$"></my-choice>
				</div>
				<my-choice id="outer$"></my-choice>
			</div>
		`;
		initializeWicState(discoverTemplates(document, false), false);
		const { wicElementsConfigurations } = initializeElements(document);
		const choices = Array.from(document.querySelectorAll('group-choice, my-choice'));

		expect(choices.map(choice => choice.id)).toEqual([
			'outer0-group0-again0', 'before0-0', 'tick0-0', 'after1-0', 'next2-1', 'tail3-1', 'outer1',
		]);
		expect(wicElementsConfigurations.get(choices[0]!)?.attributes.get('hide')?.resolvedValue).toBe('0 === 0');
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('advances for a bare marker on a clipboard and resolves copied definitions at the receiver', () => {
		document.body.innerHTML = `
			<template id="my-choice"></template>
			<wic-clipboard id="named2" expression-check="$ === 2"></wic-clipboard>
			<div index>
				<my-choice id="start$" $></my-choice>
				<wic-clipboard id="rules" $ expression-check="{named$:expression-check}"
					contributions-reward="reward$ += $">
					<my-choice id="discarded$" $></my-choice>
				</wic-clipboard>
				<my-choice id="receiver$" $ hide="{rules:expression-check}" force-select="true"
					contributions="{rules:contributions-reward}"></my-choice>
				<wic-clipboard id="named$" $ expression-check="false"></wic-clipboard>
				<my-choice id="end$"></my-choice>
				<wic-show expression="reward2"></wic-show>
			</div>
		`;
		initializeWicState(discoverTemplates(document, false), false);
		const { wicElementsConfigurations } = initializeElements(document);
		const choices = Array.from(document.querySelectorAll('my-choice'));

		expect(choices.map(choice => choice.id)).toEqual(['start0', 'receiver2', 'end4']);
		expect(getWicState().sources.has('named3')).toBe(true);
		expect(wicElementsConfigurations.get(choices[1]!)?.attributes.get('hide')?.resolvedValue).toBe('2 === 2');
		expect(document.querySelector('wic-show')?.textContent).toBe('2');
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test.each([false, true])('starts present index scopes and advances the largest initial value with retention=%j', keep => {
		document.body.innerHTML = `
			<section index="8">
				<div><wic-show expression="$"></wic-show></div>
				<div index><wic-show expression="$"></wic-show></div>
				<div index=""><wic-show expression="$"></wic-show></div>
				<div index="   "><wic-show expression="$"></wic-show></div>
				<div index="0"><wic-show expression="$"></wic-show></div>
				<div index="4503599627370495">
					<wic-show expression="$" $></wic-show>
					<wic-show expression="$"></wic-show>
				</div>
			</section>
		`;
		initializeWicState(discoverTemplates(document, keep), keep);
		initializeElements(document);

		const shows = Array.from(document.querySelectorAll('wic-show'));
		expect(shows.map(show => show.textContent)).toEqual(['8', '0', '0', '0', '0', '4503599627370495', '4503599627370496']);
		const groups = Array.from(document.querySelectorAll('section > div'));
		expect(groups.map(group => group.getAttribute('index'))).toEqual(keep
			? [null, '', '', '', '0', '4503599627370495']
			: [null, null, null, null, null, null]);
		expect(errorSpy).not.toHaveBeenCalled();
		expect(warnSpy).not.toHaveBeenCalled();
	});

	test.each([false, true])('starts rejected index scopes at zero with retention=%j', keep => {
		const invalidValues = [' -1 ', '+1', '1.0', '1e2', '0x10', '1_0', '９', '4503599627370496', '$'];
		document.body.innerHTML = `
			<section index="8">
				${invalidValues.map(value => `<div index="${value}"><wic-show expression="$"></wic-show></div>`).join('')}
			</section>
		`;
		initializeWicState(discoverTemplates(document, keep), keep);
		initializeElements(document);

		const groups = Array.from(document.querySelectorAll('section > div'));
		expect(errorSpy).toHaveBeenCalledTimes(invalidValues.length);
		for (const [position, group] of groups.entries()) {
			expect(group.textContent).toBe('0');
			expect(group.getAttribute('index')).toBe(keep ? '' : null);
			expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
				source: group, attributeName: 'index', attributeValue: invalidValues[position],
			}));
		}
		expect(warnSpy).not.toHaveBeenCalled();
	});

	test.each([false, true])('binds initial indexes and saves receiver values with retention=%j', keep => {
		document.body.innerHTML = `
			<wic-clipboard id="index-rule" index="22" numbers="$$ * 100 + $"></wic-clipboard>
			<section index=" 005 ">
				<div id="inner$" index="$" wic-dynamic="id; index" $="old-nearest">
					<wic-show id="before$$-$" expression="{index-rule:numbers}" $></wic-show>
					<wic-show id="both$$-$" expression="{index-rule:numbers}" $$="old-outer"></wic-show>
					<wic-show id="after$$-$" expression="{index-rule:numbers}"></wic-show>
				</div>
				<wic-reset id="provided$" index="$">
					<wic-show id="provided$$-$" expression="{index-rule:numbers}"></wic-show>
				</wic-reset>
				<wic-show id="outer$" expression="$"></wic-show>
			</section>
		`;
		const clipboard = document.querySelector('wic-clipboard')!;
		initializeWicState(discoverTemplates(document, keep), keep);
		const { wicElementsConfigurations } = initializeElements(document);

		const section = document.querySelector('section')!;
		const [ordinary, provided] = section.children;
		const shows = Array.from(section.querySelectorAll('wic-show'));
		expect(shows.map(show => [show.id, show.textContent])).toEqual([
			['before5-5', '505'], ['both5-6', '506'], ['after6-6', '606'], ['provided7-7', '707'], ['outer7', '7'],
		]);
		expect(ordinary!.id).toBe('inner5');
		expect(provided!.id).toBe('provided7');
		expect([section, ordinary!, provided!].map(element => element.getAttribute('index'))).toEqual(keep
			? ['005', '5', '7']
			: [null, null, null]);
		expect(wicElementsConfigurations.get(clipboard)?.attributes.has('index')).toBe(false);
		expect(ordinary!.getAttribute('$')).toBe(keep ? '' : null);
		expect(shows[1]!.getAttribute('$$')).toBe(keep ? '' : null);
		expect(warnSpy.mock.calls.map(([{ attributeName, attributeValue }]) => [attributeName, attributeValue])).toEqual([
			['$', 'old-nearest'], ['$$', 'old-outer'],
		]);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test.each([false, true])('clears nonempty bare attributes with keepConfigurations=%j', keepConfigurations => {
		document.body.innerHTML = `
			<template id="my-choice"></template>
			<section id="trip" scope="  old-scope  " index>
				<div id="@group$" wic-dynamic="id" $="old-marker"></div>
				<wic-picker template="my-choice" $ repeatable="false $" independent="false"></wic-picker>
				<my-choice id="tail$"></my-choice>
			</section>
		`;
		initializeWicState(discoverTemplates(document, keepConfigurations), keepConfigurations);
		const { wicElementsConfigurations } = initializeElements(document);
		const section = document.getElementById('trip')!;
		const group = section.querySelector('div')!;
		const picker = document.querySelector('wic-picker')!;
		const emptyOrRemoved = keepConfigurations ? '' : null;

		expect(group.id).toBe('_trip_group0');
		expect(group.getAttribute('$')).toBe(emptyOrRemoved);
		expect(section.getAttribute('scope')).toBe(emptyOrRemoved);
		expect(section.getAttribute('index')).toBe(emptyOrRemoved);
		expect(picker.getAttribute('$')).toBe(emptyOrRemoved);
		expect(picker.getAttribute('repeatable')).toBe(emptyOrRemoved);
		expect(picker.getAttribute('independent')).toBe(emptyOrRemoved);
		expect(wicElementsConfigurations.get(picker)).toMatchObject({ kind: 'picker', repeatable: true, independent: true });
		expect(document.querySelector('section > my-choice')?.id).toBe('tail2');
		expect(warnSpy).toHaveBeenCalledTimes(4);
		for (const [source, attributeName, attributeValue] of [
			[group, '$', 'old-marker'], [picker, 'independent', 'false'],
			[picker, 'repeatable', 'false $'], [section, 'scope', '  old-scope  '],
		]) {
			expect(warnSpy).toHaveBeenCalledWith(expect.objectContaining({ source, attributeName, attributeValue }));
		}
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test.each([false, true])('saves the bare wic-roll restrictions by presence with keepConfigurations=%j', keep => {
		document.body.innerHTML = `
			<section id="trip" scope>
				<wic-roll id="integer" counter="gold" min="1" max="3" unique="false @" different="ignored"></wic-roll>
				<wic-roll id="fractional" counter="gold" min="1" max="3" float unique different></wic-roll>
			</section>
		`;
		initializeWicState(new Map(), keep);
		initializeElements(document);
		const integer = document.getElementById('integer')!;
		const fractional = document.getElementById('fractional')!;
		const { rolls } = getWicState();
		expect(rolls.get(integer)?.configuration.settings).toMatchObject({ unique: true, different: true, float: false });
		expect(rolls.get(integer)?.pool).toBeDefined();
		expect(rolls.get(fractional)?.configuration.settings).toMatchObject({ unique: true, different: true, float: true });
		expect(rolls.get(fractional)?.pool).toBeUndefined();
		for (const roll of [integer, fractional]) {
			for (const name of ['unique', 'different']) expect(roll.getAttribute(name)).toBe(keep ? '' : null);
		}
		expect(warnSpy).toHaveBeenCalledTimes(2);
		expect(warnSpy).toHaveBeenCalledWith(expect.objectContaining({
			source: integer, attributeName: 'unique', attributeValue: 'false @',
		}));
		expect(warnSpy).toHaveBeenCalledWith(expect.objectContaining({
			source: integer, attributeName: 'different', attributeValue: 'ignored',
		}));
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test.each([false, true])('prepares copied, scoped and isolated link labels with keepConfigurations=%j', keep => {
		document.body.innerHTML = `
			<section id="trip" scope>
				<wic-roll id="lead" counter="gold" min="1" max="6"
					link="{rules:links}; own label; Attack; Attack; '{missing:quoted}'"></wic-roll>
				<wic-roll id="peer" counter="silver" min="1" max="6" link="@shared"></wic-roll>
				<wic-roll id="lower" counter="copper" min="1" max="6" link="attack"></wic-roll>
				<wic-roll id="edited" counter="wood" min="1" max="6" link="rewritten"></wic-roll>
				<wic-roll id="faulty" counter="stone" min="1" max="6"
					link="first; partial{missing:links}tail; last; 'unterminated; ignored"></wic-roll>
				<wic-clipboard id="rules" links="@shared; copied label; Attack"></wic-clipboard>
			</section>
		`;
		initializeWicState(new Map(), keep);
		const { wicElementsConfigurations } = initializeElements(document);
		const get = (id: string) => document.getElementById(id)!;
		const lead = get('lead');
		const peer = get('peer');
		const faulty = get('faulty');
		const { rolls } = getWicState();
		const labels = new Set(['_trip_shared', 'copied label', 'Attack', 'own label', "'{missing:quoted}'"]);
		expect(rolls.get(lead)?.linkLabels).toEqual(labels);
		expect(rolls.get(peer)?.linkLabels).toEqual(new Set(['_trip_shared']));
		expect(rolls.get(get('lower'))?.linkLabels).toEqual(new Set(['attack']));
		expect(rolls.get(faulty)?.linkLabels).toEqual(new Set(['first', 'last']));
		const savedLink = wicElementsConfigurations.get(lead)?.attributes.get('link');
		expect(savedLink?.originalValue).toBe("{rules:links}; own label; Attack; Attack; '{missing:quoted}'");
		expect(new Set(savedLink?.resolvedValue.split('; '))).toEqual(labels);
		if (keep) {
			expect(new Set(lead.getAttribute('link')!.split('; '))).toEqual(labels);
			expect(new Set(faulty.getAttribute('link')!.split('; '))).toEqual(new Set(['first', 'last']));
		} else {
			expect(lead.hasAttribute('link')).toBe(false);
			expect(faulty.hasAttribute('link')).toBe(false);
		}
		expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
			source: faulty, attributeName: 'link', offendingPart: "'unterminated; ignored",
		}));
		expect(errorSpy.mock.calls.some(([diagnostic]) => diagnostic.source === lead)).toBe(false);
		expect(lead.classList.contains('error')).toBe(false);

		// Prepared lists, not later HTML edits, determine which live wic-roll elements participate.
		lead.setAttribute('link', 'rewritten');
		peer.setAttribute('link', 'different');
		expect(initializeElements(lead).wicElementsConfigurations.size).toBe(0);
		expect(rolls.get(lead)?.linkLabels).toEqual(labels);
		using random = spyOn(window.crypto, 'getRandomValues').mockImplementation(words => {
			(words as Uint32Array)[0] = 0;
			(words as Uint32Array)[1] = 0;
			return words;
		});
		initializeClicks(document);
		(lead as HTMLElement).click();
		flush();
		expect(rolls.get(lead)?.results).toHaveLength(1);
		expect(rolls.get(peer)?.results).toHaveLength(1);
		expect(rolls.get(get('lower'))?.results).toHaveLength(0);
		expect(rolls.get(get('edited'))?.results).toHaveLength(0);
		expect(rolls.get(faulty)?.results).toHaveLength(0);
		expect(random).toHaveBeenCalledTimes(2);
	});

	test.each([false, true])('resolves forward controls with keepConfigurations=%j', keepConfigurations => {
		document.body.innerHTML = `
			<template id="Choice-Card">
				<span class="slot" data-place="expanded"></span>
			</template>
			<section id="trip" scope>
				<wic-cloner-remover for="@cloner"></wic-cloner-remover>
				<wic-cloner id="@cloner" template="Choice-Card" location=".slot"
					limit="selected('@card') ? {@rules:expression-cap} : 0"
					freeze="@capacity >= 0"></wic-cloner>
				<wic-summary selector="choice-card"></wic-summary>
				<choice-card id="@card" force-select="true" contributions="@capacity += 2"></choice-card>
				<wic-clipboard id="@rules" scope expression-cap="@capacity"></wic-clipboard>
				<wic-show expression="@capacity"></wic-show>
			</section>`;
		const templates = discoverTemplates(document, keepConfigurations);
		initializeWicState(templates, keepConfigurations);
		const remover = document.querySelector('wic-cloner-remover')!;
		const cloner = document.querySelector('wic-cloner')!;
		const summary = document.querySelector('wic-summary')!;
		const card = document.querySelector('choice-card')!;

		const { wicElementsConfigurations, wicElementsWithTargets } = initializeElements(document);

		const clonerControl = wicElementsWithTargets.get(cloner);
		const removerControl = wicElementsWithTargets.get(remover);
		const summaryControl = wicElementsWithTargets.get(summary);
		expect(Array.from(wicElementsWithTargets.keys())).toEqual([remover, cloner, summary]);
		for (const [element, configuration] of wicElementsWithTargets) {
			expect(wicElementsConfigurations.get(element)).toBe(configuration);
		}
		expect(clonerControl?.kind === 'cloner' && clonerControl.locationTarget)
			.toBe(card.querySelector('[data-place="expanded"]')!);
		expect(removerControl?.kind === 'cloner-remover' && removerControl.cloner).toBe(cloner);
		const summarySources = summaryControl?.kind === 'summary' ? summaryControl.sources : [];
		expect(summarySources.map(source => source.id)).toEqual(['_trip_card']);
		expect(getWicState().preparedElements.get(summary)).toBe(summaryControl);
		expect(card.classList.contains('selected')).toBe(true);
		expect(document.querySelector('wic-show')?.textContent).toBe('2');
		expect(clonerControl).toMatchObject({ kind: 'cloner', limit: 2 });
		expect(cloner.classList.contains('locked')).toBe(false);
		expect(cloner.classList.contains('frozen')).toBe(true);
		expect(remover.matches('.locked.frozen')).toBe(true);
		expect(cloner.getAttribute('limit')).toBe(keepConfigurations
			? "selected('_trip_card') ? _trip_capacity : 0" : null);
		expect(cloner.getAttribute('freeze')).toBe(keepConfigurations ? '_trip_capacity >= 0' : null);
		expect(cloner.getAttribute('template')).toBe(keepConfigurations ? 'Choice-Card' : null);
		expect(remover.getAttribute('for')).toBe(keepConfigurations ? '_trip_cloner' : null);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test.each([false, true])('prepares forward wic-reroll elements and preserves valid configuration with keepConfigurations=%j', keep => {
		document.body.innerHTML = `
			<template id="my-choice"></template>
			<section id="kit" scope>
				<wic-reroll id="@reroll" for="@roll" result="{@rules:result}" lock="@blocked"></wic-reroll>
				<wic-reroll id="@empty-result" for="@roll" result=" "></wic-reroll>
				<wic-reroll id="@bad-result" for="@roll" result="1 +"></wic-reroll>
				<wic-reroll id="@failed-copy" for="@roll" result="{missing:result}"></wic-reroll>
				<wic-reroll id="@missing-for"></wic-reroll>
				<wic-reroll id="@blank-for" for=" "></wic-reroll>
				<wic-reroll id="@wrong-for" for="@choice" result="2"></wic-reroll>
				<my-choice id="@choice"></my-choice>
				<wic-roll id="@roll" counter="@gold" min="1" max="6" limit="{@rules:limit}"
					reroll-limit="{@rules:reroll-limit}" lock="@blocked"></wic-roll>
				<wic-clipboard id="@rules" result="2 + @bonus" limit="3" reroll-limit="1 + @bonus"></wic-clipboard>
			</section>`;
		initializeWicState(discoverTemplates(document, keep), keep);
		const { wicElementsWithTargets, wicElementsConfigurations } = initializeElements(document);
		const get = (id: string) => document.querySelector(`#_kit_${id}`)!;
		const roll = getWicState().rolls.get(get('roll'))!;
		expect([roll.limit, roll.rerollLimit]).toEqual([3, 1]);
		expect(roll.rerolls.size).toBe(4);
		expect(wicElementsWithTargets.get(get('reroll'))).toMatchObject({ kind: 'reroll', roll: get('roll'), result: 2 });
		expect(get('reroll').matches('.locked:not(.error)')).toBe(true);
		expect(get('empty-result').matches('.locked:not(.error)')).toBe(true);
		for (const id of ['bad-result', 'failed-copy']) {
			expect(get(id).matches('.locked.error')).toBe(true);
			expect(get(id).hasAttribute('result')).toBe(false);
		}
		for (const id of ['missing-for', 'blank-for', 'wrong-for']) {
			expect(get(id).matches('.error:not(.locked)')).toBe(true);
			expect(get(id).hasAttribute('for')).toBe(false);
			expect(wicElementsWithTargets.get(get(id))).toMatchObject({ kind: 'reroll', roll: null });
			expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({ source: get(id), attributeName: 'for' }));
		}
		expect(get('reroll').getAttribute('for')).toBe(keep ? '_kit_roll' : null);
		expect(get('reroll').getAttribute('result')).toBe(keep ? '2 + _kit_bonus' : null);
		expect(get('reroll').getAttribute('lock')).toBe(keep ? '_kit_blocked' : null);
		expect(get('empty-result').getAttribute('result')).toBe(keep ? '' : null);
		expect(get('roll').getAttribute('reroll-limit')).toBe(keep ? '1 + _kit_bonus' : null);
		for (const configuration of wicElementsConfigurations.values()) configuration.disposeReactivity?.();
	});

	test('saves the first location match, paired cloner, and outermost eligible summary sources', () => {
		document.body.innerHTML = `
			<template id="parent-choice"><leaf-choice class="match"></leaf-choice></template>
			<template id="leaf-choice"></template>
			<wic-cloner-remover for="creator"></wic-cloner-remover>
			<wic-cloner id="creator" template="parent-choice" location=".slot"></wic-cloner>
			<wic-summary selector=".match"></wic-summary>
			<span id="first-slot" class="slot"></span>
			<span class="slot"></span>
			<parent-choice id="parent" class="match"></parent-choice>
			<leaf-choice id="sibling" class="match"></leaf-choice>
			<div class="match"></div>
			<wic-summary selector=".other"><leaf-choice id="inside" class="match"></leaf-choice></wic-summary>`;

		initializeWicState(discoverTemplates(document), true);
		const { wicElementsWithTargets } = initializeElements(document);

		const creator = document.getElementById('creator')!;
		const cloner = wicElementsWithTargets.get(creator);
		const remover = wicElementsWithTargets.get(document.querySelector('wic-cloner-remover')!);
		const summary = wicElementsWithTargets.get(document.querySelector('wic-summary')!);
		expect(cloner?.kind === 'cloner' && cloner.locationTarget).toBe(document.getElementById('first-slot')!);
		expect(remover?.kind === 'cloner-remover' && remover.cloner).toBe(creator);
		const sources = summary?.kind === 'summary' ? summary.sources : [];
		expect(sources.map(source => source.id)).toEqual(['parent', 'sibling']);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('removes rejected retained attributes after resolving the batch and keeps well-formed unmatched selectors', () => {
		document.body.innerHTML = `
			<template id="my-choice"></template>
			<wic-summary id="summary" selector="["></wic-summary>
			<wic-cloner id="matched" template="my-choice" location="#summary[selector]:not(.error)"></wic-cloner>
			<wic-show id="counter" expression></wic-show>
			<wic-cloner id="counter-location" template="my-choice" location="#counter:not(.error)"></wic-cloner>
			<wic-cloner id="unmatched" template="my-choice" location="#missing"></wic-cloner>
			<wic-cloner-remover id="remover" for="summary"></wic-cloner-remover>`;

		initializeWicState(discoverTemplates(document), true);
		const { wicElementsWithTargets } = initializeElements(document);

		const summary = document.getElementById('summary')!;
		const counter = document.getElementById('counter')!;
		const matched = wicElementsWithTargets.get(document.getElementById('matched')!);
		const counterLocation = wicElementsWithTargets.get(document.getElementById('counter-location')!);
		const unmatched = document.getElementById('unmatched')!;
		expect(matched?.kind === 'cloner' && matched.locationTarget).toBe(summary);
		expect(counterLocation?.kind === 'cloner' && counterLocation.locationTarget).toBe(counter);
		expect(counter.classList.contains('error')).toBe(true);
		expect(summary.hasAttribute('selector')).toBe(false);
		expect(summary.classList.contains('error')).toBe(true);
		const remover = document.getElementById('remover')!;
		expect(remover.hasAttribute('for')).toBe(false);
		expect(remover.classList.contains('error')).toBe(true);
		expect(remover.classList.contains('locked')).toBe(false);
		expect(getWicState().lookupStates('remover')).toMatchObject({ locked: false });
		expect(wicElementsWithTargets.get(unmatched)).toMatchObject({ kind: 'cloner', locationTarget: null });
		expect(unmatched.getAttribute('location')).toBe('#missing');
		expect(unmatched.classList.contains('error')).toBe(true);
		expect(unmatched.classList.contains('locked')).toBe(false);
		expect(getWicState().lookupStates('unmatched')).toMatchObject({ locked: false });
		expect(errorSpy.mock.calls.map(([diagnostic]) => [
			diagnostic.source.id, diagnostic.attributeName, diagnostic.attributeValue,
		])).toEqual([['counter', 'expression', ''], ['summary', 'selector', '['], ['remover', 'for', 'summary']]);
	});

	test('applies constant DOM states after cloner and summary selectors resolve', () => {
		document.body.innerHTML = `
			<template id="my-choice"></template>
			<my-choice id="choice" selectable hidden class="locked"></my-choice>
			<wic-cloner id="creator" template="my-choice" location="#choice[hidden].locked"></wic-cloner>
			<wic-summary id="summary" selector="#choice[hidden].locked"></wic-summary>`;
		initializeWicState(discoverTemplates(document, false), false);

		const { wicElementsWithTargets } = initializeElements(document);

		const choice = document.getElementById('choice')!;
		const cloner = wicElementsWithTargets.get(document.getElementById('creator')!);
		const summary = wicElementsWithTargets.get(document.getElementById('summary')!);
		expect(cloner?.kind === 'cloner' && cloner.locationTarget).toBe(choice);
		expect(summary?.kind === 'summary' && summary.sources).toEqual([choice]);
		expect(choice.hasAttribute('hidden')).toBe(false);
		expect(choice.classList.contains('locked')).toBe(false);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('uses saved cloner IDs and registered instances in later connected batches', () => {
		document.body.innerHTML = `
			<template id="my-choice"></template>
			<wic-cloner id="creator" template="my-choice" location=".target"></wic-cloner>
			<my-choice id="choice" class="target"></my-choice>`;
		initializeWicState(discoverTemplates(document, false), false);
		initializeElements(document);
		const creator = document.getElementById('creator')!;
		const choice = document.getElementById('choice')!;
		creator.id = 'edited';
		choice.id = 'edited-choice';
		const later = document.createElement('section');
		later.innerHTML = '<wic-cloner-remover for="creator"></wic-cloner-remover><wic-summary selector=".target"></wic-summary>';
		document.body.append(later);

		const { wicElementsWithTargets } = initializeElements(later);

		const remover = wicElementsWithTargets.get(later.querySelector('wic-cloner-remover')!);
		const summary = wicElementsWithTargets.get(later.querySelector('wic-summary')!);
		expect(remover?.kind === 'cloner-remover' && remover.cloner).toBe(creator);
		expect(summary?.kind === 'summary' && summary.sources).toEqual([choice]);
		expect(errorSpy).not.toHaveBeenCalled();

		creator.remove();
		const unpaired = document.createElement('wic-cloner-remover');
		unpaired.id = 'unpaired';
		unpaired.setAttribute('for', 'creator');
		document.body.append(unpaired);
		expect(initializeElements(unpaired).wicElementsWithTargets.get(unpaired))
			.toMatchObject({ kind: 'cloner-remover', cloner: null });
		expect(unpaired.classList.contains('error')).toBe(true);
		expect(unpaired.classList.contains('locked')).toBe(false);
		expect(getWicState().lookupStates('unpaired')).toMatchObject({ locked: false });
		expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
			source: unpaired, attributeName: 'for', attributeValue: 'creator',
		}));
	});

	test('locks valid zero and negative limits at the initial clone count', () => {
		document.body.innerHTML = `
			<template id="my-choice"></template>
			<div id="slot"></div>
			<wic-cloner id="zero" template="my-choice" location="#slot" limit="0"></wic-cloner>
			<wic-cloner id="negative" template="my-choice" location="#slot" limit="-1"></wic-cloner>
			<wic-cloner id="unlimited" template="my-choice" location="#slot"></wic-cloner>`;
		initializeWicState(discoverTemplates(document, true), true);
		initializeElements(document);

		expect(document.getElementById('zero')?.getAttribute('limit')).toBe('0');
		expect(document.getElementById('negative')?.getAttribute('limit')).toBe('-1');
		expect(document.querySelectorAll('wic-cloner.locked')).toHaveLength(2);
		expect(document.getElementById('unlimited')?.classList.contains('locked')).toBe(false);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('keeps removed copy sources available to later roots and preserves earlier results', () => {
		document.body.innerHTML = `
			<template id="my-choice"></template>
			<template id="defaults-choice" lock="2"></template>
			<wic-clipboard id="rules" expression-cost="3"></wic-clipboard>
			<my-choice id="first" hide="{rules:expression-cost}"></my-choice>
		`;
		initializeWicState(discoverTemplates(document, false), false);
		const first = document.getElementById('first')!;
		const initial = initializeElements(document).wicElementsConfigurations.get(first)!;
		const hide = initial.attributes.get('hide')!;
		const resolved = hide.resolved;
		expect(hide.resolvedValue).toBe('3');
		expect(document.querySelector('template, wic-clipboard')).toBeNull();

		// Repeated preparation must ignore later edits to already published attributes.
		first.setAttribute('hide', 'edited');
		const repeated = initializeElements(first);
		expect(repeated.wicElementsConfigurations.size).toBe(0);
		expect(repeated.wicElementsWithTargets.size).toBe(0);

		const later = document.createElement('my-choice');
		later.setAttribute('hide', '{rules:expression-cost}');
		later.setAttribute('lock', '{defaults-choice:lock}');
		const fragment = document.createDocumentFragment();
		fragment.append(later);
		const { wicElementsConfigurations } = initializeElements(fragment);

		expect(Array.from(wicElementsConfigurations.keys())).toEqual([later]);
		expect(wicElementsConfigurations.get(later)?.attributes.get('hide')?.resolvedValue).toBe('3');
		expect(wicElementsConfigurations.get(later)?.attributes.get('lock')?.resolvedValue).toBe('2');
		expect(initial.attributes.get('hide')).toBe(hide);
		expect(hide.resolved).toBe(resolved);
		expect(first.getAttribute('hide')).toBe('edited');
		expect(errorSpy).not.toHaveBeenCalled();
	});
});
