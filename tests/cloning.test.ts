import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { flush } from '@solidjs/signals';
import { Window } from 'happy-dom';
import { diagnostics } from '../src/diagnostics.ts';
import { initializeClicks } from '../src/clicks.ts';
import { initializeElements } from '../src/elements-initialization.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import { getWicState, initializeWicState } from '../src/wic-state.ts';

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

	function start(markup: string): void {
		document.body.innerHTML = markup;
		initializeWicState(discoverTemplates(document, false), false);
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

	function add(markup: string): HTMLElement {
		const section = document.createElement('section');
		section.innerHTML = markup;
		document.body.append(section);
		initializeElements(section);
		return section;
	}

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
		expect(element('create').classList.contains('locked')).toBe(false);
		earlier.remove();
		click('create');
		expect(element('create').classList.contains('locked')).toBe(true);
		const replacement = document.createElement('div');
		replacement.className = 'slot';
		document.body.append(replacement);
		click('create');
		expect(replacement.querySelectorAll('my-choice')).toHaveLength(1);
		expect(element('create').classList.contains('locked')).toBe(false);
		expect(errors).not.toHaveBeenCalled();
	});

	test('recovers from an initially missing location on a later click', () => {
		start('<template id="my-choice"></template><wic-cloner id="create" template="my-choice" location="#slot"></wic-cloner>');
		expect(element('create').classList.contains('locked')).toBe(true);
		click('create');
		expect(document.querySelector('my-choice')).toBeNull();
		add('<div id="slot"></div>');
		click('create');
		expect(element('slot').querySelectorAll('my-choice')).toHaveLength(1);
		expect(element('create').classList.contains('locked')).toBe(false);
	});

	test.each(['first', 'last'])('removes one retained clone in %s creation order even when detached', order => {
		start(`
			<template id="my-choice" force-select="true" selected="gold += 1"></template>
			<div id="slot"></div>
			<wic-cloner id="create" template="my-choice" location="#slot" limit="2" order="before"></wic-cloner>
			<wic-cloner-remover id="remove" for="create" order="${order}"></wic-cloner-remover>
			<wic-counter id="total" expression="gold"></wic-counter>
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

	test('cleans nested contributions and clone-owned clipboards while existing receivers keep their copies', () => {
		start(`
			<template id="my-child"></template>
			<template id="my-root" scope force-select="true" selected="gold += 1">
				<wic-clipboard id="@rules" selected-values="gold += 7"></wic-clipboard>
				<my-child force-select="true" selected="gold += 3; @local += 2"></my-child>
				<my-child force-select="true" selected="copy('@rules', 'selected-values')"></my-child>
				<wic-counter class="local" expression="@local"></wic-counter>
			</template>
			<div id="slot"></div>
			<wic-cloner id="create" template="my-root" location="#slot" limit="1"></wic-cloner>
			<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
			<wic-counter id="total" expression="gold"></wic-counter>
		`);
		click('create');
		const root = element('slot').firstElementChild!;
		const rulesId = `_${root.id.replaceAll('-', '_')}_rules`;
		expect(root.querySelector('.local')?.textContent).toBe('2');
		expect(root.querySelector('wic-clipboard')).toBeNull();
		expect(element('total').textContent).toBe('11');
		add(`<my-child id="existing" force-select="true" selected="copy('${rulesId}', 'selected-values')"></my-child>`);
		expect(element('total').textContent).toBe('18');
		click('remove');
		expect(element('slot').children).toHaveLength(0);
		expect(element('total').textContent).toBe('7');
		add(`<my-child id="later" force-select="true" selected="copy('${rulesId}', 'selected-values')"></my-child>`);
		expect(element('total').textContent).toBe('7');
		expect(errors).toHaveBeenCalled();
		click('create');
		expect(element('total').textContent).toBe('18');
	});

	test('removing an outer clone cascades to nested cloner clones placed elsewhere', () => {
		start(`
			<template id="my-leaf" force-select="true" selected="gold += 4"></template>
			<template id="my-root"><wic-cloner id="nested" template="my-leaf" location="#elsewhere"></wic-cloner></template>
			<div id="slot"></div><div id="elsewhere"></div>
			<wic-cloner id="create" template="my-root" location="#slot"></wic-cloner>
			<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
			<wic-counter id="total" expression="gold"></wic-counter>
		`);
		click('create');
		click('nested');
		expect(element('elsewhere').children).toHaveLength(1);
		expect(element('total').textContent).toBe('4');
		click('remove');
		expect(element('slot').children).toHaveLength(0);
		expect(element('elsewhere').children).toHaveLength(0);
		expect(element('total').textContent).toBe('0');
	});

	test('reset removes connected and detached clones, restores controls and continues automatic IDs', () => {
		start(`
			<template id="my-choice" force-select="true" selected="gold += 2"></template>
			<div id="slot"></div>
			<wic-cloner id="create" template="my-choice" location="#slot" limit="1"></wic-cloner>
			<wic-cloner-remover id="remove" for="create"></wic-cloner-remover>
			<wic-reset id="reset"></wic-reset><wic-counter id="total" expression="gold"></wic-counter>
		`);
		click('create');
		const first = element('slot').firstElementChild!;
		first.remove();
		click('create');
		const second = element('slot').firstElementChild!;
		expect(element('total').textContent).toBe('4');
		click('reset');
		expect(element('slot').children).toHaveLength(0);
		expect(element('total').textContent).toBe('0');
		expect(element('create').classList.contains('locked')).toBe(false);
		expect(element('remove').classList.contains('locked')).toBe(true);
		click('create');
		const third = element('slot').firstElementChild!;
		expect(Number(third.id.split('_').at(-1))).toBeGreaterThan(Number(second.id.split('_').at(-1)));
		expect(element('total').textContent).toBe('2');
	});

	test('counter replacement cleans a clone moved into its runtime contents', () => {
		start(`
			<template id="my-choice"></template>
			<template id="my-leaf" force-select="true" selected="tokens += 4"></template>
			<my-choice id="change" selected="gold += 1"></my-choice>
			<div id="staging"></div>
			<wic-counter id="slot" expression="gold"></wic-counter>
			<wic-counter id="total" expression="tokens"></wic-counter>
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

	test('counter contents stay inert at startup and during cloning', () => {
		start(`
			<template id="my-choice" force-select="true" selected="gold += 10"></template>
			<template id="my-root">
				<wic-counter expression="gold">
					<my-choice></my-choice><wic-cloner template="missing"></wic-cloner>
				</wic-counter>
			</template>
			<wic-counter id="initial" expression="gold">
				<my-choice></my-choice><wic-cloner template="missing"></wic-cloner>
			</wic-counter>
			<div id="slot"></div><wic-cloner id="create" template="my-root" location="#slot"></wic-cloner>
		`);
		click('create');
		expect(element('initial').textContent).toBe('0');
		expect(element('slot').querySelector('wic-counter')?.textContent).toBe('0');
		expect(document.querySelector('my-choice')).toBeNull();
		expect(errors).not.toHaveBeenCalled();
	});

	test('counter cleanup can find a clone during its first settling flush', () => {
		start(`
			<template id="my-choice"><wic-clipboard id="rules" expression-value="1"></wic-clipboard></template>
			<wic-counter id="slot" expression="0"></wic-counter>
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
