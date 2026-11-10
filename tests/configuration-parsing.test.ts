import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import { parseConfigurationExpression } from '../src/configuration-parsing.ts';
import { diagnostics, type ConfigurationDiagnostic } from '../src/diagnostics.ts';
import { initializeElements } from '../src/elements-initialization.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import { initializeWicState } from '../src/wic-state.ts';

describe('configuration expression syntax', () => {
	test.each(['**', '^'])('parses %s with right associativity above multiplication', operator => {
		expect(parseConfigurationExpression(`2 * 3 ${operator} 4 ${operator} 5 + 6`)).toMatchObject({
			expression: {
				type: 'BinaryExpression', operator: '+', right: { type: 'Literal', value: 6 },
				left: {
					type: 'BinaryExpression', operator: '*', left: { type: 'Literal', value: 2 },
					right: {
						type: 'BinaryExpression', operator, left: { type: 'Literal', value: 3 },
						right: {
							type: 'BinaryExpression', operator,
							left: { type: 'Literal', value: 4 }, right: { type: 'Literal', value: 5 },
						},
					},
				},
			},
		});
	});

	test('combines logical aliases with ordinary logical operators at their respective precedence levels', () => {
		expect(parseConfigurationExpression('a | b || c & d && e')).toMatchObject({
			expression: {
				type: 'BinaryExpression', operator: '||',
				left: { type: 'BinaryExpression', operator: '|', left: { name: 'a' }, right: { name: 'b' } },
				right: {
					type: 'BinaryExpression', operator: '&&', right: { name: 'e' },
					left: { type: 'BinaryExpression', operator: '&', left: { name: 'c' }, right: { name: 'd' } },
				},
			},
		});
	});

	test('preserves conditional, grouping, unary and comparison structure without folding literals', () => {
		expect(parseConfigurationExpression('!(gold + 2 >= 4) ? -3 : +5')).toMatchObject({
			expression: {
				type: 'ConditionalExpression',
				test: {
					type: 'UnaryExpression', operator: '!', argument: {
						type: 'BinaryExpression', operator: '>=',
						left: { type: 'BinaryExpression', operator: '+' }, right: { value: 4 },
					},
				},
				consequent: { type: 'UnaryExpression', operator: '-', argument: { value: 3 } },
				alternate: { type: 'UnaryExpression', operator: '+', argument: { value: 5 } },
			},
		});
	});

	test.each([
		['0', 0], ['1.25', 1.25], ['true', true], ['false', false], ['"text;:+=value"', 'text;:+=value'],
		["'escaped\\'text'", "escaped'text"], [String.raw`"\x41\u0042\u{1F600}\141++"`, 'AB😀a++'],
	])('decodes the literal %s while retaining its spelling', (raw, value) => {
		expect(parseConfigurationExpression(raw)).toEqual({ expression: { type: 'Literal', raw, value } });
	});

	test.each([
		'unknown', 'null', 'this', 'class', 'café', '𐐀name', 'a\u200Cb', 'a\u200Db',
	])('parses WIC counter identifier %s as an Identifier', name => {
		expect(parseConfigurationExpression(name)).toEqual({ expression: { type: 'Identifier', name } });
	});

	test.each([
		'😀', '\u0301name', String.raw`\u002Dname`, String.raw`\u0030name`,
		String.raw`\uD801\uDC00`, String.raw`tr\u0075e`, String.raw`fals\u0065`,
		String.raw`\u0067old`, String.raw`\u{10400}name`, String.raw`a\u0030`,
	])('rejects invalid expression identifier spelling %s', text => {
		expect(parseConfigurationExpression(text)).toHaveProperty('reason', expect.any(String));
	});

	test.each(['==', '!=', '===', '!==', '<', '<=', '>', '>=', '-', '/', '%'])(
		'accepts the binary operator %s', operator => {
			expect(parseConfigurationExpression(`a ${operator} b`)).toMatchObject({
				expression: { type: 'BinaryExpression', operator, left: { name: 'a' }, right: { name: 'b' } },
			});
		},
	);

	test.each(['selected', 'selectable', 'locked', 'forceSelected', 'frozen', 'hidden'])(
		'accepts direct %s calls with one argument', name => {
			expect(parseConfigurationExpression(`${name}(unknown)`)).toMatchObject({
				expression: {
					type: 'CallExpression', callee: { type: 'Identifier', name },
					arguments: [{ type: 'Identifier', name: 'unknown' }],
				},
			});
			for (const args of ['', 'a, b']) {
				expect(parseConfigurationExpression(`${name}(${args})`)).toMatchObject({
					reason: `Function "${name}" expects 1 argument.`,
					node: { type: 'CallExpression', callee: { name } },
				});
			}
		},
	);

	test.each(['round', 'floor', 'ceil'])('accepts both %s arities while retaining unevaluated arguments', name => {
		const identifier = { type: 'Identifier', name: 'unknown' };
		const call = { type: 'CallExpression', callee: { type: 'Identifier', name } };
		expect(parseConfigurationExpression(`${name}(unknown)`)).toMatchObject({
			expression: { ...call, arguments: [identifier] },
		});
		expect(parseConfigurationExpression(`${name}(unknown, selected(missing) + 2)`)).toMatchObject({
			expression: { ...call, arguments: [
				identifier,
				{ type: 'BinaryExpression', operator: '+', left: { type: 'CallExpression' }, right: { value: 2 } },
			] },
		});
		for (const args of ['', '1, 2, 3']) {
			expect(parseConfigurationExpression(`${name}(${args})`)).toMatchObject({
				reason: `Function "${name}" expects 1 or 2 arguments.`, node: call,
			});
		}
	});

	test('allows a trailing comma after a call argument', () => {
		const parsed = parseConfigurationExpression('round(1,)');
		expect(parsed).toMatchObject({
			expression: {
				type: 'CallExpression', callee: { name: 'round' }, arguments: [{ type: 'Literal', value: 1 }],
			},
		});
		expect(parsed).toEqual(parseConfigurationExpression('round(1)'));
	});

	test.each(['round(1 2)', 'round(1; 2)', 'round(,1)', 'round(1,,2)', 'round(,)', '(1,)', '1,'])(
		'requires commas between call arguments and a single complete expression in %s', expression => {
			expect(parseConfigurationExpression(expression)).toEqual({
				reason: expect.stringContaining('Unable to parse expression:'),
			});
		},
	);

	test.each([
		'a ?? b', 'a << b', 'a >> b', 'a >>> b', '~a', '++a', 'a++', '--a', 'a--',
		'object.member', 'object[key]', '[1, 2]', '1, 2', '1; 2', '(1, 2)',
		'unknown(1)', 'Selected(1)', 'constructor(1)', 'toString(1)', '__proto__(1)',
		'object.selected(1)', 'selected.call(1)', 'selected(1)(2)', 'selected?.(1)',
		'selected(unknown(1))', 'selected([1])', 'round(object.value)',
		'false && unknown(1)', 'true || object.value', 'true ? 1 : [2]', 'false ? object.value : 1',
		'1 + (true ? 2 : object[key])', '(', '1 +', String.raw`"bad\u00XX"`,
	])('rejects the whole expression including unsupported nested syntax: %s', expression => {
		expect(parseConfigurationExpression(expression)).toHaveProperty('reason', expect.any(String));
	});

	test('returns the offending node even in an unevaluated branch', () => {
		expect(parseConfigurationExpression('true ? 1 : unknown(2)')).toEqual({
			reason: 'Unsupported function "unknown".', node: { type: 'Identifier', name: 'unknown' },
		});
	});
});

describe('configuration expression preparation', () => {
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

	function setupMarkup(markup: string, keepConfigurations = false) {
		document.body.innerHTML = markup;
		initializeWicState(discoverTemplates(document), keepConfigurations);
	}

	test.each([
		['selected', ' += ', '@bad'], ['exclusive', ': ', String.raw`"bad;:@label\""`],
		['colors', ': ', String.raw`"bad;:@label\""`],
	])('discards an invalid %s expression and reports its complete authored list item', (name, separator, label) => {
		setupMarkup(`
			<template id="my-choice"></template>
			<section id="trip-a" scope><my-choice></my-choice></section>
		`);
		const choice = document.querySelector('my-choice')!;
		const offendingPart = `${label}${separator}true ? 1 : @unknown("a;b")`;
		const originalValue = `same${separator}1; ${offendingPart}; same${separator}3; last${separator}4`;
		choice.setAttribute(name, originalValue);

		const attribute = initializeElements(document).instances.get(choice)?.attributes.get(name);

		expect(attribute?.definition).toMatchObject({ items: [
			{ labelText: 'same' }, { labelText: label }, { labelText: 'same' }, { labelText: 'last' },
		] });
		const resolved = attribute?.resolved;
		if (!resolved || resolved.kind === 'expression') throw new Error('Expected a resolved list.');
		expect(resolved.items).toHaveLength(2);
		expect(new Map(resolved.items.map(item => [item.label, item.expression]))).toEqual(new Map([
			['same', { type: 'Literal', raw: '3', value: 3 }],
			['last', { type: 'Literal', raw: '4', value: 4 }],
		]));
		expect(errors).toEqual([{
			source: choice, attributeName: name, attributeValue: originalValue, offendingPart,
			reason: 'Unsupported function "trip_a__unknown".',
			details: { node: { type: 'Identifier', name: 'trip_a__unknown' } },
		}]);
	});

	test.each(['selectable', 'selectable=""', 'selectable=" \t "'])(
		'prepares %s without a parsing error or a copyable expression', attribute => {
			setupMarkup(`
				<template id="my-choice" selectable="ready"></template>
				<my-choice ${attribute}></my-choice>
			`);
			const prepared = initializeElements(document);
			const choice = document.querySelector('my-choice')!;
			const instance = prepared.instances.get(choice)!;

			// Empty overrides retain presence and source while leaving the state default unavailable as a copy expression.
			expect(instance.selectablePresent).toBe(true);
			expect(instance.selectedPresent).toBe(false);
			const selectable = instance.attributes.get('selectable');
			expect(selectable?.definition).toEqual({ kind: 'expression', parts: null, text: '' });
			expect(selectable?.resolved).toBeNull();
			expect(errors).toHaveLength(0);
			expect(initializeElements(document).instances.size).toBe(0);
			expect(errors).toHaveLength(0);
		},
	);

	test.each([false, true])('prepares quoted groups on both owners with retention %s', keepConfigurations => {
		const value = `'@hand'; "@hand": @ready; ''; "  "`;
		setupMarkup(`
			<template id="my-choice" exclusive="'@hand'; &quot;@hand&quot;: @ready; ''; &quot;  &quot;"></template>
			<section id="trip-a" scope><my-choice></my-choice>
				<wic-clipboard exclusive-gear="'@hand'; &quot;@hand&quot;: @ready; ''; &quot;  &quot;"></wic-clipboard>
			</section>
		`, keepConfigurations);
		const clipboard = document.querySelector('wic-clipboard')!;
		const prepared = initializeElements(document);
		const choice = document.querySelector('my-choice')!;
		const receiver = prepared.instances.get(choice)!.attributes.get('exclusive')!;
		const reusable = prepared.providedElements.get(clipboard)!.get('exclusive-gear')!;

		for (const attribute of [receiver, reusable]) {
			expect(attribute.originalValue).toBe(value);
			expect(attribute.definition).toMatchObject({ kind: 'groups', items: [
				{ labelText: "'@hand'", expressionText: null },
				{ labelText: '"@hand"', expressionText: '@ready' },
				{ labelText: "''", expressionText: null },
				{ labelText: '"  "', expressionText: null },
			] });
		}
		if (receiver.resolved?.kind !== 'groups') throw new Error('Expected resolved groups.');
		expect(new Set(receiver.resolved.items)).toEqual(new Set([
			{ kind: 'entry', labelText: '"trip_a__hand"', label: 'trip_a__hand', expressionText: 'trip_a__ready',
				expression: { type: 'Identifier', name: 'trip_a__ready' } },
			{ kind: 'entry', labelText: "''", label: '', expressionText: null, expression: null },
			{ kind: 'entry', labelText: '"  "', label: '  ', expressionText: null, expression: null },
		]));
		expect(reusable.resolvedValue).toBe(value);
		expect(choice.getAttribute('exclusive')).toBe(keepConfigurations ? receiver.resolvedValue : null);
		expect(clipboard.isConnected).toBe(keepConfigurations);
		if (keepConfigurations) expect(clipboard.getAttribute('exclusive-gear')).toBe(value);
		expect(initializeElements(document).instances.size).toBe(0);
		expect(errors).toEqual([]);
	});

	test('validates captured receiver attributes after traversal and preserves original diagnostic values', () => {
		setupMarkup(`
			<template id="my-choice"><a href="#@done" wic-dynamic="href"></a></template>
			<section id="trip-a" scope>
				<my-choice lock="@@missing" selectable="@ready + [1]" id="@choice"></my-choice>
			</section>
		`);
		const choice = document.querySelector('my-choice')!;
		const observed: { attributeName: string | undefined; id: string; href: string | null }[] = [];
		errorSpy.mockImplementation(diagnostic => {
			errors.push(diagnostic);
			observed.push({
				attributeName: diagnostic.attributeName, id: diagnostic.source.id,
				href: choice.querySelector('a')!.getAttribute('href'),
			});
		});

		const instance = initializeElements(document).instances.get(choice)!;

		expect(observed).toEqual([
			{ attributeName: 'selectable', id: 'trip_a__choice', href: '#trip_a__done' },
			{ attributeName: 'lock', id: 'trip_a__choice', href: '#trip_a__done' },
		]);
		expect(errors).toMatchObject([
			{
				source: choice, attributeName: 'selectable', attributeValue: '@ready + [1]', offendingPart: '@ready + [1]',
				reason: 'Unsupported expression node "ArrayExpression".', details: { node: { type: 'ArrayExpression' } },
			},
			{ source: choice, attributeName: 'lock', attributeValue: '@@missing', offendingPart: '@@' },
		]);
		expect(instance.attributes.get('selectable')).toMatchObject({
			originalValue: '@ready + [1]', resolvedValue: '', resolved: null,
			definition: { kind: 'expression', text: '@ready + [1]' },
		});
		expect(instance.attributes.get('lock')).toMatchObject({
			originalValue: '@@missing', resolvedValue: '__missing',
			definition: { kind: 'expression', text: '@@missing' },
			resolved: { kind: 'expression', expressionText: '__missing' },
		});
	});

	test.each([false, true])('preparation validates copy arguments on every owner with retention %s', keepConfigurations => {
		setupMarkup(`
			<template id="my-choice"
				selected="before += 1; copy(@target, selected); after += copy('@rules', expression-value)"
				exclusive="before; copy('target', attribute + suffix); after: true"
				colors="before: true; copy(false, colors); after: false">
				<a data-descendant href="#@done" wic-dynamic="href"></a>
			</template>
			<section id="trip-a" scope>
				<my-choice id="@choice" freeze="copy(target, attribute)"></my-choice>
				<wic-clipboard id="@rules" expression-value="@gold"
					selected-points="before += 1; copy('target', 1 + 2); after += 2"
					exclusive-groups="before; copy(flag ? 'a' : 'b', exclusive); after: true"
					colors-classes="before: true; copy('target', 'colors' + suffix); after: false"></wic-clipboard>
				<wic-counter expression="copy(target, attribute)"
					colors="before: true; copy(selected('choice'), colors); after: false"></wic-counter>
			</section>
		`, keepConfigurations);
		const choice = document.querySelector('my-choice')!;
		const clipboard = document.querySelector('wic-clipboard')!;
		const counter = document.querySelector('wic-counter')!;
		const prepared = initializeElements(document);
		const instance = prepared.instances.get(choice)!;
		const clipboardAttributes = prepared.providedElements.get(clipboard)!;
		const counterAttributes = prepared.providedElements.get(counter)!;

		for (const attribute of [
			instance.attributes.get('selected'), instance.attributes.get('exclusive'), instance.attributes.get('colors'),
			clipboardAttributes.get('selected-points'), clipboardAttributes.get('exclusive-groups'),
			clipboardAttributes.get('colors-classes'), counterAttributes.get('colors'),
		]) {
			expect(attribute?.definition).toMatchObject({ items: [
				{ kind: 'entry', labelText: 'before' }, { kind: 'entry', labelText: 'after' },
			] });
		}
		expect(instance.attributes.get('selected')?.resolvedValue).toBe('before += 1; after += (trip_a__gold)');
		expect(instance.attributes.get('freeze')?.resolved).toBeNull();
		expect(counterAttributes.get('expression')?.resolved).toBeNull();
		expect(instance.selectedPresent).toBe(true);
		expect(instance.selectablePresent).toBe(false);
		expect(errors.map(error => [error.source, error.attributeName])).toEqual([
			[instance.template.element, 'selected'], [instance.template.element, 'exclusive'], [instance.template.element, 'colors'],
			[choice, 'freeze'],
			[clipboard, 'selected-points'], [clipboard, 'exclusive-groups'], [clipboard, 'colors-classes'],
			[counter, 'expression'], [counter, 'colors'],
		]);
		expect(errors[0]).toMatchObject({
			attributeValue: "before += 1; copy(@target, selected); after += copy('@rules', expression-value)",
			offendingPart: 'copy(@target, selected)',
		});
		expect(choice.querySelector('[data-descendant]')?.getAttribute('href')).toBe('#trip_a__done');
		expect(initializeElements(document).instances.size).toBe(0);
		expect(errors).toHaveLength(9);

		const parent = document.querySelector('section')!;
		parent.id = 'edited';
		const later = document.createElement('wic-counter');
		later.setAttribute('colors', "copy('@target', colors); later: true");
		parent.append(later);
		const next = initializeElements(later);
		expect(next.providedElements.get(later)!.get('colors')?.resolved).toMatchObject({
			kind: 'colors', items: [{ labelText: 'later' }],
		});
		expect(errors).toHaveLength(10);
		expect(errors[9]).toMatchObject({
			source: later, attributeValue: "copy('@target', colors); later: true",
		});
		expect(JSON.stringify(errors[9]!.details)).toContain('trip_a__target');
	});

	test('preserves presence flags for rejected and empty overrides without synthesizing missing configuration', () => {
		setupMarkup(`
			<template id="my-choice" selectable="true" selected="gold += 1"></template>
			<template id="my-plain"></template>
			<my-choice selectable="" selected="gold += [1]"></my-choice><my-plain></my-plain>
			<wic-counter></wic-counter><wic-counter expression=""></wic-counter>
		`);
		const prepared = initializeElements(document);
		const instance = prepared.instances.get(document.querySelector('my-choice')!)!;
		const plain = prepared.instances.get(document.querySelector('my-plain')!)!;
		const counters = document.querySelectorAll('wic-counter');

		expect(instance.selectablePresent).toBe(true);
		expect(instance.selectedPresent).toBe(true);
		expect(instance.attributes.get('selectable')).toMatchObject({ originalValue: '', resolved: null });
		expect(instance.attributes.get('selected')).toMatchObject({ originalValue: 'gold += [1]', resolvedValue: '' });
		expect(plain.selectablePresent).toBe(false);
		expect(plain.selectedPresent).toBe(false);
		expect(plain.attributes.has('selectable')).toBe(false);
		expect(plain.attributes.has('selected')).toBe(false);
		expect(prepared.providedElements.get(counters[0]!)?.has('expression')).toBe(false);
		expect(prepared.providedElements.get(counters[1]!)?.get('expression')).toMatchObject({
			originalValue: '', resolved: null,
		});
		expect(errors.map(error => error.attributeName)).toEqual(['selected', 'expression']);
	});

	test('retains saved definition and result identities across repeated preparation and resolves later subtrees', () => {
		setupMarkup(`
			<template id="my-choice" selectable="@ready" lock="[1]"></template>
			<section id="trip-a" scope><my-choice></my-choice></section>
		`);
		const first = initializeElements(document);
		const parent = document.querySelector('section')!;
		const choice = document.querySelector('my-choice')!;
		const attributes = first.instances.get(choice)!.attributes;
		const selectable = attributes.get('selectable')!;
		const { definition, resolved } = selectable;
		choice.setAttribute('selectable', 'edited + [1]');
		parent.id = 'edited-scope';

		expect(initializeElements(document).instances.size).toBe(0);
		expect(attributes.get('selectable')).toBe(selectable);
		expect(selectable.definition).toBe(definition);
		expect(selectable.resolved).toBe(resolved);
		expect(selectable.resolvedValue).toBe('trip_a__ready');
		expect(errors).toHaveLength(1);

		const later = document.createElement('wic-counter');
		later.setAttribute('expression', '@gold + 2');
		parent.append(later);
		const next = initializeElements(later);
		expect(next.instances.size).toBe(0);
		expect(next.providedElements.size).toBe(1);
		expect(next.providedElements.get(later)?.get('expression')?.resolved).toMatchObject({
			kind: 'expression', expressionText: 'trip_a__gold + 2',
			expression: {
				type: 'BinaryExpression', operator: '+',
				left: { type: 'Identifier', name: 'trip_a__gold' }, right: { type: 'Literal', value: 2 },
			},
		});
		expect(errors).toHaveLength(1);
	});
});
