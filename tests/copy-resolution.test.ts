import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import {
	createCopyResolutionBatch, materializeConfiguration,
	type ConfigurationOwner, type ExpandedExpression, type ExpandedList,
} from '../src/configuration-copying.ts';
import { readConfigurationDefinition } from '../src/configuration-definitions.ts';
import { extendScope, EMPTY_SCOPE, type ScopeContext, type ScopeCache } from '../src/configuration-scopes.ts';
import { diagnostics, type ConfigurationDiagnostic } from '../src/diagnostics.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import { initializeElements } from '../src/elements-initialization.ts';
import { type PreparationResult } from '../src/template-expansion.ts';
import { initializeWicState } from '../src/wic-state.ts';
import { nextIdNumber } from './fixtures/id-sequence.ts';

describe('copy resolution during preparation', () => {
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

	function prepareMarkup(markup: string, keepConfigurations = true) {
		document.body.innerHTML = markup;
		const templates = discoverTemplates(document, keepConfigurations);
		initializeWicState(templates, keepConfigurations);
		return initializeElements(document);
	}

	function element(id: string): HTMLElement {
		const found = document.querySelector<HTMLElement>(`[id="${id}"]`);
		if (!found) throw new Error(`Expected prepared element #${id}.`);
		return found;
	}

	function saved(result: PreparationResult, id: string, attribute: string) {
		return result.instances.get(element(id))?.attributes.get(attribute);
	}

	function list(id: string, attribute: string) {
		return element(id).getAttribute(attribute)?.split(';')
			.map(item => item.trim().replace(/\s*:\s*/, ': ')).sort();
	}

	test.each([false, true])('copies a locally rejected definition in receiver scope (receiver first: %s)', receiverFirst => {
		const redDefinition = "copy('@gate', hide) && @wood < 1";
		const blueDefinition = "copy('red__choice', hide)";
		const red = `
			<section id="red" scope>
				<my-choice id="@choice" hide="${redDefinition}"></my-choice>
			</section>`;
		const blue = `
			<section id="blue" scope>
				<my-choice id="@choice" hide="${blueDefinition}"></my-choice>
				<my-choice id="@gate" hide="@gold < 1"></my-choice>
			</section>`;
		const result = prepareMarkup('<template id="my-choice"></template>' + (receiverFirst ? blue + red : red + blue));

		expect(element('red__choice').hasAttribute('hide')).toBe(false);
		expect(saved(result, 'red__choice', 'hide')).toMatchObject({
			definition: { kind: 'expression', text: redDefinition },
			resolved: null,
			resolvedValue: '',
		});
		const expressionText = '((blue__gold < 1) && blue__wood < 1)';
		expect(element('blue__choice').getAttribute('hide')).toBe(expressionText);
		expect(saved(result, 'blue__choice', 'hide')).toMatchObject({
			definition: { kind: 'expression', text: blueDefinition },
			resolvedValue: expressionText,
		});
		expect(saved(result, 'blue__choice', 'hide')?.resolved).toMatchObject({ kind: 'expression', expressionText });
		expect(errors).toHaveLength(1);
		expect(errors[0]?.source).toBe(element('red__choice'));
		expect(errors[0]?.attributeName).toBe('hide');
		const { reason, details, offendingPart } = errors[0]!;
		expect(JSON.stringify({ reason, details, offendingPart })).toContain('red__gate');
	});

	test('uses the receiver scope through forward copies and groups each imported operand', () => {
		const result = prepareMarkup(`
			<template id="my-choice"></template>
			<section id="north-side" scope>
				<section id="@west-wing" wic-dynamic="id" scope>
					<my-choice id="@result" hide="copy('middle', HIDE) * 3"
						freeze="copy('leaf', EXPRESSION-@@RULE)"></my-choice>
				</section>
			</section>
			<section id="outside" scope>
				<section id="remote" scope>
					<my-choice id="middle" hide="copy('leaf', EXPRESSION-COST) + 2"></my-choice>
				</section>
			</section>
			<wic-clipboard id="leaf" expression-cost="@gate + @@gate"
				expression-north_side__rule="9"></wic-clipboard>
		`);

		expect(element('north_side__west-wing').id).toBe('north_side__west-wing');
		const expressionText = '((north_side__west_wing__gate + north_side__gate) + 2) * 3';
		expect(element('north_side__west_wing__result').getAttribute('hide')).toBe(expressionText);
		expect(saved(result, 'north_side__west_wing__result', 'hide')?.resolved)
			.toMatchObject({ kind: 'expression', expressionText });
		expect(element('north_side__west_wing__result').getAttribute('freeze')).toBe('(9)');
		expect(element('middle').getAttribute('hide')).toBe('(remote__gate + outside__gate) + 2');
		expect(element('leaf').getAttribute('expression-cost')).toBe('@gate + @@gate');
		expect(errors).toEqual([]);
	});

	test('discards a scope-invalid expression throughout its chain and preserves the reusable definition', () => {
		const result = prepareMarkup(`
			<template id="my-choice"></template>
			<section id="1" scope>
				<my-choice id="source" hide="@gold"></my-choice>
				<my-choice id="chain" hide="copy('source', hide) + 2"></my-choice>
				<my-choice id="receiver" hide="copy('chain', hide)"
					selected="safe += 1; broken += copy('chain', hide)"></my-choice>
			</section>
			<section id="blue" scope>
				<my-choice id="@receiver" hide="copy('chain', hide)"></my-choice>
			</section>
		`);

		for (const id of ['source', 'chain', 'receiver']) {
			expect(element(id).hasAttribute('hide')).toBe(false);
			expect(saved(result, id, 'hide')).toMatchObject({ resolved: null, resolvedValue: '' });
		}
		expect(saved(result, 'source', 'hide')?.definition).toMatchObject({ kind: 'expression', text: '@gold' });
		expect(list('receiver', 'selected')).toEqual(['safe += 1']);
		expect(element('blue__receiver').getAttribute('hide')).toBe('((blue__gold) + 2)');
		expect(errors.some(error => error.source === element('source') && error.attributeName === 'hide')).toBe(true);
		expect(errors.some(error => error.source === element('blue__receiver'))).toBe(false);
	});

	test('rejects invalid syntax when scope substitution moves a copy into a quoted string', () => {
		const definition = "@head + copy('rules', expression-leaf) + @@tail";
		const result = prepareMarkup(`
			<template id="my-choice"></template>
			<wic-clipboard id="rules" expression-leaf="&quot;It&apos;s&quot;"></wic-clipboard>
			<section id="&apos;+" scope>
				<section id="&apos;" scope>
					<my-choice id="source" hide="${definition}"></my-choice>
				</section>
			</section>
			<section id="blue" scope>
				<section id="inner" scope>
					<my-choice id="receiver" hide="copy('source', hide)"></my-choice>
				</section>
			</section>
		`);

		expect(element('source').hasAttribute('hide')).toBe(false);
		expect(saved(result, 'source', 'hide')).toMatchObject({
			definition: { kind: 'expression', text: definition },
			resolved: null,
			resolvedValue: '',
		});
		expect(element('receiver').getAttribute('hide')).toBe(`(inner__head + ("It's") + blue__tail)`);
		expect(errors).toHaveLength(1);
		expect(errors[0]?.source).toBe(element('source'));
	});

	test('validates template defaults and keeps template and clipboard definitions reusable', () => {
		const clipboardDefinition = "copy('@gate', HIDE) + @cost";
		const result = prepareMarkup(`
			<template id="my-choice" hide="unknown(1)" lock="@gate > 1"
				selected="@gold += 2; bad += 1 +; gold += 3" selectable="  "></template>
			<template id="unused-choice" lock="copy('rules', EXPRESSION-COST)" freeze="1 +"></template>
			<section id="red" scope>
				<wic-clipboard id="rules" expression-cost="${clipboardDefinition}" expression-bad="1 +"></wic-clipboard>
			</section>
			<section id="blue" scope>
				<my-choice id="@gate" hide="2"></my-choice>
				<my-choice id="@default" hide="copy('unused-choice', LOCK)"></my-choice>
				<my-choice id="@override" lock="1 +" freeze="copy('blue__default', LOCK)"></my-choice>
			</section>
		`);

		expect(document.querySelector('unused-choice')).toBeNull();
		expect(element('unused-choice').getAttribute('lock')).toBe("copy('rules', EXPRESSION-COST)");
		expect(element('unused-choice').hasAttribute('freeze')).toBe(false);
		expect(element('my-choice').hasAttribute('hide')).toBe(false);
		expect(element('my-choice').getAttribute('lock')).toBe('@gate > 1');
		expect(list('my-choice', 'selected')).toEqual(['@gold += 2', 'gold += 3']);
		expect(element('rules').getAttribute('expression-cost')).toBe(clipboardDefinition);
		expect(element('rules').hasAttribute('expression-bad')).toBe(false);
		const clipboard = result.providedElements.get(element('rules'))?.get('expression-cost');
		expect(clipboard?.definition).toMatchObject({ kind: 'expression', text: clipboardDefinition });
		expect(clipboard?.resolved == null).toBe(true);
		expect(element('blue__default').getAttribute('hide')).toBe('(((2) + blue__cost))');
		expect(element('blue__default').getAttribute('lock')).toBe('blue__gate > 1');
		expect(list('blue__default', 'selected')).toEqual(['blue__gold += 2', 'gold += 3']);
		expect(element('blue__default').getAttribute('selectable')).toBe('');
		expect(saved(result, 'blue__default', 'selectable')).toMatchObject({ resolved: null, resolvedValue: '' });
		expect(element('blue__override').hasAttribute('lock')).toBe(false);
		expect(element('blue__override').getAttribute('freeze')).toBe('(blue__gate > 1)');
		expect(element('blue__override').hasAttribute('hide')).toBe(false);
		expect(saved(result, 'blue__override', 'hide')).toBeUndefined();
		expect(errors.map(({ source, attributeName }) => [source.id, attributeName]).sort()).toEqual([
			['blue__override', 'lock'],
			['my-choice', 'hide'],
			['my-choice', 'selected'],
			['rules', 'expression-bad'],
			['unused-choice', 'freeze'],
		]);
	});

	test('resolves label collisions in each receiver and keeps the last valid local or imported value', () => {
		const result = prepareMarkup(`
			<template id="my-choice"></template>
			<section id="red" scope>
				<my-choice id="base" selected="@gold += 1; red__gold += 2"
					exclusive="@kit; red__kit: true" colors="@warm: false; red__warm: true"></my-choice>
				<my-choice id="middle" selected="copy('base', selected)"
					exclusive="copy('base', exclusive)" colors="copy('base', colors)"></my-choice>
			</section>
			<section id="blue" scope>
				<my-choice id="receiver"
					selected="red__gold += 0; copy('middle', SELECTED); @gold += 3; @gold += copy('missing', HIDE)"
					exclusive="copy('middle', exclusive); @kit: false"
					colors="red__warm: false; copy('middle', colors)"></my-choice>
			</section>
		`);

		expect(list('middle', 'selected')).toEqual(['red__gold += 2']);
		expect(list('middle', 'exclusive')).toEqual(['red__kit: true']);
		expect(list('middle', 'colors')).toEqual(['red__warm: true']);
		expect(list('receiver', 'selected')).toEqual(['blue__gold += 3', 'red__gold += 2']);
		expect(list('receiver', 'exclusive')).toEqual(['blue__kit: false', 'red__kit: true']);
		expect(list('receiver', 'colors')).toEqual(['blue__warm: false', 'red__warm: true']);

		const colors = saved(result, 'receiver', 'colors');
		expect(colors?.resolvedValue).toBe(element('receiver').getAttribute('colors')!);
		expect(colors?.resolved).toMatchObject({
			kind: 'colors',
			items: [
				{ kind: 'entry', label: 'blue__warm', labelText: 'blue__warm', expressionText: 'false',
					expression: { type: 'Literal', value: false } },
				{ kind: 'entry', label: 'red__warm', labelText: 'red__warm', expressionText: 'true',
					expression: { type: 'Literal', value: true } },
			],
		});
		expect(errors).toHaveLength(1);
		expect(errors[0]?.source).toBe(element('receiver'));
		expect(errors[0]?.attributeName).toBe('selected');
	});

	test('discards cyclic calls and preserves sibling entries for callers outside the cycle', () => {
		const result = prepareMarkup(`
			<template id="my-choice"></template>
			<my-choice id="outside" hide="copy('a', hide)"
				selected="copy('a', selected); safe += 4; safe += copy('a', hide); next += 5"></my-choice>
			<my-choice id="a" hide="copy('b', hide)" selected="alpha += 1; copy('b', selected); end += 2"></my-choice>
			<my-choice id="b" hide="copy('a', hide)" selected="beta += 3; copy('a', selected)"></my-choice>
		`);

		for (const id of ['a', 'b', 'outside']) {
			expect(element(id).hasAttribute('hide')).toBe(false);
			expect(saved(result, id, 'hide')).toMatchObject({ resolved: null, resolvedValue: '' });
		}
		expect(list('a', 'selected')).toEqual(['alpha += 1', 'end += 2']);
		expect(list('b', 'selected')).toEqual(['beta += 3']);
		expect(list('outside', 'selected')).toEqual(['alpha += 1', 'end += 2', 'next += 5', 'safe += 4']);
		const cycles = errors.filter(error => /cycl/i.test(error.reason));
		for (const attribute of ['hide', 'selected']) {
			expect(cycles.some(error => error.attributeName === attribute)).toBe(true);
		}
	});

	test('accepts literal copy arguments and discards absent, incompatible, or ineligible targets', () => {
		const result = prepareMarkup(`
			<template id="my-choice"></template>
			<div id="native" hide="12"></div>
			<my-choice id="presence" selectable></my-choice>
			<wic-clipboard id="rules" expression-cost="2 + 1" expression-a:b="4"
				selected-base="gold += 8" colors-base="rich: true"></wic-clipboard>
			<wic-counter id="counter" expression="copy('rules', 'ExPrEsSiOn-CoSt')"></wic-counter>
			<my-choice id="receiver" lock="copy('rules', 'expression-a:b')"
				hide="copy('missing', hide)" freeze="copy('rules', selected-base)"
				force-select="copy('presence', selectable)" selectable="copy(rules, expression-cost)"
				selected="gold += 1; copy('rules', SELECTED-BASE); copy('rules', colors-base);
					missing_attr += copy('rules', expression-missing); ineligible += copy('native', hide);
					counter_value += copy('counter', expression);
					computed_attr += copy('rules', 'expression-' + 'cost'); numeric += copy(3, hide);
					boolean_id += copy(false, hide)"></my-choice>
		`);

		expect(element('native').getAttribute('hide')).toBe('12');
		expect(element('presence').getAttribute('selectable')).toBe('');
		expect(element('counter').getAttribute('expression')).toBe('(2 + 1)');
		expect(element('receiver').getAttribute('lock')).toBe('(4)');
		expect(list('receiver', 'selected')).toEqual(['gold += 8']);
		for (const attribute of ['hide', 'freeze', 'force-select']) {
			expect(element('receiver').hasAttribute(attribute)).toBe(false);
			expect(saved(result, 'receiver', attribute)).toMatchObject({ resolved: null, resolvedValue: '' });
		}
		expect(element('receiver').hasAttribute('selectable')).toBe(false);
		expect(saved(result, 'receiver', 'selectable')).toMatchObject({
			definition: null, resolved: null, resolvedValue: '',
		});
		expect(errors).toHaveLength(11);
		expect(errors.every(error => error.source === element('receiver'))).toBe(true);
	});

	test('reuses saved sources across later subtree preparation without changing earlier results', () => {
		const result = prepareMarkup(`
			<template id="my-choice"><placeholder for="body"></placeholder></template>
			<template id="unused-choice" lock="@cost + 3"></template>
			<section id="blue" scope>
				<wic-clipboard id="rules" expression-cost="@cost + 2"><p id="promoted">Rules</p></wic-clipboard>
				<my-choice id="bridge" hide="copy('@gate', hide) + 1"></my-choice>
				<my-choice id="initial" lock="copy('rules', expression-cost)" freeze="copy('unused-choice', lock)">
					<replacement for="body">
						<section scope id="@panel" wic-dynamic="id">
							<a href="#@gate" wic-dynamic="href">Initial</a>
						</section>
					</replacement>
				</my-choice>
			</section>
		`, false);

		expect(document.querySelector('template[id]')).toBeNull();
		expect(document.querySelector('wic-clipboard')).toBeNull();
		expect(element('promoted').parentElement?.id).toBe('blue');
		expect(element('blue__panel').querySelector('a')?.getAttribute('href')).toBe('#blue__panel__gate');
		expect(element('blue__panel').hasAttribute('wic-dynamic')).toBe(false);
		expect(element('initial').hasAttribute('lock')).toBe(false);
		expect(saved(result, 'initial', 'lock')?.resolvedValue).toBe('(blue__cost + 2)');
		expect(saved(result, 'initial', 'freeze')?.resolvedValue).toBe('(blue__cost + 3)');
		expect(saved(result, 'bridge', 'hide')?.resolved).toBeNull();
		expect(errors).toHaveLength(1);

		const clone = document.createElement('my-choice');
		clone.id = '@clone';
		clone.setAttribute('hide', "copy('bridge', hide) * 2");
		clone.setAttribute('lock', "copy('rules', expression-cost)");
		clone.innerHTML = `
			<replacement for="body">
				<my-choice id="@gate" hide="@cost"></my-choice>
				<section scope id="@later-panel" wic-dynamic="id">
					<a href="#@gate" wic-dynamic="href">Later</a>
				</section>
			</replacement>`;
		element('blue').append(clone);
		const later = initializeElements(clone);

		expect(saved(later, 'blue__clone', 'hide')?.resolvedValue).toBe('((blue__cost) + 1) * 2');
		expect(saved(later, 'blue__clone', 'lock')?.resolvedValue).toBe('(blue__cost + 2)');
		expect(element('blue__later-panel').querySelector('a')?.getAttribute('href')).toBe('#blue__later_panel__gate');
		expect(saved(result, 'bridge', 'hide')?.resolved).toBeNull();
		expect(element('bridge').hasAttribute('hide')).toBe(false);
		expect(saved(result, 'initial', 'lock')?.resolvedValue).toBe('(blue__cost + 2)');
		expect(errors).toHaveLength(1);
	});

	test('starts with a fresh copy-source registry when WIC state is initialized again', () => {
		const receiver = `<template id="my-choice"></template>
			<my-choice id="receiver" hide="copy('rules', expression-cost)"></my-choice>`;
		const first = prepareMarkup(
			receiver + '<wic-clipboard id="rules" expression-cost="9"></wic-clipboard>', false,
		);
		expect(saved(first, 'receiver', 'hide')?.resolvedValue).toBe('(9)');

		const second = prepareMarkup(receiver, false);
		expect(saved(second, 'receiver', 'hide')?.resolved).toBeNull();
		expect(errors.map(error => error.reason)).toEqual([
			'receiver.hide: Copy target is missing. (rules.expression-cost)',
		]);
	});

	test('generated IDs preserve removed template and clipboard sources across initialization batches', () => {
		const nextId = nextIdNumber(document);
		const templateId = `my-choice_${nextId}`;
		const clipboardId = `my-choice_${nextId + 2}`;
		const result = prepareMarkup(`
			<template id="my-choice"></template>
			<template id="${templateId}" hide="7"></template>
			<wic-clipboard id="${clipboardId}" expression-value="9"></wic-clipboard>
			<my-choice data-generated hide="copy('${templateId}', hide)"></my-choice>
		`, false);
		const initial = document.querySelector('my-choice')!;
		expect(initial.id).toBe(`my-choice_${nextId + 1}`);
		expect(result.instances.get(initial)?.attributes.get('hide')?.resolvedValue).toBe('(7)');
		expect(document.querySelector('template, wic-clipboard')).toBeNull();

		const later = document.createElement('my-choice');
		later.setAttribute('hide', `copy('${clipboardId}', expression-value)`);
		later.setAttribute('lock', `copy('${templateId}', hide)`);
		document.body.append(later);
		const next = initializeElements(later);
		expect(later.id).toBe(`my-choice_${nextId + 3}`);
		expect(next.instances.get(later)?.attributes.get('hide')?.resolvedValue).toBe('(9)');
		expect(next.instances.get(later)?.attributes.get('lock')?.resolvedValue).toBe('(7)');
		expect(result.instances.get(initial)?.attributes.get('hide')?.resolvedValue).toBe('(7)');
		expect(errors).toEqual([]);
	});

	test('shares a completed expression across both branches of a diamond in each receiver scope', () => {
		const cache: ScopeCache = new WeakMap();
		const blue = extendScope(cache, EMPTY_SCOPE, 'blue');
		const green = extendScope(cache, EMPTY_SCOPE, 'green');
		function owner(id: string, value: string, scope = EMPTY_SCOPE, receiver = false): ConfigurationOwner {
			const element = document.createElement('my-choice');
			element.id = id;
			const definition = readConfigurationDefinition(element, 'hide', 'expression', value);
			if (!definition) throw new Error(`Expected a reusable definition for ${id}.hide.`);
			return {
				element, id, scope, receiver, copyable: true,
				attributes: new Map([['hide', { kind: 'expression', originalValue: value, resolvedValue: '', definition }]]),
			};
		}
		const first = owner('blue-root', "copy('b', hide) + copy('c', hide)", blue, true);
		const second = owner('green-root', "copy('b', hide) + copy('c', hide)", green, true);
		const b = owner('b', "copy('d', hide) + 1");
		const c = owner('c', "copy('d', hide) * 2");
		const d = owner('d', "copy('leaf', hide) + @gain");
		const leaf = owner('leaf', '2');
		const registry = new Map([first, second, b, c, d, leaf].map(source => [source.id!, source]));
		const lookups = spyOn(registry, 'get');
		const batch = createCopyResolutionBatch(registry, [first, second]);

		function expanded(source: ConfigurationOwner, scope: ScopeContext) {
			const result = batch.get(source, 'hide', scope);
			if (result?.kind !== 'expression') throw new Error(`Expected a completed operand for ${source.id}.hide.`);
			return result;
		}
		for (const scope of [blue, green]) {
			const shared = expanded(d, scope);
			expect(expanded(b, scope).parts.find(part => typeof part !== 'string')).toBe(shared);
			expect(expanded(c, scope).parts.find(part => typeof part !== 'string')).toBe(shared);
			expect(shared.text).toBeUndefined();
		}
		expect(expanded(d, blue)).not.toBe(expanded(d, green));
		expect(lookups.mock.calls.filter(([id]) => id === 'leaf')).toHaveLength(1);
		expect(errors).toEqual([]);
	});

	test('visits a reused list once while materializing its winning entries', () => {
		let visits = 0;
		const base: ExpandedList = {
			kind: 'contributions',
			get parts(): ExpandedList['parts'] {
				visits++;
				return [{
					kind: 'entry', label: 'score', labelText: 'score', expression: { kind: 'expression', parts: ['1'], expression: { type: 'Literal', value: 1, raw: '1' } },
				}];
			},
		};
		let result = base;
		for (let depth = 0; depth < 19; depth++) {
			result = { kind: 'contributions', parts: [result, result] };
		}

		expect(materializeConfiguration({
			kind: 'contributions',
			parts: [
				result,
				{ kind: 'entry', label: 'score', labelText: 'score', expression: { kind: 'expression', parts: ['2'], expression: { type: 'Literal', value: 2, raw: '2' } } },
				result,
			],
		})).toEqual({
			kind: 'contributions',
			items: [{ kind: 'entry', label: 'score', labelText: 'score', expressionText: '1',
				expression: { type: 'Literal', value: 1, raw: '1' } }],
		});
		expect(visits).toBe(1);
	});

	test('stores final text only for the requested expression in a deep copy chain', () => {
		let root: ExpandedExpression = { kind: 'expression', parts: ['1'], expression: { type: 'Literal', value: 1, raw: '1' } };
		const operands: ExpandedExpression[] = [];
		const depth = 1000;
		for (let index = 0; index < depth; index++) {
			operands.push(root);
			root = { kind: 'expression', parts: ['(', root, ')'], expression: root.expression };
		}

		const expressionText = '('.repeat(depth) + '1' + ')'.repeat(depth);
		expect(materializeConfiguration(root)).toEqual({ kind: 'expression', expressionText, expression: root.expression });
		expect(root.text).toBe(expressionText);
		expect(operands.every(operand => operand.text === undefined)).toBe(true);
	});
});
