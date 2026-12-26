import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { createEffect, createRoot, flush } from '@solidjs/signals';
import { Window } from 'happy-dom';
import { diagnostics } from '../src/diagnostics.ts';
import { initializeClicks } from '../src/clicks.ts';
import { readClonerRemoverSettings, readClonerSettings } from '../src/cloning.ts';
import type { CapturedAttributes } from '../src/configuration-data.ts';
import { initializeElements } from '../src/elements-initialization.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import { getWicState, initializeWicState } from '../src/wic-state.ts';

describe('cloning settings', () => {
	let window: Window;
	let document: Document;
	let errorSpy: Mock<typeof diagnostics.error>;

	beforeEach(() => {
		window = new Window();
		document = window.document as unknown as Document;
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(() => {});
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		await window.happyDOM.close();
	});

	function captureValues(values: Record<string, string>): CapturedAttributes {
		return new Map(Object.entries(values).map(([name, value]) => [name, {
			kind: undefined, originalValue: value, resolvedValue: value,
		}]));
	}

	test('requires the exact saved template ID after scope substitution', () => {
		document.body.innerHTML = '<template id="_trip_Gear"></template>';
		const templates = discoverTemplates(document, false);
		const cloner = document.createElement('wic-cloner');
		const matching = captureValues({ template: '@Gear' });
		matching.get('template')!.resolvedValue = '_trip_Gear';
		const differentCase = captureValues({ template: '@gear' });
		differentCase.get('template')!.resolvedValue = '_trip_gear';

		const settings = readClonerSettings(cloner, matching, templates);
		const rejected = readClonerSettings(cloner, differentCase, templates);

		expect(settings.template).toBe(templates.get('_trip_gear')!);
		expect(rejected).toMatchObject({ template: null });
		expect(differentCase.get('template')?.rejected).toBe(true);
		expect(errorSpy).toHaveBeenCalledTimes(1);
		expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
			source: cloner, attributeName: 'template', attributeValue: '@gear', details: { resolvedValue: '_trip_gear' },
		}));
	});

	test('saves valid choices and falls back on missing or rejected choices', () => {
		const cloner = document.createElement('wic-cloner');
		const remover = document.createElement('wic-cloner-remover');
		const templates = new Map();

		expect(readClonerSettings(cloner, captureValues({ mode: 'sibling', order: 'before' }), templates))
			.toMatchObject({ mode: 'sibling', order: 'before' });
		expect(readClonerSettings(cloner, captureValues({ mode: '', order: ' \t ' }), templates))
			.toMatchObject({ mode: 'child', order: 'after' });
		expect(readClonerSettings(cloner, captureValues({ mode: ' sibling ', order: 'first' }), templates))
			.toMatchObject({ mode: 'child', order: 'after' });
		expect(readClonerRemoverSettings(remover, captureValues({})))
			.toMatchObject({ order: 'last' });
		expect(readClonerRemoverSettings(remover, captureValues({ order: ' \t ' })))
			.toMatchObject({ order: 'last' });
		expect(readClonerRemoverSettings(remover, captureValues({ order: 'first' })))
			.toMatchObject({ order: 'first' });
		expect(readClonerRemoverSettings(remover, captureValues({ order: 'before' })))
			.toMatchObject({ order: 'last' });
		expect(errorSpy.mock.calls.map(([diagnostic]) => diagnostic.attributeName)).toEqual(['mode', 'order', 'order']);
	});
});

describe('cloner clicks', () => {
	let window: Window;
	let document: Document;
	let errors: Mock<typeof diagnostics.error>;

	beforeEach(() => {
		window = new Window();
		document = window.document as unknown as Document;
		errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	});

	afterEach(async () => {
		// Include detached retained roots and configurations created by later cloner actions.
		const elements = new Set<Element>(document.querySelectorAll('*'));
		for (const source of getWicState().sources.values()) {
			elements.add(source.element);
			for (const descendant of source.element.querySelectorAll('*')) elements.add(descendant);
		}
		for (const element of elements) {
			const configuration = getWicState().preparedElements.get(element);
			if (configuration && configuration !== 'other') configuration.disposeReactivity?.();
		}
		flush();
		errors.mockRestore();
		await window.happyDOM.close();
	});

	function start(markup: string, keepConfigurations = false): void {
		document.body.innerHTML = markup;
		initializeWicState(discoverTemplates(document, keepConfigurations), keepConfigurations);
		initializeElements(document);
		initializeClicks(document);
	}

	function element(id: string): HTMLElement {
		return document.getElementById(id)!;
	}

	function click(id: string): void {
		element(id).click();
		flush();
	}

	function appliedLimit(cloner: Element): number | null {
		return getWicState().cloners.get(cloner)!.configuration.limit;
	}

	function add(markup: string): HTMLElement {
		const section = document.createElement('section');
		section.innerHTML = markup;
		document.body.append(section);
		initializeElements(section);
		return section;
	}

	test('creates empty keep-content clones with forwarded argument defaults', () => {
		start(`
			<template id="base-offer" keep-content arguments="PRICE" title="PRICE"><b>Skipped</b></template>
			<template id="shop-offer" inherit="base-offer" arguments="COST: 8" with="PRICE: COST"></template>
			<div id="slot"></div>
			<wic-cloner id="create" template="shop-offer" location="#slot"></wic-cloner>
		`);
		click('create');
		const clone = element('slot').firstElementChild!;
		expect(clone.getAttribute('title')).toBe('8');
		expect(clone.childNodes.length).toBe(0);
		expect(errors).not.toHaveBeenCalled();
	});

	test.each([
		['child', 'before', ['my-choice', 'i', 'b']],
		['child', 'after', ['i', 'b', 'my-choice']],
		['sibling', 'before', ['my-choice', 'div', 'p']],
		['sibling', 'after', ['div', 'my-choice', 'p']],
		['invalid', 'invalid', ['i', 'b', 'my-choice']],
		['', '', ['i', 'b', 'my-choice']],
	])('places clones with mode=%s and order=%s', (mode, order, expected) => {
		start(`
			<template id="my-choice"><span>Created</span></template>
			<section id="container"><div id="slot"><i></i><b></b></div><p></p></section>
			<wic-cloner id="create" template="my-choice" location="#slot"
				${mode ? `mode="${mode}"` : ''} ${order ? `order="${order}"` : ''}></wic-cloner>
		`);
		click('create');
		const parent = element(mode === 'sibling' ? 'container' : 'slot');
		expect(Array.from(parent.children, child => child.localName)).toEqual(expected);
		expect(document.querySelector('my-choice')?.textContent).toBe('Created');
		expect(element('create').classList.contains('error')).toBe(false);
	});

	test('continues an enclosing index scope with a nonzero start through clone insertion, removal and reset', () => {
		start(`
			<template id="my-choice"></template>
			<template id="my-branch"><my-choice id="leaf$"></my-choice></template>
			<template id="my-clone">
				<my-branch id="branch$" $></my-branch>
				<my-choice id="sibling$" $></my-choice>
			</template>
			<div id="slot" index="5"><my-choice id="initial$" $></my-choice></div>
			<wic-cloner id="create" template="my-clone" location="#initial5" mode="sibling" order="before"></wic-cloner>
			<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
			<wic-reset id="reset"></wic-reset>
		`);
		const slot = element('slot');
		const instanceIds = () => Array.from(slot.querySelectorAll('my-branch, my-choice'), instance => instance.id);
		expect(slot.hasAttribute('index')).toBe(false);
		expect(instanceIds()).toEqual(['initial5']);

		slot.setAttribute('index', '42');
		click('create');
		expect(instanceIds()).toEqual(['branch6', 'leaf6', 'sibling7', 'initial5']);
		click('remove');
		expect(instanceIds()).toEqual(['initial5']);
		click('create');
		expect(instanceIds()).toEqual(['branch8', 'leaf8', 'sibling9', 'initial5']);
		click('reset');
		expect(instanceIds()).toEqual(['initial5']);
		click('create');
		expect(instanceIds()).toEqual(['branch10', 'leaf10', 'sibling11', 'initial5']);
		expect(errors).not.toHaveBeenCalled();
	});

	test('keeps a connected location and retries the saved selector when it disappears', () => {
		start(`
			<template id="my-choice"></template>
			<div id="original" class="slot"></div>
			<wic-cloner id="create" template="my-choice" location=".slot"></wic-cloner>
		`);
		const original = element('original');
		const earlier = document.createElement('div');
		earlier.className = 'slot';
		original.before(earlier);
		element('create').setAttribute('location', '#edited');
		click('create');
		expect(original.querySelectorAll('my-choice')).toHaveLength(1);
		expect(earlier.children).toHaveLength(0);
		original.remove();
		click('create');
		expect(earlier.querySelectorAll('my-choice')).toHaveLength(1);
		expect(element('create').classList.contains('error')).toBe(false);
		earlier.remove();
		click('create');
		expect(element('create').matches('.error:not(.locked)')).toBe(true);
		const replacement = document.createElement('div');
		replacement.className = 'slot';
		document.body.append(replacement);
		click('create');
		expect(replacement.querySelectorAll('my-choice')).toHaveLength(1);
		expect(element('create').classList.contains('error')).toBe(false);
		expect(errors).not.toHaveBeenCalled();
	});

	test('recovers from an initially missing location on a later click', () => {
		start(`
			<template id="my-choice"></template>
			<wic-cloner id="create" template="my-choice" location="#slot"></wic-cloner>
			<wic-show id="lock-state" expression="locked('create')"></wic-show>
		`);
		expect(element('create').matches('.error:not(.locked)')).toBe(true);
		expect(element('lock-state').textContent).toBe('false');
		click('create');
		expect(document.querySelector('my-choice')).toBeNull();
		add('<div id="slot"></div>');
		click('create');
		expect(element('slot').querySelectorAll('my-choice')).toHaveLength(1);
		expect(element('create').classList.contains('error')).toBe(false);
		expect(element('lock-state').textContent).toBe('false');
		expect(errors).not.toHaveBeenCalled();
	});

	test('reports an insertion failure independently of the lock and clears the error on retry', () => {
		start(`
			<template id="my-choice"></template><div id="slot"></div>
			<wic-cloner id="create" template="my-choice" location="#slot" limit="1"></wic-cloner>
			<wic-show id="lock-state" expression="locked('create')"></wic-show>
		`);
		const slot = element('slot');
		const cloner = element('create');
		const insert = spyOn(slot, 'insertBefore').mockImplementationOnce(() => {
			throw new Error('Insertion failed');
		});
		try {
			click('create');
		} finally {
			insert.mockRestore();
		}
		expect(slot.children).toHaveLength(0);
		expect(cloner.matches('.error:not(.locked)')).toBe(true);
		expect(element('lock-state').textContent).toBe('false');
		expect(errors.mock.calls).toEqual([[expect.objectContaining({
			source: cloner, attributeName: 'location', attributeValue: '#slot',
			reason: expect.stringContaining('Insertion failed'),
		})]]);

		add('<div></div>');
		expect(cloner.matches('.error:not(.locked)')).toBe(true);
		click('create');
		expect(slot.querySelectorAll('my-choice')).toHaveLength(1);
		expect(cloner.matches('.locked:not(.error)')).toBe(true);
		expect(element('lock-state').textContent).toBe('true');
		expect(errors).toHaveBeenCalledTimes(1);
	});

	test('reactively locks an uncapped cloner and leaves its remover able to act', () => {
		start(`
			<template id="my-choice"></template><div id="slot"></div>
			<my-choice id="block" selectable></my-choice>
			<wic-cloner id="create" template="my-choice" location="#slot" lock="selected('block')"></wic-cloner>
			<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
			<wic-show id="lock-state" expression="locked('create')"></wic-show>
		`);
		const cloner = element('create');
		const slot = element('slot');
		const lockState = element('lock-state');
		expect(cloner.classList.contains('locked')).toBe(false);
		expect(lockState.textContent).toBe('false');
		click('create');
		expect(slot.children).toHaveLength(1);

		click('block');
		expect(cloner.matches('.locked:not(.error)')).toBe(true);
		expect(lockState.textContent).toBe('true');
		click('create');
		expect(slot.children).toHaveLength(1);
		click('remove');
		expect(slot.children).toHaveLength(0);

		click('block');
		expect(cloner.classList.contains('locked')).toBe(false);
		expect(lockState.textContent).toBe('false');
		click('create');
		expect(slot.children).toHaveLength(1);
		expect(errors).not.toHaveBeenCalled();
	});

	test('holds a remover lock through freeze and settles it before evaluating a click count', () => {
		using rounding = spyOn(Math, 'round');
		start(`
			<template id="my-choice" selectable></template><div id="slot"></div>
			<my-choice id="hold"></my-choice>
			<my-choice id="block-removal"></my-choice>
			<my-choice id="block-cloning"></my-choice>
			<my-choice id="fault"></my-choice>
			<wic-cloner id="create" template="my-choice" location="#slot"
				lock="selected('block-cloning')" freeze="selected('hold')"></wic-cloner>
			<wic-cloner-remover id="remove" for="create" count="round(1.25)"
				lock="selected('fault') ? selected('missing') : selected('hold') || selected('block-removal')"></wic-cloner-remover>
			<wic-show id="locks" expression="locked('create') + ':' + locked('remove')"></wic-show>
		`);
		const slot = element('slot');
		const remover = element('remove');
		const locks = element('locks');
		click('create');
		expect(locks.textContent).toBe('false:false');
		click('hold');
		expect(remover.matches('.frozen:not(.locked)')).toBe(true);
		click('block-removal');
		expect(remover.matches('.frozen:not(.locked)')).toBe(true);
		expect(locks.textContent).toBe('false:false');
		click('remove');
		expect(slot.children).toHaveLength(1);
		expect(rounding).not.toHaveBeenCalledWith(1.25);

		element('hold').click();
		click('remove');
		expect(remover.matches('.locked:not(.frozen)')).toBe(true);
		expect(locks.textContent).toBe('false:true');
		expect(slot.children).toHaveLength(1);
		expect(rounding).not.toHaveBeenCalledWith(1.25);
		click('create');
		expect(slot.children).toHaveLength(2);

		click('block-cloning');
		expect(locks.textContent).toBe('true:true');
		element('fault').click();
		click('remove');
		expect(locks.textContent).toBe('true:false');
		expect(slot.children).toHaveLength(1);
		expect(rounding.mock.calls.filter(([value]) => value === 1.25)).toHaveLength(1);
		expect(errors).toHaveBeenCalledWith(expect.objectContaining({ source: remover, attributeName: 'lock' }));
	});

	test.each(['limit', 'limit=""', 'limit=" \t "'])('keeps %s and leaves the cloner uncapped', limitAttribute => {
		start(`
			<template id="my-choice"></template><div id="slot"></div>
			<wic-cloner id="create" template="my-choice" location="#slot" ${limitAttribute}></wic-cloner>
		`, true);
		const cloner = element('create');
		expect(cloner.getAttribute('limit')).toBe('');
		expect(appliedLimit(cloner)).toBeNull();
		click('create');
		click('create');
		expect(element('slot').children).toHaveLength(2);
		expect(cloner.classList.contains('locked')).toBe(false);
		expect(cloner.classList.contains('error')).toBe(false);
		expect(errors).not.toHaveBeenCalled();
	});

	test.each([
		['failed copy', 'limit="{missing:expression-cap}"', '{missing:expression-cap}'],
		['syntax error', 'limit="1 +"', '1 +'],
	])('reports and discards a limit with %s', (_, limitAttribute, authoredValue) => {
		start(`
			<template id="my-choice"></template><div id="slot"></div>
			<wic-cloner id="create" template="my-choice" location="#slot" ${limitAttribute}></wic-cloner>
		`, true);
		const cloner = element('create');
		expect(cloner.hasAttribute('limit')).toBe(false);
		click('create');
		click('create');
		expect(element('slot').children).toHaveLength(2);
		expect(cloner.classList.contains('locked')).toBe(false);
		expect(cloner.classList.contains('error')).toBe(false);
		expect(errors.mock.calls).toEqual([[expect.objectContaining({
			source: cloner, attributeName: 'limit', attributeValue: authoredValue, reason: expect.stringMatching(/\S/),
		})]]);
	});

	test.each([
		['evaluation error', "selected('missing') ? 0 : 1"],
		['fraction', '1 / 2'],
		['non-finite result', '1 / 0'],
		['numeric string', "'0'"],
		['boolean', 'false'],
	])('keeps the limit expression and the previous cap after a runtime %s', async (_, invalidResult) => {
		const expression = `selected('strict') ? 2 : selected('loose') ? 3 : (${invalidResult})`;
		start(`
			<template id="my-choice"></template>
			<my-choice id="strict" selectable></my-choice>
			<my-choice id="loose" selectable></my-choice>
			<div id="slot"></div>
			<wic-cloner id="create" template="my-choice" location="#slot" limit="${expression}"></wic-cloner>
		`, true);
		const cloner = element('create');
		const slot = element('slot');
		expect(appliedLimit(cloner)).toBeNull();
		expect(cloner.getAttribute('limit')).toBe(expression);
		expect(errors).toHaveBeenCalledWith(expect.objectContaining({
			source: cloner, attributeName: 'limit', attributeValue: expression, reason: expect.stringMatching(/\S/),
		}));

		for (let index = 0; index < 3; index += 1) click('create');
		expect(slot.children).toHaveLength(3);
		const retained = [slot.children[0]!, slot.children[1]!];
		const third = slot.children[2]!;
		click('strict');
		await Promise.resolve();
		expect(appliedLimit(cloner)).toBe(2);
		expect(Array.from(slot.children)).toEqual(retained);
		expect(third.isConnected).toBe(false);
		expect(cloner.classList.contains('locked')).toBe(true);

		errors.mockClear();
		click('strict');
		await Promise.resolve();
		expect(appliedLimit(cloner)).toBe(2);
		expect(cloner.getAttribute('limit')).toBe(expression);
		expect(errors).toHaveBeenCalledWith(expect.objectContaining({
			source: cloner, attributeName: 'limit', attributeValue: expression, reason: expect.stringMatching(/\S/),
		}));
		click('create');
		expect(Array.from(slot.children)).toEqual(retained);

		click('loose');
		click('create');
		expect(appliedLimit(cloner)).toBe(3);
		expect(slot.children).toHaveLength(3);
	});

	test('enforces only the settled limit and removes the newest in-document clones', async () => {
		start(`
			<template id="my-choice"></template>
			<template id="my-clone" force-select="true" contributions="tokens += 1"></template>
			<my-choice id="dip" selectable contributions="demand += 2"></my-choice>
			<my-choice id="relief" force-select="demand > 0 && !selected('cut')"
				lock="selected('cut')" contributions="relief += 2"></my-choice>
			<my-choice id="cut" selectable></my-choice>
			<div id="slot"></div>
			<wic-cloner id="create" template="my-clone" location="#slot" limit="5 - demand + relief" order="before"></wic-cloner>
			<wic-show id="tokens" expression="tokens"></wic-show>
		`);
		for (let index = 0; index < 5; index += 1) click('create');
		const slot = element('slot');
		const initial = Array.from(slot.children);
		const { readCounterTotal } = getWicState();
		const observedLimits: number[] = [];
		const dispose = createRoot(dispose => {
			createEffect(() => 5 - readCounterTotal('demand') + readCounterTotal('relief'), value => {
				observedLimits.push(value);
			});
			return dispose;
		});
		try {
			flush();
			click('dip');
			await Promise.resolve();
			expect(observedLimits).toEqual([5, 3, 5]);
			expect(Array.from(slot.children)).toEqual(initial);
		} finally {
			dispose();
		}

		// The detached root still contributes and will sit between two removals in creation order.
		const detached = initial[0]!;
		detached.remove();
		click('create');
		const newest = slot.firstElementChild!;
		slot.append(newest);
		const removedRoots: Node[] = [];
		const recordRemovals = (records: MutationRecord[]) => {
			for (const record of records) removedRoots.push(...Array.from(record.removedNodes));
		};
		const observer = new document.defaultView!.MutationObserver(recordRemovals);
		observer.observe(slot, { childList: true });
		click('cut');
		await Promise.resolve();
		recordRemovals(observer.takeRecords());
		observer.disconnect();
		expect(appliedLimit(element('create'))).toBe(3);
		expect(removedRoots).toEqual([newest, initial[1]!]);
		expect(Array.from(slot.children)).toEqual(initial.slice(2));
		expect(getWicState().sources.has(newest.id)).toBe(false);
		expect(getWicState().sources.has(initial[1]!.id)).toBe(false);
		expect(getWicState().sources.has(detached.id)).toBe(true);
		expect(element('tokens').textContent).toBe('4');
		expect(element('create').classList.contains('locked')).toBe(true);
		expect(errors).not.toHaveBeenCalled();
	});

	test('removes one excess batch before rechecking the cap from its withdrawn contributions', async () => {
		start(`
			<template id="my-choice"></template>
			<template id="my-clone" force-select="true" contributions="tokens += 1"></template>
			<my-choice id="cut" selectable></my-choice>
			<div id="slot"></div>
			<wic-cloner id="create" template="my-clone" location="#slot"
				limit="selected('cut') ? (tokens >= 5 ? 3 : tokens == 4 ? 4 : 1) : 5"></wic-cloner>
			<wic-show id="tokens" expression="tokens"></wic-show>
		`);
		for (let index = 0; index < 5; index += 1) click('create');
		const slot = element('slot');
		const oldest = slot.firstElementChild!;
		expect(element('tokens').textContent).toBe('5');

		// Taking both excess roots brings tokens to three and triggers a second removal batch.
		// At four tokens the cap reads four, so settling after one root would stop cleanup early.
		click('cut');
		await Promise.resolve();
		expect(Array.from(slot.children)).toEqual([oldest]);
		expect(appliedLimit(element('create'))).toBe(1);
		expect(element('tokens').textContent).toBe('1');
		expect(element('create').classList.contains('locked')).toBe(true);
		expect(errors).not.toHaveBeenCalled();
	});

	test('holds a frozen cap and drains the thawed limit before a remover can act', async () => {
		start(`
			<template id="my-choice"></template>
			<my-choice id="hold" selectable></my-choice>
			<my-choice id="budget" selectable contributions="capacity += 2"></my-choice>
			<div id="slot"></div>
			<wic-cloner id="create" template="my-choice" location="#slot" limit="3 + capacity"
				freeze="selected('hold')"></wic-cloner>
			<wic-cloner-remover id="remove" for="create" order="first"></wic-cloner-remover>
		`);
		click('budget');
		for (let index = 0; index < 4; index += 1) click('create');
		const slot = element('slot');
		const clones = Array.from(slot.children);
		const cloner = element('create');
		const remover = element('remove');
		click('hold');
		click('budget');
		await Promise.resolve();
		expect(appliedLimit(cloner)).toBe(5);
		for (const control of [cloner, remover]) {
			expect(control.classList.contains('frozen')).toBe(true);
			expect(control.classList.contains('locked')).toBe(false);
			control.click();
			flush();
			expect(Array.from(slot.children)).toEqual(clones);
		}

		click('hold');
		click('remove');
		expect(appliedLimit(cloner)).toBe(3);
		expect(Array.from(slot.children)).toEqual(clones.slice(1, 3));
		expect(cloner.classList.contains('frozen')).toBe(false);
		expect(remover.classList.contains('frozen')).toBe(false);
		expect(errors).not.toHaveBeenCalled();
	});

	test.each(['lock="tokens"', 'limit="1"'])('holds both locks during frozen clone removal with %s', attribute => {
		start(`
			<template id="my-container"><div class="inner-slot"></div></template>
			<template id="my-choice" force-select="true" contributions="tokens += 1"></template>
			<template id="my-switch"></template>
			<my-switch id="hold" selectable></my-switch><div id="slot"></div>
			<wic-cloner id="create-container" template="my-container" location="#slot"></wic-cloner>
			<wic-cloner-remover id="remove-container" for="create-container"></wic-cloner-remover>
			<wic-cloner id="create" template="my-choice" location=".inner-slot" ${attribute}
				freeze="selected('hold')"></wic-cloner>
			<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
			<wic-show id="locks" expression="locked('create') + ':' + locked('remove')"></wic-show>
		`);
		click('create-container');
		click('create');
		const cloner = element('create');
		const remover = element('remove');
		const locks = element('locks');
		expect(element('slot').querySelectorAll('my-choice')).toHaveLength(1);
		expect(locks.textContent).toBe('true:false');

		click('hold');
		click('remove-container');
		expect(element('slot').children).toHaveLength(0);
		expect(cloner.matches('.frozen.locked')).toBe(true);
		expect(remover.matches('.frozen:not(.locked)')).toBe(true);
		expect(locks.textContent).toBe('true:false');

		click('hold');
		expect(cloner.matches(':not(.frozen):not(.locked)')).toBe(true);
		expect(remover.matches('.locked:not(.frozen)')).toBe(true);
		expect(locks.textContent).toBe('false:true');
		expect(errors).not.toHaveBeenCalled();
	});

	test('suspends queued removal when the lower cap freezes the cloner in the same flush', async () => {
		start(`
			<template id="my-choice"></template>
			<my-choice id="cut" selectable></my-choice>
			<my-choice id="allow" selectable></my-choice>
			<div id="slot"></div>
			<wic-cloner id="create" template="my-choice" location="#slot" limit="selected('cut') ? 3 : 5"
				freeze="locked('create') && !selected('allow')"></wic-cloner>
		`);
		for (let index = 0; index < 4; index++) click('create');
		const cloner = element('create');
		const slot = element('slot');
		const clones = Array.from(slot.children);

		click('cut');
		await Promise.resolve();
		expect(appliedLimit(cloner)).toBe(3);
		expect(cloner.matches('.locked.frozen')).toBe(true);
		expect(Array.from(slot.children)).toEqual(clones);

		click('allow');
		await Promise.resolve();
		expect(cloner.classList.contains('frozen')).toBe(false);
		expect(cloner.classList.contains('locked')).toBe(true);
		expect(Array.from(slot.children)).toEqual(clones.slice(0, 3));
		expect(errors).not.toHaveBeenCalled();
	});

	test('publishes a cached zero cap in the ordinary settling phase on startup and reset', () => {
		const rounding = spyOn(Math, 'round');
		try {
			start(`
				<template id="my-choice"></template><div id="slot"></div>
				<my-choice id="choice" selectable force-select="!locked('create')"></my-choice>
				<wic-cloner id="create" template="my-choice" location="#slot" limit="round(0.25)"
					freeze="locked('create')"></wic-cloner>
				<wic-reset id="reset"></wic-reset>
			`);
			const cloner = element('create');
			const choice = element('choice');
			expect(appliedLimit(cloner)).toBe(0);
			expect(cloner.matches('.locked.frozen')).toBe(true);
		expect(getWicState().lookupStates('choice')).toMatchObject({ selected: false, forceSelected: false });
			click('choice');
		expect(choice.classList.contains('selected')).toBe(true);

			click('reset');
			expect(appliedLimit(cloner)).toBe(0);
			expect(cloner.matches('.locked.frozen')).toBe(true);
		expect(getWicState().lookupStates('choice')).toMatchObject({ selected: false, forceSelected: false });
			expect(rounding.mock.calls.filter(([value]) => value === 0.25)).toHaveLength(1);
		} finally {
			rounding.mockRestore();
		}
	});

	test('refreshes shared state calls when a remover resumes evaluation after deleting a clone', () => {
		const expression = "enabled > 0 && locked('gate')";
		start(`
			<template id="my-choice"></template>
			<template id="gate-holder"><my-choice id="gate" lock="true"></my-choice></template>
			<my-choice id="enable" selectable contributions="enabled += 1"></my-choice>
			<div id="slot"></div>
			<wic-cloner id="create" template="gate-holder" location="#slot"></wic-cloner>
			<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
			<my-choice id="watch" selectable lock="${expression}"></my-choice>
			<wic-show id="display" expression="${expression}"></wic-show>
		`);
		click('create');
		click('enable');
		expect(element('watch').classList.contains('locked')).toBe(true);
		expect(element('display').textContent).toBe('true');
		expect(errors).not.toHaveBeenCalled();

		click('remove');
		expect(document.getElementById('gate')).toBeNull();
		expect(element('watch').classList.contains('locked')).toBe(false);
		expect(element('display').matches('.error')).toBe(true);
		expect(element('display').textContent).toBe('');
		expect(errors.mock.calls.map(([error]) => [error.source.id, error.attributeName]).sort()).toEqual([
			['display', 'expression'], ['watch', 'lock'],
		]);
	});

	test('locked and frozen read the cloner and remover by their saved IDs', () => {
		start(`
			<template id="my-choice"></template>
			<my-choice id="freeze" selectable></my-choice>
			<wic-show id="locks"
				expression="locked('create') + ':' + locked('remove') + ':' + locked('unpaired')"></wic-show>
			<wic-show id="freezes"
				expression="frozen('create') + ':' + frozen('remove') + ':' + frozen('unpaired')"></wic-show>
			<div id="slot"></div>
			<wic-cloner id="create" template="my-choice" location="#slot" limit="1" freeze="selected('freeze')"></wic-cloner>
			<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
			<wic-cloner-remover id="unpaired" for="missing"></wic-cloner-remover>
		`);
		const locks = element('locks');
		const freezes = element('freezes');
		expect(locks.textContent).toBe('false:true:false');
		expect(freezes.textContent).toBe('false:false:false');
		expect(element('remove').classList.contains('locked')).toBe(true);
		expect(element('unpaired').classList.contains('error')).toBe(true);
		expect(element('unpaired').classList.contains('locked')).toBe(false);
		element('create').id = 'edited-create';
		element('remove').id = 'edited-remove';
		click('edited-create');
		expect(locks.textContent).toBe('true:false:false');
		click('unpaired');
		click('freeze');
		expect(locks.textContent).toBe('true:false:false');
		expect(freezes.textContent).toBe('true:true:false');
		click('edited-remove');
		expect(element('slot').children).toHaveLength(1);
		click('freeze');
		expect(freezes.textContent).toBe('false:false:false');
		click('edited-remove');
		expect(locks.textContent).toBe('false:true:false');
		expect(errors.mock.calls).toEqual([[expect.objectContaining({
			source: element('unpaired'), attributeName: 'for', attributeValue: 'missing',
		})]]);
	});

	test.each(['first', 'last'])('removes one retained clone in %s creation order even when detached', order => {
		start(`
			<template id="my-choice" force-select="true" contributions="gold += 1"></template>
			<div id="slot"></div>
			<wic-cloner id="create" template="my-choice" location="#slot" limit="2" order="before"></wic-cloner>
			<wic-cloner-remover id="remove" for="create" order="${order}"></wic-cloner-remover>
			<wic-show id="total" expression="gold"></wic-show>
		`);
		expect(element('remove').classList.contains('locked')).toBe(true);
		click('create');
		const first = element('slot').firstElementChild!;
		click('create');
		const second = element('slot').firstElementChild!;
		expect(second).not.toBe(first);
		expect(element('create').classList.contains('locked')).toBe(true);
		click('create');
		expect(element('slot').children).toHaveLength(2);
		const chosen = order === 'first' ? first : second;
		const survivor = order === 'first' ? second : first;
		chosen.remove();
		// External removal retains its contribution and removal order, but frees the live limit.
		expect(element('total').textContent).toBe('2');
		click('create');
		expect(element('slot').children).toHaveLength(2);
		expect(element('total').textContent).toBe('3');
		// For last order the newest third clone must be removed first, leaving the detached second retained.
		click('remove');
		expect(element('total').textContent).toBe('2');
		expect(survivor.isConnected).toBe(true);
		if (order === 'first') {
			expect(element('slot').children).toHaveLength(2);
		} else {
			expect(element('slot').children).toHaveLength(1);
			click('remove');
			expect(element('total').textContent).toBe('1');
			expect(survivor.isConnected).toBe(true);
		}
		for (let remaining = order === 'first' ? 2 : 1; remaining > 0; remaining -= 1) click('remove');
		expect(element('total').textContent).toBe('0');
		expect(element('remove').classList.contains('locked')).toBe(true);
		expect(element('create').classList.contains('locked')).toBe(false);
	});

	test.each(['', 'invalid'])('defaults remover order=%s to the last created clone', order => {
		start(`
			<template id="my-choice"></template><div id="slot"></div>
			<wic-cloner id="create" template="my-choice" location="#slot"></wic-cloner>
			<wic-cloner-remover id="remove" for="create" ${order ? `order="${order}"` : ''}></wic-cloner-remover>
		`);
		click('create');
		const first = element('slot').firstElementChild!;
		click('create');
		click('remove');
		expect(Array.from(element('slot').children)).toEqual([first]);
	});

	test.each(['first', 'last'])('removes multiple retained clones in %s creation order', order => {
		start(`
			<template id="my-choice" force-select="true" contributions="gold += 1"></template>
			<div id="slot"></div>
			<wic-cloner id="create" template="my-choice" location="#slot" order="before"></wic-cloner>
			<wic-cloner-remover id="remove" for="create" order="${order}" count="gold - 2"></wic-cloner-remover>
			<wic-show id="total" expression="gold"></wic-show>
		`);
		const slot = element('slot');
		for (let index = 0; index < 4; index += 1) click('create');
		const [fourth, third, second, first] = Array.from(slot.children);
		second!.remove();
		expect(element('total').textContent).toBe('4');

		click('remove');
		expect(Array.from(slot.children)).toEqual(order === 'first' ? [fourth!, third!] : [first!]);
		expect(element('total').textContent).toBe('2');
		expect(errors).not.toHaveBeenCalled();
	});

	test.each(['5', "'all'"])('count=%s removes every retained clone when it covers the retained count', count => {
		start(`
			<template id="my-choice" force-select="true" contributions="gold += 1"></template>
			<div id="slot"></div>
			<wic-cloner id="create" template="my-choice" location="#slot"></wic-cloner>
			<wic-cloner-remover id="remove" for="create" count="${count}"></wic-cloner-remover>
			<wic-show id="total" expression="gold"></wic-show>
		`);
		click('create');
		click('create');
		const slot = element('slot');
		slot.firstElementChild!.remove();

		click('remove');
		expect(slot.children).toHaveLength(0);
		expect(element('total').textContent).toBe('0');
		expect(element('remove').classList.contains('locked')).toBe(true);
		expect(errors).not.toHaveBeenCalled();
	});

	test.each([
		['blank count', '   ', false],
		['discarded count', '1 +', true],
	])('removes one clone with a %s', (_, count, discarded) => {
		start(`
			<template id="my-choice"></template><div id="slot"></div>
			<wic-cloner id="create" template="my-choice" location="#slot"></wic-cloner>
			<wic-cloner-remover id="remove" for="create" count="${count}"></wic-cloner-remover>
		`);
		const remover = element('remove');
		click('create');
		const first = element('slot').firstElementChild!;
		click('create');
		click('remove');

		expect(Array.from(element('slot').children)).toEqual([first]);
		expect(remover.classList.contains('error')).toBe(false);
		expect(errors.mock.calls).toEqual(discarded ? [[expect.objectContaining({
			source: remover, attributeName: 'count', attributeValue: count, reason: expect.stringMatching(/\S/),
		})]] : []);
	});

	test.each(['5 / 2', "selected('missing')"])('logs count failure from %s and clears it on zero or reset', failure => {
		const count = `selected('use-zero') ? 0 : ${failure}`;
		let errorClassChanges = 0;
		window.customElements.define('wic-cloner-remover', class extends window.HTMLElement {
			static observedAttributes = ['class'];

			attributeChangedCallback(_name: string, previous: string | null): void {
				const hadError = previous?.split(/\s+/).includes('error') ?? false;
				if (hadError === this.classList.contains('error')) return;
				errorClassChanges++;
				element('create').click();
			}
		});
		start(`
			<template id="my-choice"></template><div id="slot"></div>
			<my-choice id="use-zero" selectable></my-choice>
			<wic-cloner id="create" template="my-choice" location="#slot"></wic-cloner>
			<wic-cloner-remover id="remove" for="create" count="${count}"></wic-cloner-remover>
			<wic-reset id="reset"></wic-reset>
		`);
		const remover = element('remove');
		const slot = element('slot');
		click('remove');
		click('create');
		click('create');
		const clones = Array.from(slot.children);
		expect(clones).toHaveLength(2);
		expect(remover.classList.contains('error')).toBe(false);
		expect(errors).not.toHaveBeenCalled();

		click('remove');
		expect(Array.from(slot.children)).toEqual(clones);
		expect(remover.classList.contains('error')).toBe(true);
		expect(errorClassChanges).toBe(1);
		const diagnostic = expect.objectContaining({
			source: remover, attributeName: 'count', attributeValue: count, reason: expect.stringMatching(/\S/),
		});
		expect(errors.mock.calls).toEqual([[diagnostic]]);

		click('use-zero');
		expect(remover.classList.contains('error')).toBe(true);
		click('remove');
		expect(Array.from(slot.children)).toEqual(clones);
		expect(remover.classList.contains('error')).toBe(false);
		expect(errorClassChanges).toBe(2);
		expect(errors.mock.calls).toEqual([[diagnostic]]);

		click('use-zero');
		click('remove');
		expect(remover.classList.contains('error')).toBe(true);
		click('reset');
		expect(slot.children).toHaveLength(0);
		expect(remover.matches('.locked:not(.error)')).toBe(true);
		expect(errors.mock.calls).toEqual([[diagnostic], [diagnostic]]);
	});

	test('shares evaluation with a later clone and keeps wic-show active after removal', () => {
		const rounding = spyOn(Math, 'round');
		try {
			start(`
				<template id="my-bonus"></template>
				<template id="my-choice" force-select="true" contributions="gold += round(bonus + 40.25)">
					<wic-show expression="round(bonus + 40.25)"></wic-show>
				</template>
				<my-bonus id="bonus-choice" selectable contributions="bonus += 2"></my-bonus>
				<div id="slot"></div>
				<wic-cloner id="create" template="my-choice" location="#slot"></wic-cloner>
				<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
				<wic-show id="display" expression="round(bonus + 40.25)"></wic-show>
				<wic-show id="total" expression="gold"></wic-show>
			`);
			const display = element('display');
			const total = element('total');
			expect(display.textContent).toBe('40');
			expect(total.textContent).toBe('0');

			click('create');
			const clone = element('slot').firstElementChild!;
			const clonedDisplay = clone.querySelector('wic-show')!;
			expect(clone.classList.contains('selected')).toBe(true);
			expect(clonedDisplay.textContent).toBe('40');
			expect(total.textContent).toBe('40');
			rounding.mockClear();

			click('bonus-choice');
			expect(display.textContent).toBe('42');
			expect(clonedDisplay.textContent).toBe('42');
			expect(total.textContent).toBe('42');
			expect(rounding.mock.calls.filter(([value]) => value === 42.25)).toHaveLength(1);

			click('remove');
			expect(element('slot').children).toHaveLength(0);
			expect(total.textContent).toBe('0');
			click('bonus-choice');
			expect(display.textContent).toBe('40');
			expect(total.textContent).toBe('0');
			expect(errors).not.toHaveBeenCalled();
		} finally {
			rounding.mockRestore();
		}
	});

	test.each(['remove', 'reset'])('recreated clones join the same mutual exclusion group after %s', cleanup => {
		start(`
			<template id="my-choice" selectable exclusive="hand" contributions="gold += 2"></template>
			<my-choice id="existing" exclusive="hand" contributions="gold += 1"></my-choice>
			<div id="slot"></div>
			<wic-cloner id="create" template="my-choice" location="#slot" limit="1"></wic-cloner>
			<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
			<wic-reset id="reset"></wic-reset>
			<wic-show id="total" expression="gold"></wic-show>
		`);
		click('existing');
		click('create');
		const first = element('slot').firstElementChild!;
		expect(getWicState().exclusiveGroups.get('hand')?.size).toBe(2);
		expect(element('total').textContent).toBe('1');
		click(first.id);
		expect(element('existing').classList.contains('selected')).toBe(false);
		expect(element('total').textContent).toBe('2');
		click('existing');
		expect(first.classList.contains('selected')).toBe(false);
		expect(element('total').textContent).toBe('1');
		click(first.id);
		click(cleanup);
		expect(element('slot').children).toHaveLength(0);
		expect(element('total').textContent).toBe('0');
		expect(getWicState().exclusiveGroups.get('hand')?.size).toBe(1);

		click('existing');
		expect(element('total').textContent).toBe('1');
		click('create');
		const second = element('slot').firstElementChild!;
		click(second.id);
		expect(element('existing').classList.contains('selected')).toBe(false);
		expect(second.classList.contains('selected')).toBe(true);
		expect(element('total').textContent).toBe('2');
		expect(errors).not.toHaveBeenCalled();
	});

	test('cleans nested contributions and clone-owned clipboards while existing receivers keep their copies', () => {
		start(`
			<template id="my-child"></template>
			<template id="my-reward" arguments="amount" force-select="true" contributions="{@rules:reward}"></template>
			<template id="my-root" scope force-select="true" contributions="gold += 1">
				<wic-clipboard id="@rules" contributions-values="gold += 7" reward="gold += amount"></wic-clipboard>
				<my-child force-select="true" contributions="gold += 3; @local += 2"></my-child>
				<my-reward with="amount: 7"></my-reward>
				<wic-show class="local" expression="@local"></wic-show>
			</template>
			<div id="slot"></div>
			<wic-cloner id="create" template="my-root" location="#slot" limit="1"></wic-cloner>
			<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
			<wic-show id="total" expression="gold"></wic-show>
		`);
		click('create');
		const root = element('slot').firstElementChild!;
		const rulesId = `_${root.id.replaceAll('-', '_')}_rules`;
		expect(root.querySelector('.local')?.textContent).toBe('2');
		expect(root.querySelector('wic-clipboard')).toBeNull();
		expect(element('total').textContent).toBe('11');
		add(`<my-child id="existing" force-select="true" contributions="{${rulesId}:contributions-values}"></my-child>`);
		expect(element('total').textContent).toBe('18');
		click('remove');
		expect(element('slot').children).toHaveLength(0);
		expect(element('total').textContent).toBe('7');
		add(`<my-child id="later" force-select="true" contributions="{${rulesId}:contributions-values}"></my-child>`);
		expect(element('total').textContent).toBe('7');
		expect(errors).toHaveBeenCalled();
		click('create');
		expect(element('total').textContent).toBe('18');
	});

	test('a nested cloner reads settled clone state and its clones are removed with the outer clone', () => {
		start(`
			<template id="my-leaf" force-select="true" contributions="gold += 4"></template>
			<template id="my-root">
				<wic-cloner id="nested" template="my-leaf" location="#elsewhere"
					limit="selected('seed') && selected('later') ? capacity : 0"></wic-cloner>
				<my-leaf id="later" contributions="gold += 3; capacity += 2"></my-leaf>
			</template>
			<my-leaf id="seed" contributions="gold += 2"></my-leaf>
			<div id="slot"></div><div id="elsewhere"></div>
			<wic-cloner id="create" template="my-root" location="#slot"></wic-cloner>
			<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
			<wic-show id="total" expression="gold"></wic-show>
		`);
		element('seed').id = 'edited';
		click('create');
		expect(element('later').classList.contains('selected')).toBe(true);
		expect(element('total').textContent).toBe('5');
		expect(appliedLimit(element('nested'))).toBe(2);
		add(`
			<wic-cloner-remover id="remove-nested" for="nested"></wic-cloner-remover>
			<wic-show id="nested-remover-lock" expression="locked('remove-nested')"></wic-show>
		`);
		expect(element('remove-nested').classList.contains('locked')).toBe(true);
		expect(element('nested-remover-lock').textContent).toBe('true');
		click('nested');
		click('nested');
		click('nested');
		expect(element('elsewhere').children).toHaveLength(2);
		expect(element('nested').classList.contains('locked')).toBe(true);
		expect(element('total').textContent).toBe('13');
		click('remove');
		expect(element('slot').children).toHaveLength(0);
		expect(element('elsewhere').children).toHaveLength(0);
		expect(element('total').textContent).toBe('2');
		expect(element('remove-nested').classList.contains('error')).toBe(true);
		expect(element('remove-nested').classList.contains('locked')).toBe(false);
		expect(element('nested-remover-lock').textContent).toBe('false');
		click('remove-nested');
		expect(element('total').textContent).toBe('2');
		expect(errors.mock.calls).toEqual([[expect.objectContaining({
			source: element('remove-nested'), attributeName: 'for', attributeValue: 'nested',
			reason: expect.stringMatching(/\S/),
		})]]);
	});

	test('reset removes retained clones, reevaluates a frozen limit and continues automatic IDs', () => {
		start(`
			<template id="my-choice" force-select="true" contributions="gold += 2"></template>
			<my-choice id="budget" selectable force-select="false" contributions="capacity += 1"></my-choice>
			<my-choice id="hold" force-select="false" selectable></my-choice>
			<div id="slot"></div>
			<wic-reset id="reset"></wic-reset><wic-show id="total" expression="gold"></wic-show>
			<wic-show id="capacity" expression="capacity"></wic-show>
		`);
		click('budget');
		expect(element('capacity').textContent).toBe('1');
		add(`
			<wic-cloner id="create" template="my-choice" location="#slot" limit="capacity"
				freeze="capacity == 0 || selected('hold')"></wic-cloner>
			<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
		`);
		click('create');
		const first = element('slot').firstElementChild!;
		first.remove();
		click('create');
		const second = element('slot').firstElementChild!;
		expect(element('total').textContent).toBe('4');
		click('hold');
		click('budget');
		expect(element('capacity').textContent).toBe('0');
		expect(appliedLimit(element('create'))).toBe(1);
		expect(element('create').matches('.locked.frozen')).toBe(true);
		click('reset');
		expect(element('slot').children).toHaveLength(0);
		expect(element('total').textContent).toBe('0');
		expect(appliedLimit(element('create'))).toBe(0);
		expect(element('create').matches('.locked.frozen')).toBe(true);
		expect(element('remove').matches('.locked.frozen')).toBe(true);
		click('create');
		expect(element('slot').children).toHaveLength(0);
		click('budget');
		click('create');
		const third = element('slot').firstElementChild!;
		expect(Number(third.id.split('_').at(-1))).toBeGreaterThan(Number(second.id.split('_').at(-1)));
		click('create');
		expect(element('slot').children).toHaveLength(1);
		expect(element('create').classList.contains('locked')).toBe(true);
		expect(element('total').textContent).toBe('2');
		expect(errors).not.toHaveBeenCalled();
	});

	test('a bounded reset clears a count error only when it includes the paired remover', () => {
		start(`
			<template id="my-choice"></template>
			<div id="slot"></div>
			<wic-cloner id="create" template="my-choice" location="#slot"></wic-cloner>
			<wic-cloner-remover id="remove" for="create" count="-1"></wic-cloner-remover>
			<wic-reset id="reset-owner" selector="#create"></wic-reset>
			<wic-reset id="reset-remover" selector="#remove"></wic-reset>
		`);
		click('create');
		click('remove');
		expect(element('remove').matches('.error')).toBe(true);
		click('reset-owner');
		expect(element('remove').matches('.error.locked')).toBe(true);
		click('create');
		click('reset-remover');
		expect(element('remove').matches('.error, .locked')).toBe(false);
		expect(element('slot').children).toHaveLength(1);
		expect(errors).toHaveBeenCalledTimes(1);
	});

	test('bounded reset restores a clone in place when its cloner is outside the matched subtree', () => {
		start(`
			<template id="my-choice" selectable></template>
			<template id="my-root" selectable contributions="gold += 1">
				<my-choice id="leaf" contributions="gold += 2"></my-choice>
				<my-choice id="sibling" contributions="gold += 4"></my-choice>
			</template>
			<section id="slot"></section>
			<wic-cloner id="create" template="my-root" location="#slot" limit="1"></wic-cloner>
			<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
			<my-choice id="outside" contributions="gold += 8"></my-choice>
			<wic-reset id="reset-leaf" selector="#leaf"></wic-reset>
			<wic-reset id="reset-slot" selector="#slot, #leaf"></wic-reset>
			<wic-show id="total" expression="gold"></wic-show>
		`);
		click('create');
		const root = element('slot').firstElementChild!;
		const leaf = element('leaf');
		const state = getWicState();
		const ownership = state.clones.get(root)!;
		for (const id of [root.id, leaf.id, 'sibling', 'outside']) click(id);
		expect(element('total').textContent).toBe('15');

		click('reset-leaf');
		expect(leaf.classList.contains('selected')).toBe(false);
		expect(element('total').textContent).toBe('13');
		click(leaf.id);
		expect(element('total').textContent).toBe('15');

		click('reset-slot');
		expect(element('slot').firstElementChild).toBe(root);
		expect(element('leaf')).toBe(leaf);
		expect(element('slot').querySelectorAll('.selected')).toHaveLength(0);
		expect(element('total').textContent).toBe('8');
		expect(state.sources.get(root.id)?.element).toBe(root);
		expect(state.clones.get(root)).toBe(ownership);
		expect(ownership.cloner.roots.has(root)).toBe(true);
		expect(element('create').classList.contains('locked')).toBe(true);
		expect(element('remove').classList.contains('locked')).toBe(false);
		click(root.id);
		expect(element('total').textContent).toBe('9');
		click('remove');
		expect(element('slot').children).toHaveLength(0);
		expect(element('total').textContent).toBe('8');
		expect(errors).not.toHaveBeenCalled();
	});

	test('bounded reset removes every clone of an included cloner and cleans up their owned clones', () => {
		start(`
			<template id="my-leaf" force-select="true" contributions="gold += 4"></template>
			<template id="my-root" scope force-select="true" contributions="gold += 2">
				<wic-cloner id="@nested" template="my-leaf" location="#elsewhere"></wic-cloner>
			</template>
			<section id="controls">
				<wic-cloner id="create" template="my-root" location="#slot" limit="2"></wic-cloner>
			</section>
			<div id="slot"></div><div id="elsewhere"></div>
			<wic-reset id="reset" selector="#controls, .reset-also"></wic-reset>
			<wic-show id="total" expression="gold"></wic-show>
		`);
		click('create');
		click('create');
		const slot = element('slot');
		const first = slot.firstElementChild!;
		const second = slot.lastElementChild!;
		first.classList.add('reset-also');
		const nested = first.querySelector<HTMLElement>('wic-cloner')!;
		nested.click();
		flush();
		const leaf = element('elsewhere').firstElementChild!;
		add(`<wic-cloner-remover id="remove-nested" for="${nested.id}"></wic-cloner-remover>`);
		expect(element('total').textContent).toBe('8');

		const state = getWicState();
		const owner = element('create');
		click('reset');
		expect(slot.children).toHaveLength(0);
		expect(element('elsewhere').children).toHaveLength(0);
		expect(element('total').textContent).toBe('0');
		expect(state.clones.size).toBe(0);
		expect(state.cloners.get(owner)?.roots.size).toBe(0);
		expect(state.cloners.has(nested)).toBe(false);
		for (const removed of [first, second, nested, leaf]) {
			expect(state.preparedElements.has(removed)).toBe(false);
			expect(state.sources.has(removed.id)).toBe(false);
		}
		expect(element('create')).toBe(owner);
		expect(owner.classList.contains('locked')).toBe(false);
		expect(element('remove-nested').classList.contains('error')).toBe(true);
		expect(errors.mock.calls).toEqual([[expect.objectContaining({
			source: element('remove-nested'), attributeName: 'for', attributeValue: nested.id,
		})]]);
		click('create');
		expect(slot.children).toHaveLength(1);
		expect(element('total').textContent).toBe('2');
	});

	test('wic-show cleans up a clone moved into its contents', () => {
		start(`
			<template id="my-choice"></template>
			<template id="my-leaf" force-select="true" contributions="tokens += 4"></template>
			<my-choice id="change" selectable contributions="gold += 1"></my-choice>
			<div id="staging"></div>
			<wic-show id="slot" expression="gold"></wic-show>
			<wic-show id="total" expression="tokens"></wic-show>
			<wic-cloner id="create" template="my-leaf" location="#staging" limit="1"></wic-cloner>
			<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
		`);
		click('create');
		const clone = element('staging').firstElementChild!;
		element('slot').append(clone);
		expect(element('total').textContent).toBe('4');
		click('change');
		expect(element('slot').textContent).toBe('1');
		expect(clone.isConnected).toBe(false);
		expect(element('total').textContent).toBe('0');
		expect(element('remove').classList.contains('locked')).toBe(true);
		expect(element('create').classList.contains('locked')).toBe(false);
	});

	test('wic-show contents stay inert at startup and during cloning', () => {
		start(`
			<template id="my-choice" force-select="true" contributions="gold += 10"></template>
			<template id="my-root">
				<wic-show expression="gold">
					<my-choice></my-choice><wic-cloner template="missing"></wic-cloner>
				</wic-show>
			</template>
			<wic-show id="initial" expression="gold">
				<my-choice></my-choice><wic-cloner template="missing"></wic-cloner>
			</wic-show>
			<div id="slot"></div><wic-cloner id="create" template="my-root" location="#slot"></wic-cloner>
		`);
		click('create');
		expect(element('initial').textContent).toBe('0');
		expect(element('slot').querySelector('wic-show')?.textContent).toBe('0');
		expect(document.querySelector('my-choice')).toBeNull();
		expect(errors).not.toHaveBeenCalled();
	});

	test('wic-show can clean up a clone during its first settling flush', () => {
		start(`
			<template id="my-choice"><wic-clipboard id="rules" expression-value="1"></wic-clipboard></template>
			<wic-show id="slot" expression="0"></wic-show>
			<wic-cloner id="create" template="my-choice" location="#slot" limit="1"></wic-cloner>
			<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
		`);
		click('create');
		expect(element('slot').textContent).toBe('0');
		expect(element('create').classList.contains('locked')).toBe(false);
		expect(element('remove').classList.contains('locked')).toBe(true);
		expect(getWicState().sources.has('rules')).toBe(false);
	});
});
