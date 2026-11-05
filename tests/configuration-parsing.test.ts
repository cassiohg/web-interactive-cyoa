import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import type {
	CapturedAttribute, CapturedAttributes, ConfigurationKind, ExtractedExpression, ExtractedList,
} from '../src/configuration-data.ts';
import { extractConfigurationAttribute } from '../src/configuration-extraction.ts';
import { parseConfigurationAttributeExpressions } from '../src/configuration-parsing.ts';
import type { ConfigurationDiagnostic, Diagnostics } from '../src/diagnostics.ts';
import { createIdAllocator } from '../src/id-allocator.ts';
import { createPreparation } from '../src/template-expansion.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import { createTemplateNestingGuard } from '../src/template-nesting.ts';

describe('configuration expression parsing', () => {
	let window: Window;
	let document: Document;
	let source: Element;
	let errors: ConfigurationDiagnostic[];
	let diagnostics: Diagnostics;

	beforeEach(() => {
		window = new Window();
		document = window.document as unknown as Document;
		source = document.createElement('my-choice');
		document.body.append(source);
		errors = [];
		diagnostics = {
			error: diagnostic => { errors.push(diagnostic); },
			warn: () => {},
			stateChange: () => {},
		};
	});

	afterEach(async () => {
		await window.happyDOM.close();
	});

	/** Creates saved extraction records so parsing is tested independently of live attributes. */
	function extract(kind: ConfigurationKind, value: string, name = 'configuration', originalValue = value) {
		const attribute: CapturedAttribute = { kind, originalValue, resolvedValue: value };
		const attributes: CapturedAttributes = new Map([[name, attribute]]);
		extractConfigurationAttribute(source, name, attribute, diagnostics);
		return { attribute, attributes };
	}

	/** Narrows the public discriminated record for scalar assertions. */
	function scalar(attribute: CapturedAttribute): ExtractedExpression {
		if (attribute.kind !== 'expression' || !attribute.extracted) throw new Error('Expected extracted scalar.');
		return attribute.extracted;
	}

	/** Narrows the public discriminated record for list assertions. */
	function list(attribute: CapturedAttribute): ExtractedList {
		if (!attribute.kind || attribute.kind === 'expression' || !attribute.extracted) {
			throw new Error('Expected extracted list.');
		}
		return attribute.extracted;
	}

	/** Parses a scalar and returns its saved result without evaluating it. */
	function parse(value: string) {
		const { attribute } = extract('expression', value);
		parseConfigurationAttributeExpressions(source, 'configuration', attribute, diagnostics);
		return scalar(attribute).expression;
	}

	/** Creates the actual retained preparation operation for initial and later subtree calls. */
	function preparation(markup: string) {
		document.body.innerHTML = markup;
		return createPreparation(
			discoverTemplates(document, diagnostics), createIdAllocator(document),
			createTemplateNestingGuard(diagnostics), diagnostics, false,
		);
	}

	test('adds an AST in place while preserving saved strings, extracted records and attribute maps', () => {
		const original = '  @gold + 2  ';
		const resolved = '  trip__gold + 2  ';
		const { attribute, attributes } = extract('expression', resolved, 'selectable', original);
		const content = scalar(attribute);
		expect(content).not.toHaveProperty('expression');

		for (const [name, attribute] of attributes) {
			parseConfigurationAttributeExpressions(source, name, attribute, diagnostics);
		}

		expect(attributes.get('selectable')).toBe(attribute);
		expect(attribute.extracted).toBe(content);
		expect(attribute.originalValue).toBe(original);
		expect(attribute.resolvedValue).toBe(resolved);
		expect(content.expressionText).toBe('trip__gold + 2');
		expect(content.expression).toMatchObject({
			type: 'BinaryExpression', operator: '+',
			left: { type: 'Identifier', name: 'trip__gold' }, right: { type: 'Literal', value: 2 },
		});
		expect(errors).toHaveLength(0);
	});

	test('distinguishes missing records from empty scalar and list errors', () => {
		const attributes: CapturedAttributes = new Map([
			['id', { kind: undefined, originalValue: 'choice', resolvedValue: 'choice' }],
			['unextracted', { kind: 'expression', originalValue: '1', resolvedValue: '1' }],
		]);
		for (const [name, kind, value] of [
			['empty', 'expression', ''], ['whitespace', 'expression', ' \t '],
			['selected', 'contributions', ''], ['exclusive', 'groups', '; ;'], ['colors', 'colors', ' '],
		] as const) {
			attributes.set(name, extract(kind, value, name).attribute);
		}

		for (const [name, attribute] of attributes) {
			parseConfigurationAttributeExpressions(source, name, attribute, diagnostics);
		}

		expect(attributes.has('missing')).toBe(false);
		expect(attributes.get('id')).not.toHaveProperty('extracted');
		expect(attributes.get('unextracted')).not.toHaveProperty('extracted');
		for (const name of ['empty', 'whitespace']) {
			expect(attributes.get(name)?.extracted).toEqual({ expressionText: '', expression: null });
		}
		for (const name of ['selected', 'exclusive', 'colors']) {
			expect(attributes.get(name)?.extracted).toEqual({ items: [] });
		}
		expect(errors.map(error => error.attributeName)).toEqual([
			'selected', 'exclusive', 'colors', 'empty', 'whitespace',
		]);
	});

	test.each(['selectable', 'selectable=""', 'selectable=" \t "'])(
		'prepares %s without a parsing error or a default expression tree', attribute => {
			const prepare = preparation(`
				<template id="my-choice" selectable="ready"></template>
				<my-choice ${attribute}></my-choice>
			`);
			const prepared = prepare(document);
			const choice = document.querySelector('my-choice')!;
			const instance = prepared.instances.get(choice)!;

			// Empty overrides retain presence and source while leaving the state default unavailable as a copy expression.
			expect(instance.selectablePresent).toBe(true);
			expect(instance.selectedPresent).toBe(false);
			expect(instance.attributes.get('selectable')?.extracted).toEqual({ expressionText: '', expression: null });
			expect(errors).toHaveLength(0);
			expect(prepare(document).instances.size).toBe(0);
			for (const [name, attribute] of instance.attributes) {
				parseConfigurationAttributeExpressions(choice, name, attribute, diagnostics);
			}
			expect(errors).toHaveLength(0);
		},
	);

	test.each(['**', '^'])('parses %s with right associativity above multiplication', operator => {
		expect(parse(`2 * 3 ${operator} 4 ${operator} 5 + 6`)).toMatchObject({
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
		});
		expect(errors).toHaveLength(0);
	});

	test('combines logical aliases with ordinary logical operators at their respective precedence levels', () => {
		expect(parse('a | b || c & d && e')).toMatchObject({
			type: 'BinaryExpression', operator: '||',
			left: { type: 'BinaryExpression', operator: '|', left: { name: 'a' }, right: { name: 'b' } },
			right: {
				type: 'BinaryExpression', operator: '&&', right: { name: 'e' },
				left: { type: 'BinaryExpression', operator: '&', left: { name: 'c' }, right: { name: 'd' } },
			},
		});
		expect(errors).toHaveLength(0);
	});

	test('preserves conditional, grouping, unary and comparison structure without folding literals', () => {
		expect(parse('!(gold + 2 >= 4) ? -3 : +5')).toMatchObject({
			type: 'ConditionalExpression',
			test: {
				type: 'UnaryExpression', operator: '!', argument: {
					type: 'BinaryExpression', operator: '>=',
					left: { type: 'BinaryExpression', operator: '+' }, right: { value: 4 },
				},
			},
			consequent: { type: 'UnaryExpression', operator: '-', argument: { value: 3 } },
			alternate: { type: 'UnaryExpression', operator: '+', argument: { value: 5 } },
		});
		expect(errors).toHaveLength(0);
	});

	test.each([
		'0', '1.25', 'true', 'false', '"text;:+=value"', "'escaped\\\'text'", 'unknown',
		'a == b', 'a != b', 'a === b', 'a !== b', 'a < b', 'a <= b', 'a > b', 'a >= b',
		'a - b', 'a / b', 'a % b',
	])('accepts supported literal, identifier or operator syntax: %s', expression => {
		expect(parse(expression)).not.toBeNull();
		expect(errors).toHaveLength(0);
	});

	test.each(['selected', 'selectable', 'locked', 'forceSelected', 'frozen', 'hidden'])(
		'accepts direct %s calls and rejects every unsupported arity', name => {
			expect(parse(`${name}(unknown)`)).toMatchObject({
				type: 'CallExpression', callee: { type: 'Identifier', name }, arguments: [{ name: 'unknown' }],
			});
			expect(errors).toHaveLength(0);
			for (const argumentsText of ['', 'a, b']) expect(parse(`${name}(${argumentsText})`)).toBeNull();
			expect(errors).toHaveLength(2);
		},
	);

	test.each(['round', 'floor', 'ceil'])('accepts both %s arities while retaining unevaluated arguments', name => {
		for (const argumentsText of ['unknown', 'unknown, selected(missing) + 2']) {
			expect(parse(`${name}(${argumentsText})`)).toMatchObject({ type: 'CallExpression', callee: { name } });
		}
		expect(errors).toHaveLength(0);
		for (const argumentsText of ['', '1, 2, 3']) expect(parse(`${name}(${argumentsText})`)).toBeNull();
		expect(errors).toHaveLength(2);
	});

	test('parses copy arguments without looking up targets or requiring literal arguments', () => {
		expect(parse("copy(flag ? 'missing' : unknown, attribute + suffix)")).toMatchObject({
			type: 'CallExpression', callee: { name: 'copy' },
			arguments: [{ type: 'ConditionalExpression' }, { type: 'BinaryExpression', operator: '+' }],
		});
		expect(errors).toHaveLength(0);
		for (const argumentsText of ['', 'target', 'target, attribute, extra']) {
			expect(parse(`copy(${argumentsText})`)).toBeNull();
		}
		expect(errors).toHaveLength(3);
	});

	test.each([
		'null', 'true ? 1 : null', 'a ?? b', 'a << b', 'a >> b', 'a >>> b', '~a',
		'object.member', 'object[key]', '[1, 2]', 'this', '1, 2', '1; 2', '(1, 2)',
		'unknown(1)', 'Selected(1)', 'object.selected(1)', 'selected.call(1)', 'selected(1)(2)',
		'selected(unknown(1))', 'copy("target", [1])', 'round(object.value)',
		'false && unknown(1)', 'true || object.value', 'true ? 1 : [2]', 'false ? this : 1',
		'1 + (true ? 2 : object[key])', '(', '1 +',
	])('rejects the whole expression including unsupported nested syntax: %s', expression => {
		expect(parse(expression)).toBeNull();
		expect(errors).toHaveLength(1);
		expect(errors[0]!.source).toBe(source);
		expect(errors[0]).toMatchObject({ attributeName: 'configuration', offendingPart: expression });
		expect(errors[0]!.reason.length).toBeGreaterThan(0);
	});

	test.each(['contributions', 'groups', 'colors'] as const)(
		'removes only invalid %s expressions in place, preserving duplicates and survivor identities', kind => {
			const separator = kind === 'contributions' ? '+=' : ':';
			const value = `same ${separator} 1; bad ${separator} [2]; same ${separator} 3;
				copy(dynamic, attribute); copy(one); last ${separator} selected(missing)`;
			const { attribute, attributes } = extract(kind, value);
			const content = list(attribute);
			const items = content.items;
			const survivors = [items[0]!, items[2]!, items[3]!, items[5]!];

			for (const [name, attribute] of attributes) {
				parseConfigurationAttributeExpressions(source, name, attribute, diagnostics);
			}

			expect(attribute.extracted).toBe(content);
			expect(content.items).toBe(items);
			expect(items).toHaveLength(4);
			items.forEach((item, index) => {
				expect(item).toBe(survivors[index]!);
				expect(item.expression).toBeDefined();
			});
			expect(items.map(item => item.expressionText)).toEqual(['1', '3', 'copy(dynamic, attribute)', 'selected(missing)']);
			expect(attribute.originalValue).toBe(value);
			expect(attribute.resolvedValue).toBe(value);
			expect(errors).toHaveLength(2);
		},
	);

	test('retains bare groups without inventing an AST and leaves local label validation to later processing', () => {
		const { attribute, attributes } = extract('groups', 'hand; broken-name: true; "with;colon:": false; hand');
		const items = list(attribute).items;

		for (const [name, attribute] of attributes) {
			parseConfigurationAttributeExpressions(source, name, attribute, diagnostics);
		}

		expect(items[0]).toEqual({ kind: 'entry', labelText: 'hand', expressionText: null });
		expect(items[3]).toEqual({ kind: 'entry', labelText: 'hand', expressionText: null });
		expect(items[1]).toMatchObject({ labelText: 'broken-name', expression: { type: 'Literal', value: true } });
		expect(items[2]).toMatchObject({ labelText: '"with;colon:"', expression: { type: 'Literal', value: false } });
		expect(errors).toHaveLength(0);
	});

	test.each(['contributions', 'groups', 'colors'] as const)(
		'reports saved %s context and reconstructs quoted items even after the source is edited and detached', kind => {
			const separator = kind === 'contributions' ? '+=' : ':';
			const label = String.raw`"bad;:\"label"`;
			const expression = 'true ? 1 : unknown("a;b")';
			const value = `${label} ${separator} ${expression}; copy(missing)`;
			const original = `original @name ${separator} @value`;
			const { attribute, attributes } = extract(kind, value, 'rules', original);
			source.setAttribute('rules', 'replaced');
			source.remove();

			for (const [name, attribute] of attributes) {
				parseConfigurationAttributeExpressions(source, name, attribute, diagnostics);
			}

			expect(list(attribute).items).toEqual([]);
			expect(errors.map(error => error.offendingPart)).toEqual([
				`${label} ${separator} ${expression}`, 'copy(missing)',
			]);
			for (const error of errors) {
				expect(error.source).toBe(source);
				expect(error.attributeName).toBe('rules');
				expect(error.attributeValue).toBe(original);
			}
			expect(attribute.originalValue).toBe(original);
			expect(attribute.resolvedValue).toBe(value);
			expect(source.isConnected).toBe(false);
		},
	);

	test('reports a rejected scalar against its saved original attribute after live edits', () => {
		const { attribute, attributes } = extract('expression', 'trip__gold + [1]', 'selectable', '@gold + [1]');
		source.setAttribute('selectable', 'true');
		source.remove();

		for (const [name, attribute] of attributes) {
			parseConfigurationAttributeExpressions(source, name, attribute, diagnostics);
		}

		expect(scalar(attribute)).toEqual({ expressionText: 'trip__gold + [1]', expression: null });
		expect(errors[0]!.source).toBe(source);
		expect(errors[0]).toMatchObject({
			attributeName: 'selectable', attributeValue: '@gold + [1]', offendingPart: 'trip__gold + [1]',
		});
	});

	test('preparation parses inherited defaults and substitutions before descendant diagnostics', () => {
		let descendantVisited = false;
		diagnostics.warn = () => {
			descendantVisited = true;
			expect(errors).toHaveLength(1);
			expect(errors[0]).toMatchObject({ attributeName: 'lock', offendingPart: 'trip_a__ready + [1]' });
		};
		const prepare = preparation(`
			<template id="my-choice" selectable="@ready" lock="@ready + [1]" selected="@gold += 2">
				<section scope="ignored"></section>
			</template>
			<section id="trip-a" scope><my-choice></my-choice>
				<wic-counter expression="@gold + 1"></wic-counter>
				<wic-clipboard expression-test="@ready" exclusive-gear="hand; tool: @ready"></wic-clipboard>
			</section>
		`);
		const prepared = prepare(document);
		const choice = document.querySelector('my-choice')!;
		const instance = prepared.instances.get(choice)!;
		const counter = document.querySelector('wic-counter')!;
		const clipboard = document.querySelector('wic-clipboard')!;

		expect(descendantVisited).toBe(true);
		expect(instance.selectablePresent).toBe(true);
		expect(instance.selectedPresent).toBe(true);
		expect(instance.attributes.get('selectable')).toMatchObject({
			originalValue: '@ready', resolvedValue: 'trip_a__ready',
			extracted: { expressionText: 'trip_a__ready', expression: { type: 'Identifier', name: 'trip_a__ready' } },
		});
		expect(instance.attributes.get('lock')?.extracted).toEqual({
			expressionText: 'trip_a__ready + [1]', expression: null,
		});
		expect(list(instance.attributes.get('selected')!).items[0]).toMatchObject({
			labelText: 'trip_a__gold', expression: { type: 'Literal', value: 2 },
		});
		expect(prepared.providedElements.get(counter)?.get('expression')?.extracted).toMatchObject({
			expressionText: 'trip_a__gold + 1', expression: { type: 'BinaryExpression', operator: '+' },
		});
		expect(prepared.providedElements.get(clipboard)?.get('expression-test')?.extracted).toMatchObject({
			expression: { type: 'Identifier', name: 'trip_a__ready' },
		});
		expect(list(prepared.providedElements.get(clipboard)!.get('exclusive-gear')!).items).toMatchObject([
			{ expressionText: null }, { expression: { type: 'Identifier', name: 'trip_a__ready' } },
		]);
	});

	test('finishes an earlier attribute before substituting the next while preserving original diagnostic values', () => {
		const prepare = preparation(`
			<template id="my-choice"></template>
			<section id="trip-a" scope>
				<my-choice lock="@@missing" selectable="@ready + [1]" id="@choice"></my-choice>
			</section>
		`);
		const choice = document.querySelector('my-choice')!;
		const observed: { attributeName: string | undefined; id: string; lock: string | null }[] = [];
		diagnostics.error = diagnostic => {
			errors.push(diagnostic);
			observed.push({ attributeName: diagnostic.attributeName, id: diagnostic.source.id, lock: choice.getAttribute('lock') });
		};

		const instance = prepare(document).instances.get(choice)!;

		// The first parser error occurs while the later attribute still contains its authored dynamic reference.
		expect(observed).toEqual([
			{ attributeName: 'selectable', id: 'trip_a__choice', lock: '@@missing' },
			{ attributeName: 'lock', id: 'trip_a__choice', lock: '@@missing' },
		]);
		expect(errors).toMatchObject([
			{ source: choice, attributeName: 'selectable', attributeValue: '@ready + [1]', offendingPart: 'trip_a__ready + [1]' },
			{ source: choice, attributeName: 'lock', attributeValue: '@@missing', offendingPart: '@@' },
		]);
		expect(instance.attributes.get('selectable')).toMatchObject({
			originalValue: '@ready + [1]', resolvedValue: 'trip_a__ready + [1]',
			extracted: { expressionText: 'trip_a__ready + [1]', expression: null },
		});
		expect(instance.attributes.get('lock')).toMatchObject({
			originalValue: '@@missing', resolvedValue: '__missing',
			extracted: { expressionText: '__missing', expression: { type: 'Identifier', name: '__missing' } },
		});
	});

	test('preserves presence flags for rejected and empty overrides without synthesizing missing configuration', () => {
		const prepare = preparation(`
			<template id="my-choice" selectable="true" selected="gold += 1"></template>
			<template id="my-plain"></template>
			<my-choice selectable="" selected="gold += [1]"></my-choice><my-plain></my-plain>
			<wic-counter></wic-counter><wic-counter expression=""></wic-counter>
		`);
		const prepared = prepare(document);
		const instance = prepared.instances.get(document.querySelector('my-choice')!)!;
		const plain = prepared.instances.get(document.querySelector('my-plain')!)!;
		const counters = document.querySelectorAll('wic-counter');

		expect(instance.selectablePresent).toBe(true);
		expect(instance.selectedPresent).toBe(true);
		expect(instance.attributes.get('selectable')?.extracted).toEqual({ expressionText: '', expression: null });
		expect(instance.attributes.get('selected')?.extracted).toEqual({ items: [] });
		expect(plain.selectablePresent).toBe(false);
		expect(plain.selectedPresent).toBe(false);
		expect(plain.attributes.has('selectable')).toBe(false);
		expect(plain.attributes.has('selected')).toBe(false);
		expect(prepared.providedElements.get(counters[0]!)?.has('expression')).toBe(false);
		expect(prepared.providedElements.get(counters[1]!)?.get('expression')?.extracted).toEqual({
			expressionText: '', expression: null,
		});
		expect(errors.map(error => error.attributeName)).toEqual(['selected', 'expression']);
	});

	test('retains prior AST identities across repeated preparation and parses later subtrees using saved scopes', () => {
		const prepare = preparation(`
			<template id="my-choice" selectable="@ready" lock="[1]"></template>
			<section id="trip-a" scope><my-choice></my-choice></section>
		`);
		const first = prepare(document);
		const parent = document.querySelector('section')!;
		const choice = document.querySelector('my-choice')!;
		const attributes = first.instances.get(choice)!.attributes;
		const content = scalar(attributes.get('selectable')!);
		const tree = content.expression;
		choice.setAttribute('selectable', 'edited + [1]');
		parent.id = 'edited-scope';

		expect(prepare(document).instances.size).toBe(0);
		for (const [name, attribute] of attributes) {
			parseConfigurationAttributeExpressions(choice, name, attribute, diagnostics);
		}
		expect(content.expression).toBe(tree);
		expect(errors).toHaveLength(1);

		const later = document.createElement('wic-counter');
		later.setAttribute('expression', '@gold + 2');
		parent.append(later);
		const next = prepare(later);
		expect(next.instances.size).toBe(0);
		expect(next.providedElements.size).toBe(1);
		expect(next.providedElements.get(later)?.get('expression')?.extracted).toMatchObject({
			expressionText: 'trip_a__gold + 2', expression: {
				type: 'BinaryExpression', operator: '+', left: { type: 'Identifier', name: 'trip_a__gold' },
			},
		});
		expect(errors).toHaveLength(1);
	});
});
