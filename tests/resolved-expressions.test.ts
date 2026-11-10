import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import { diagnostics, type ConfigurationDiagnostic } from '../src/diagnostics.ts';
import { initializeElements } from '../src/elements-initialization.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import { initializeWicState } from '../src/wic-state.ts';

describe('resolved receiver expressions', () => {
	let window: Window;
	let document: Document;
	let errors: ConfigurationDiagnostic[];
	let errorSpy: Mock<typeof diagnostics.error>;

	beforeEach(() => {
		window = new Window();
		document = window.document as unknown as Document;
		errors = [];
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(error => { errors.push(error); });
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		await window.happyDOM.close();
	});

	function prepare(markup: string, keepConfigurations = true) {
		document.body.innerHTML = markup;
		initializeWicState(discoverTemplates(document, keepConfigurations), keepConfigurations);
		return initializeElements(document);
	}

	function element(selector: string): Element {
		const found = document.querySelector(selector);
		if (!found) throw new Error(`Expected prepared element matching ${selector}.`);
		return found;
	}

	test.each([false, true])('checks copy targets before parsing an instance expression (target exists: %s)', targetExists => {
		const authored = "copy('missing', hide) +";
		const result = prepare(`
			<template id="my-choice"></template>
			<my-choice id="receiver" hide="${authored}"></my-choice>
			${targetExists ? '<my-choice id="missing" hide="2"></my-choice>' : ''}
		`);
		const receiver = element('#receiver');

		expect(receiver.hasAttribute('hide')).toBe(false);
		expect(result.instances.get(receiver)?.attributes.get('hide')?.resolved).toBeNull();
		expect(errors).toHaveLength(1);
		expect(errors[0]).toMatchObject({ source: receiver, attributeName: 'hide', attributeValue: authored });
		expect(errors[0]?.reason).toMatch(targetExists ? /Unable to parse expression/ : /Copy target is missing/);
	});

	test('looks up direct copy calls outside strings', () => {
		prepare(`
			<template id="my-choice"></template>
			<my-choice id="string" hide="&quot;copy('missing', hide)"></my-choice>
			<my-choice id="member" hide="obj. copy('missing', hide)"></my-choice>
		`);

		expect(errors).toHaveLength(2);
		expect(errors).toContainEqual(expect.objectContaining({
			source: element('#string'), reason: expect.stringContaining('Unclosed quote'),
		}));
		expect(errors).toContainEqual(expect.objectContaining({
			source: element('#member'), reason: 'Only direct calls to WIC functions are allowed.',
		}));
	});

	test('returns complete receiver trees for scalar expressions and the last valid list entries', () => {
		const prepared = prepare(`
			<template id="my-choice"></template>
			<section id="blue" scope>
				<my-choice id="receiver" hide="copy('@bridge', hide) * 3"
					selected="@gold += 1; copy('rules', selected-base); @gold += 9 +"
					exclusive="copy('rules', exclusive-base)"></my-choice>
				<my-choice id="@bridge" hide="copy('rules', expression-cost) + 2"></my-choice>
				<wic-counter expression="copy('@bridge', hide)"></wic-counter>
			</section>
			<wic-clipboard id="rules" expression-cost="@gate" selected-base="@gold += copy('rules', expression-cost)"
				exclusive-base="@kit; @bonus: @gate"></wic-clipboard>
		`, false);
		const receiver = element('#receiver');
		const counter = element('wic-counter');
		const attributes = prepared.instances.get(receiver)?.attributes;
		const gate = { type: 'Identifier', name: 'blue__gate' };
		const sum = { type: 'BinaryExpression', operator: '+', left: gate, right: { type: 'Literal', value: 2 } };

		expect(receiver.hasAttribute('hide')).toBe(false);
		expect(attributes?.get('hide')?.resolved).toMatchObject({
			kind: 'expression', expressionText: '((blue__gate) + 2) * 3',
			expression: { type: 'BinaryExpression', operator: '*', left: sum, right: { type: 'Literal', value: 3 } },
		});
		expect(counter.hasAttribute('id')).toBe(false);
		expect(counter.hasAttribute('expression')).toBe(false);
		expect(prepared.providedElements.get(counter)?.get('expression')?.resolved).toMatchObject({
			kind: 'expression', expressionText: '((blue__gate) + 2)', expression: sum,
		});
		expect(attributes?.get('selected')?.resolved).toMatchObject({
			kind: 'contributions', items: [{ label: 'blue__gold', expressionText: '(blue__gate)', expression: gate }],
		});
		expect(attributes?.get('exclusive')?.resolved).toMatchObject({
			kind: 'groups', items: [
				{ label: 'blue__kit', expressionText: null, expression: null },
				{ label: 'blue__bonus', expressionText: 'blue__gate', expression: gate },
			],
		});
		expect(errors).toHaveLength(1);
		expect(errors[0]).toMatchObject({ source: receiver, attributeName: 'selected' });
		expect(errors[0]?.reason).toMatch(/Unable to parse expression/);
	});

	test('reuses the checked tree for an unchanged template default in a later batch', () => {
		const first = prepare(`
			<template id="my-choice" hide="gold > 2"></template>
			<my-choice id="first"></my-choice>
		`, false);
		const clone = document.createElement('my-choice');
		document.body.append(clone);
		const later = initializeElements(clone);
		const initial = first.instances.get(element('#first'))?.attributes.get('hide')?.resolved;
		const inherited = later.instances.get(clone)?.attributes.get('hide')?.resolved;
		if (initial?.kind !== 'expression' || inherited?.kind !== 'expression') {
			throw new Error('Expected resolved template defaults in both batches.');
		}

		expect(initial.expression).toMatchObject({ type: 'BinaryExpression', operator: '>' });
		expect(inherited.expression).toBe(initial.expression);
		expect(errors).toEqual([]);
	});

	test('preserves the presence of a rejected template selectable default across instances', () => {
		const result = prepare(`
			<template id="my-choice" selectable="1 +"></template>
			<my-choice id="first"></my-choice>
			<my-choice id="second" hide="copy('first', selectable)" lock="copy('my-choice', selectable)"></my-choice>
		`);
		const template = element('#my-choice');
		const first = element('#first');
		const second = element('#second');

		for (const instance of [first, second]) {
			expect(result.instances.get(instance)?.selectablePresent).toBe(true);
			expect(instance.hasAttribute('selectable')).toBe(false);
		}
		expect(template.hasAttribute('selectable')).toBe(false);
		expect(result.instances.get(second)?.attributes.get('hide')?.resolved).toBeNull();
		expect(result.instances.get(second)?.attributes.get('lock')?.resolved).toBeNull();
		expect(errors).toHaveLength(3);
		expect(errors).toContainEqual(expect.objectContaining({ source: template, attributeName: 'selectable' }));
		expect(errors).toContainEqual(expect.objectContaining({ source: second, attributeName: 'hide' }));
		expect(errors).toContainEqual(expect.objectContaining({ source: second, attributeName: 'lock' }));
	});

	test('validates source-only syntax without binding template or clipboard parameters to their own scope', () => {
		prepare(`
			<template id="my-choice"></template>
			<template id="source-only" hide="copy('rules', expression-cost) + @@bonus" lock="@gate +"></template>
			<section id="1" scope>
				<wic-clipboard id="rules" expression-cost="@gate" expression-invalid="@gate +"></wic-clipboard>
			</section>
			<section id="blue" scope><section id="inner" scope>
				<my-choice id="receiver" hide="copy('source-only', hide)"></my-choice>
			</section></section>
		`);
		const template = element('#source-only');
		const clipboard = element('#rules');
		const receiver = element('#receiver');

		expect(template.getAttribute('hide')).toBe("copy('rules', expression-cost) + @@bonus");
		expect(clipboard.getAttribute('expression-cost')).toBe('@gate');
		expect(receiver.getAttribute('hide')).toBe('((inner__gate) + blue__bonus)');
		expect(template.hasAttribute('lock')).toBe(false);
		expect(clipboard.hasAttribute('expression-invalid')).toBe(false);
		expect(errors).toHaveLength(2);
		expect(errors).toContainEqual(expect.objectContaining({ source: template, attributeName: 'lock' }));
		expect(errors).toContainEqual(expect.objectContaining({ source: clipboard, attributeName: 'expression-invalid' }));
	});
});
