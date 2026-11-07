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
	function preparation(markup: string, keepConfigurations = false) {
		document.body.innerHTML = markup;
		return createPreparation(
			discoverTemplates(document, diagnostics), createIdAllocator(document),
			createTemplateNestingGuard(diagnostics), diagnostics, keepConfigurations,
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
		'prepares %s without a parsing error or a copyable expression', attribute => {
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
			const selectable = instance.attributes.get('selectable');
			expect(selectable?.definition).toEqual({ kind: 'expression', parts: null, text: '' });
			expect(selectable?.resolved).toBeNull();
			expect(errors).toHaveLength(0);
			expect(prepare(document).instances.size).toBe(0);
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

	test('parses expression-copy arguments without looking up targets or requiring literal arguments', () => {
		expect(parse("copy(flag ? 'missing' : unknown, attribute + suffix)")).toMatchObject({
			type: 'CallExpression', callee: { name: 'copy' },
			arguments: [{ type: 'ConditionalExpression' }, { type: 'BinaryExpression', operator: '+' }],
		});
		expect(parse('copy(1, false)')).not.toBeNull();
		expect(errors).toHaveLength(0);
		for (const argumentsText of ['', 'target', 'target, attribute, extra']) {
			expect(parse(`copy(${argumentsText})`)).toBeNull();
		}
		expect(errors).toHaveLength(3);
	});

	test.each([
		'a ?? b', 'a << b', 'a >> b', 'a >>> b', '~a',
		'object.member', 'object[key]', '[1, 2]', '1, 2', '1; 2', '(1, 2)',
		'unknown(1)', 'Selected(1)', 'constructor(1)', 'toString(1)', '__proto__(1)',
		'object.selected(1)', 'selected.call(1)', 'selected(1)(2)',
		'selected(unknown(1))', 'copy("target", [1])', 'round(object.value)',
		'false && unknown(1)', 'true || object.value', 'true ? 1 : [2]', 'false ? object.value : 1',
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
				copy('missing', 'attribute'); copy(one); last ${separator} selected(missing)`;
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
			expect(items.map(item => item.expressionText)).toEqual([
				'1', '3', "copy('missing', 'attribute')", 'selected(missing)',
			]);
			expect(attribute.originalValue).toBe(value);
			expect(attribute.resolvedValue).toBe(value);
			expect(errors).toHaveLength(2);
		},
	);

	test.each(['contributions', 'groups', 'colors'] as const)(
		'accepts string-literal standalone %s copies without target lookup', kind => {
			const value = String.raw`copy('missing', "attribute"); (( copy(('grouped'), ('selected')) ));
				copy('a;:+=\'name', "colors-\"quoted"); copy('', '')`;
			const { attribute } = extract(kind, value);

			parseConfigurationAttributeExpressions(source, 'configuration', attribute, diagnostics);

			const items = list(attribute).items;
			expect(items).toHaveLength(4);
			for (const [index, values] of [
				['missing', 'attribute'], ['grouped', 'selected'], ["a;:+='name", 'colors-"quoted'], ['', ''],
			].entries()) {
				expect(items[index]).toMatchObject({ kind: 'copy', expression: {
					type: 'CallExpression', callee: { type: 'Identifier', name: 'copy' },
					arguments: values.map(value => ({ type: 'Literal', value })),
				} });
			}
			expect(errors).toHaveLength(0);
		},
	);

	test.each(['contributions', 'groups', 'colors'] as const)(
		'rejects every non-string-literal argument position in standalone %s copies', kind => {
			for (const argument of [
				'target', '1', 'false', "'a' + 'b'", "flag ? 'a' : 'b'", "selected('choice')",
				"copy('source', 'expression-target')",
			]) {
				for (const argumentsText of [`${argument}, 'attribute'`, `'target', ${argument}`]) {
					const expressionText = `copy(${argumentsText})`;
					const { attribute } = extract(kind, expressionText);
					const errorCount = errors.length;

					parseConfigurationAttributeExpressions(source, 'configuration', attribute, diagnostics);

					expect(list(attribute).items).toEqual([]);
					expect(errors).toHaveLength(errorCount + 1);
					expect(errors.at(-1)).toMatchObject({
						source, attributeName: 'configuration', attributeValue: expressionText, offendingPart: expressionText,
						reason: 'Standalone list copy arguments must be string literals.', details: { expressionText },
					});
				}
			}
		},
	);

	test.each(['contributions', 'groups', 'colors'] as const)(
		'keeps dynamic expression copies inside local %s entries', kind => {
			const separator = kind === 'contributions' ? '+=' : ':';
			const { attribute } = extract(kind, `local ${separator} copy(flag ? 'a' : 'b', attribute + suffix)`);

			parseConfigurationAttributeExpressions(source, 'configuration', attribute, diagnostics);

			expect(list(attribute).items).toMatchObject([{ kind: 'entry', expression: {
				type: 'CallExpression', arguments: [{ type: 'ConditionalExpression' }, { type: 'BinaryExpression' }],
			} }]);
			expect(errors).toHaveLength(0);
		},
	);

	test.each(['contributions', 'groups', 'colors'] as const)(
		'reports syntax and tree errors before the standalone %s literal restriction', kind => {
			const { attribute } = extract(kind,
				'copy(1); copy(1, 2, 3); copy(target, unknown(1)); copy(target, [1]); copy(1 +, "attribute")');

			parseConfigurationAttributeExpressions(source, 'configuration', attribute, diagnostics);

			expect(list(attribute).items).toEqual([]);
			expect(errors.map(error => error.reason)).toEqual([
				'Function "copy" expects 2 arguments.', 'Function "copy" expects 2 arguments.',
				'Unsupported function "unknown".', 'Unsupported expression node "ArrayExpression".',
				expect.stringContaining('Unable to parse expression:'),
			]);
		},
	);

	test.each(['contributions', 'groups', 'colors'] as const)(
		'rejects a standalone %s copy using saved context while preserving neighbors and repeat-call identities', kind => {
			const separator = kind === 'contributions' ? '+=' : ':';
			const value = `same ${separator} 1; copy(trip__target, attribute); same ${separator} 2;
				copy('missing', 'attribute')`;
			const originalValue = value.replace('trip__target', '@target');
			const { attribute, attributes } = extract(kind, value, 'rules', originalValue);
			const content = list(attribute);
			const items = content.items;
			const survivors = [items[0], items[2], items[3]];
			source.setAttribute('rules', 'edited');
			source.remove();

			parseConfigurationAttributeExpressions(source, 'rules', attribute, diagnostics);

			expect(attributes.get('rules')).toBe(attribute);
			expect(attribute.extracted).toBe(content);
			expect(content.items).toBe(items);
			expect(items).toHaveLength(3);
			items.forEach((item, index) => expect(item).toBe(survivors[index]!));
			expect(attribute.originalValue).toBe(originalValue);
			expect(attribute.resolvedValue).toBe(value);
			expect(errors).toEqual([{
				source, attributeName: 'rules', attributeValue: originalValue,
				offendingPart: 'copy(trip__target, attribute)',
				reason: 'Standalone list copy arguments must be string literals.',
				details: { expressionText: 'copy(trip__target, attribute)', node: { type: 'Identifier', name: 'trip__target' } },
			}]);
			const trees = items.map(item => item.expression);

			parseConfigurationAttributeExpressions(source, 'rules', attribute, diagnostics);

			items.forEach((item, index) => expect(item.expression).toBe(trees[index]));
			expect(errors).toHaveLength(1);
		},
	);

	test('preserves equivalent decoded groups and bare entries across repeated parsing', () => {
		const value = String.raw`hand; "hand": true; '\u0068and'; ''; "  ": false`;
		const { attribute } = extract('groups', value);
		const items = list(attribute).items;
		const records = [...items];

		parseConfigurationAttributeExpressions(source, 'configuration', attribute, diagnostics);

		expect(items).toEqual([
			{ kind: 'entry', labelText: 'hand', label: 'hand', expressionText: null },
			{
				kind: 'entry', labelText: '"hand"', label: 'hand', expressionText: 'true',
				expression: { type: 'Literal', value: true, raw: 'true' },
			},
			{ kind: 'entry', labelText: String.raw`'\u0068and'`, label: 'hand', expressionText: null },
			{ kind: 'entry', labelText: "''", label: '', expressionText: null },
			{
				kind: 'entry', labelText: '"  "', label: '  ', expressionText: 'false',
				expression: { type: 'Literal', value: false, raw: 'false' },
			},
		]);
		const trees = items.map(item => item.expression);
		parseConfigurationAttributeExpressions(source, 'configuration', attribute, diagnostics);
		expect(list(attribute).items).toBe(items);
		items.forEach((item, index) => {
			expect(item).toBe(records[index]!);
			expect(item.expression).toBe(trees[index]);
		});
		expect(errors).toEqual([]);
	});

	test.each(['contributions', 'groups', 'colors'] as const)(
		'reports saved %s context and reconstructs quoted items even after the source is edited and detached', kind => {
			const separator = kind === 'contributions' ? '+=' : ':';
			const label = kind === 'contributions' ? 'validLabel' : String.raw`"bad;:\"label"`;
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

	test.each([
		['null', 'null'], ['this', 'this'], ['class', 'class'], ['café', 'café'], ['𐐀name', '𐐀name'],
		['a\u200Cb', 'a\u200Cb'], ['a\u200Db', 'a\u200Db'],
	])('parses WIC counter identifier %s as an Identifier', (text, name) => {
		expect(parse(text)).toEqual({ type: 'Identifier', name });
		expect(errors).toEqual([]);
	});

	test.each([
		'😀', '\u0301name', String.raw`\u002Dname`, String.raw`\u0030name`,
		String.raw`\uD801\uDC00`, String.raw`tr\u0075e`, String.raw`fals\u0065`,
		String.raw`\u0067old`, String.raw`\u{10400}name`, String.raw`a\u0030`,
	])(
		'rejects invalid expression identifier spelling %s', text => {
			expect(parse(text)).toBeNull();
			expect(errors).toHaveLength(1);
		},
	);

	test('keeps boolean literals distinct from counter identifiers', () => {
		expect(parse('true')).toMatchObject({ type: 'Literal', value: true });
		expect(parse('false')).toMatchObject({ type: 'Literal', value: false });
		expect(parse('true ? null : this')).toMatchObject({
			type: 'ConditionalExpression', consequent: { type: 'Identifier', name: 'null' },
			alternate: { type: 'Identifier', name: 'this' },
		});
		expect(errors).toEqual([]);
	});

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

	test('preparation rejects malformed template defaults and preserves reusable parameters', () => {
		let descendantVisited = false;
		diagnostics.warn = () => {
			descendantVisited = true;
			expect(errors).toHaveLength(1);
			expect(errors[0]).toMatchObject({ attributeName: 'lock', offendingPart: '@ready + [1]' });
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
		const clipboard = document.querySelector('wic-clipboard')!;
		const prepared = prepare(document);
		const choice = document.querySelector('my-choice')!;
		const instance = prepared.instances.get(choice)!;
		const counter = document.querySelector('wic-counter')!;

		expect(descendantVisited).toBe(true);
		expect(instance.selectablePresent).toBe(true);
		expect(instance.selectedPresent).toBe(true);
		expect(instance.attributes.get('selectable')).toMatchObject({
			originalValue: '@ready', resolvedValue: 'trip_a__ready',
			definition: { kind: 'expression', text: '@ready' },
			resolved: { kind: 'expression', expressionText: 'trip_a__ready' },
		});
		expect(instance.attributes.get('selectable')).not.toHaveProperty('extracted');
		expect(instance.attributes.has('lock')).toBe(false);
		expect(instance.template.configurations.get('lock')).toMatchObject({ originalValue: '@ready + [1]', definition: null });
		expect(errors[0]!.source).toBe(instance.template.element);
		expect(instance.attributes.get('selected')?.resolved).toMatchObject({
			kind: 'contributions', items: [{ labelText: 'trip_a__gold', expressionText: '2' }],
		});
		expect(prepared.providedElements.get(counter)?.get('expression')?.resolved).toEqual({
			kind: 'expression', expressionText: 'trip_a__gold + 1',
		});
		expect(prepared.providedElements.get(clipboard)?.get('expression-test')?.definition).toMatchObject({
			kind: 'expression', text: '@ready',
		});
		expect(prepared.providedElements.get(clipboard)?.get('exclusive-gear')?.definition).toMatchObject({
			kind: 'groups', items: [{ expressionText: null }, { expressionText: '@ready' }],
		});
	});

	test.each([false, true])('prepares quoted groups on both owners with retention %s', keepConfigurations => {
		const value = `'@hand'; "@hand": @ready; ''; "  "`;
		const prepare = preparation(`
			<template id="my-choice" exclusive="'@hand'; &quot;@hand&quot;: @ready; ''; &quot;  &quot;"></template>
			<section id="trip-a" scope><my-choice></my-choice>
				<wic-clipboard exclusive-gear="'@hand'; &quot;@hand&quot;: @ready; ''; &quot;  &quot;"></wic-clipboard>
			</section>
		`, keepConfigurations);
		const clipboard = document.querySelector('wic-clipboard')!;
		const prepared = prepare(document);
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
			{ kind: 'entry', labelText: '"trip_a__hand"', label: 'trip_a__hand', expressionText: 'trip_a__ready' },
			{ kind: 'entry', labelText: "''", label: '', expressionText: null },
			{ kind: 'entry', labelText: '"  "', label: '  ', expressionText: null },
		]));
		expect(reusable.resolvedValue).toBe(value);
		expect(choice.getAttribute('exclusive')).toBe(keepConfigurations ? receiver.resolvedValue : null);
		expect(clipboard.isConnected).toBe(keepConfigurations);
		if (keepConfigurations) expect(clipboard.getAttribute('exclusive-gear')).toBe(value);
		expect(prepare(document).instances.size).toBe(0);
		expect(errors).toEqual([]);
	});

	test('validates captured receiver attributes after traversal and preserves original diagnostic values', () => {
		const prepare = preparation(`
			<template id="my-choice"><a href="#@done" wic-dynamic="href"></a></template>
			<section id="trip-a" scope>
				<my-choice lock="@@missing" selectable="@ready + [1]" id="@choice"></my-choice>
			</section>
		`);
		const choice = document.querySelector('my-choice')!;
		const observed: { attributeName: string | undefined; id: string; href: string | null }[] = [];
		diagnostics.error = diagnostic => {
			errors.push(diagnostic);
			observed.push({
				attributeName: diagnostic.attributeName, id: diagnostic.source.id,
				href: choice.querySelector('a')!.getAttribute('href'),
			});
		};

		const instance = prepare(document).instances.get(choice)!;

		expect(observed).toEqual([
			{ attributeName: 'selectable', id: 'trip_a__choice', href: '#trip_a__done' },
			{ attributeName: 'lock', id: 'trip_a__choice', href: '#trip_a__done' },
		]);
		expect(errors).toMatchObject([
			{ source: choice, attributeName: 'selectable', attributeValue: '@ready + [1]', offendingPart: '@ready + [1]' },
			{ source: choice, attributeName: 'lock', attributeValue: '@@missing', offendingPart: '@@' },
		]);
		expect(instance.attributes.get('selectable')).toMatchObject({
			originalValue: '@ready + [1]', resolvedValue: '', definition: null, resolved: null,
		});
		expect(instance.attributes.get('lock')).toMatchObject({
			originalValue: '@@missing', resolvedValue: '__missing',
			definition: { kind: 'expression', text: '@@missing' },
			resolved: { kind: 'expression', expressionText: '__missing' },
		});
	});

	test.each([false, true])('preparation validates copy arguments on every owner with retention %s', keepConfigurations => {
		const prepare = preparation(`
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
		const prepared = prepare(document);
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
		expect(prepare(document).instances.size).toBe(0);
		expect(errors).toHaveLength(9);

		const parent = document.querySelector('section')!;
		parent.id = 'edited';
		const later = document.createElement('wic-counter');
		later.setAttribute('colors', "copy('@target', colors); later: true");
		parent.append(later);
		const next = prepare(later);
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
		const prepare = preparation(`
			<template id="my-choice" selectable="@ready" lock="[1]"></template>
			<section id="trip-a" scope><my-choice></my-choice></section>
		`);
		const first = prepare(document);
		const parent = document.querySelector('section')!;
		const choice = document.querySelector('my-choice')!;
		const attributes = first.instances.get(choice)!.attributes;
		const selectable = attributes.get('selectable')!;
		const { definition, resolved } = selectable;
		choice.setAttribute('selectable', 'edited + [1]');
		parent.id = 'edited-scope';

		expect(prepare(document).instances.size).toBe(0);
		expect(attributes.get('selectable')).toBe(selectable);
		expect(selectable.definition).toBe(definition);
		expect(selectable.resolved).toBe(resolved);
		expect(selectable.resolvedValue).toBe('trip_a__ready');
		expect(errors).toHaveLength(1);

		const later = document.createElement('wic-counter');
		later.setAttribute('expression', '@gold + 2');
		parent.append(later);
		const next = prepare(later);
		expect(next.instances.size).toBe(0);
		expect(next.providedElements.size).toBe(1);
		expect(next.providedElements.get(later)?.get('expression')?.resolved).toEqual({
			kind: 'expression', expressionText: 'trip_a__gold + 2',
		});
		expect(errors).toHaveLength(1);
	});
});
