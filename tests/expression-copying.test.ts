import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import {
	createCopyResolutionBatch, materializeConfiguration, serializeConfiguration,
	type ExpandedExpression, type ExpandedList,
} from '../src/expression-copying.ts';
import type {
	CapturedAttributes, ConfigurationKind, ResolvedListEntry, WicElementConfiguration,
} from '../src/configuration-data.ts';
import { readConfigurationDefinition } from '../src/configuration-reading.ts';
import { EMPTY_SCOPE, extendScope, type ScopeCache, type ScopeContext } from '../src/configuration-scopes.ts';
import { diagnostics, type ConfigurationDiagnostic } from '../src/diagnostics.ts';

function registry(...configurations: WicElementConfiguration[]) {
	return new Map(configurations.map(configuration => [configuration.id!, configuration]));
}

describe('createCopyResolutionBatch', () => {
	let window: Window;
	let document: Document;
	let errors: ConfigurationDiagnostic[];
	let errorSpy: Mock<typeof diagnostics.error>;
	let scopes: ScopeCache;

	beforeEach(() => {
		window = new Window();
		document = window.document as unknown as Document;
		errors = [];
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(error => { errors.push(error); });
		scopes = new WeakMap();
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		await window.happyDOM.close();
	});

	function owner(
		id: string,
		configurations: readonly (readonly [name: string, kind: ConfigurationKind, value: string])[],
		{ scope = EMPTY_SCOPE, receiver = true, copyable = true, tag = 'my-choice' }:
			Partial<Pick<WicElementConfiguration, 'scope' | 'receiver' | 'copyable'>> & { tag?: string } = {},
	): WicElementConfiguration {
		const element = document.createElement(tag);
		element.id = id;
		const attributes: CapturedAttributes = new Map(configurations.map(([name, kind, value]) => [
			name, {
				kind, originalValue: value, resolvedValue: '',
				definition: readConfigurationDefinition(element, name, kind, value, !receiver),
			},
		]));
		return { element, id, attributes, scope, receiver, copyable };
	}

	test.each([false, true])('resolves a locally rejected source in the receiver scope (receiver first: %s)', receiverFirst => {
		const red = extendScope(scopes, EMPTY_SCOPE, 'red');
		const blue = extendScope(scopes, EMPTY_SCOPE, 'blue');
		const redValue = "copy('@gate', 'EXPRESSION-@RULE') + @wood";
		const source = owner('_red_choice', [['hide', 'expression', redValue]], { scope: red });
		const receiver = owner('_blue_choice', [['hide', 'expression', "copy('_red_choice', 'HIDE') * 3"]], { scope: blue });
		const gate = owner('_blue_gate', [['expression-_blue_rule', 'expression', '@gold + 1']], {
			tag: 'wic-clipboard', receiver: false,
		});
		const receivers = receiverFirst ? [receiver, source] : [source, receiver];
		const batch = createCopyResolutionBatch(registry(...receivers, gate), receivers);

		expect(batch.get(source, 'hide')).toBeNull();
		expect(source.attributes.get('hide')?.definition?.text).toBe(redValue);
		expect(materializeConfiguration(batch.get(receiver, 'hide'))).toMatchObject({
			kind: 'expression', expressionText: '((_blue_gold + 1) + _blue_wood) * 3',
			expression: {
				type: 'BinaryExpression', operator: '*',
				left: {
					type: 'BinaryExpression', operator: '+',
					left: {
						type: 'BinaryExpression', operator: '+',
						left: { type: 'Identifier', name: '_blue_gold' }, right: { type: 'Literal', value: 1 },
					},
					right: { type: 'Identifier', name: '_blue_wood' },
				},
				right: { type: 'Literal', value: 3 },
			},
		});
		expect(errors).toEqual([expect.objectContaining({
			source: source.element, attributeName: 'hide', attributeValue: redValue,
			reason: 'Copy target is missing. (_red_gate.expression-_red_rule)',
			details: { id: '_red_gate', attribute: 'expression-_red_rule', expected: 'an expression' },
		})]);
	});

	test.each([false, true])('checks copy targets before parsing an expression (target exists: %s)', targetExists => {
		const value = "copy('target', 'hide') +";
		const receiver = owner('receiver', [['hide', 'expression', value]]);
		const sources = registry(receiver);
		if (targetExists) sources.set('target', owner('target', [['hide', 'expression', '2']]));
		const batch = createCopyResolutionBatch(sources, [receiver]);

		expect(batch.get(receiver, 'hide')).toBeNull();
		expect(errors).toEqual([expect.objectContaining({
			source: receiver.element, attributeName: 'hide', attributeValue: value,
			reason: expect.stringContaining(targetExists ? 'Unable to parse expression' : 'Copy target is missing.'),
		})]);
	});

	test('rejects a scope-invalid expression and its callers while keeping unrelated list entries', () => {
		const invalid = extendScope(scopes, extendScope(scopes, EMPTY_SCOPE, "'+"), "'");
		const valid = extendScope(scopes, extendScope(scopes, EMPTY_SCOPE, 'blue'), 'inner');
		const rules = owner('rules', [['expression-leaf', 'expression', `"It's"`]], {
			tag: 'wic-clipboard', receiver: false,
		});
		const source = owner('source', [
			['hide', 'expression', "@head + copy('rules', 'expression-leaf') + @@tail"],
		], { scope: invalid });
		const bridge = owner('bridge', [['hide', 'expression', "copy('source', 'hide') + 2"]], { scope: invalid });
		const receiver = owner('receiver', [
			['hide', 'expression', "copy('bridge', 'hide')"],
			['contributions', 'contributions', "safe += 1; broken += copy('bridge', 'hide')"],
		], { scope: invalid });
		const other = owner('other', [['hide', 'expression', "copy('bridge', 'hide')"]], { scope: valid });
		const receivers = [receiver, other, source, bridge];
		const batch = createCopyResolutionBatch(registry(...receivers, rules), receivers);

		for (const failed of [source, bridge, receiver]) expect(batch.get(failed, 'hide')).toBeNull();
		expect(materializeConfiguration(batch.get(other, 'hide'))).toMatchObject({
			expressionText: `((_inner_head + ("It's") + _blue_tail) + 2)`,
		});
		expect(materializeConfiguration(batch.get(receiver, 'contributions'))).toMatchObject({
			kind: 'contributions', items: [{ label: 'safe', expressionText: '1' }],
		});
		expect(errors).toHaveLength(4);
		expect(errors).toContainEqual(expect.objectContaining({
			source: source.element, attributeName: 'hide', reason: expect.stringContaining('Unable to parse expression'),
		}));
		expect(errors).toContainEqual(expect.objectContaining({
			source: receiver.element, attributeName: 'contributions',
			reason: expect.stringContaining('Copy target expression is invalid for this receiver: bridge.hide -> source.hide:'),
		}));
	});

	test('materializes the last valid local or imported value for each label in the receiver scope', () => {
		const red = extendScope(scopes, EMPTY_SCOPE, 'red');
		const blue = extendScope(scopes, EMPTY_SCOPE, 'blue');
		const base = owner('base', [
			['contributions', 'contributions', '@gold += 1; _red_gold += 2'],
			['exclusive', 'groups', '@kit; bonus: @gate'],
			['colors', 'colors', '@warm: false; _red_warm: true'],
		], { scope: red });
		const middle = owner('middle', [
			['contributions', 'contributions', "copy('base', 'contributions')"],
			['colors', 'colors', "copy('base', 'colors')"],
		], { scope: red });
		const receiver = owner('receiver', [
			['contributions', 'contributions', "_red_gold += 0; copy('middle', 'contributions'); @gold += 3; @gold += 9 +"],
			['exclusive', 'groups', "copy('base', 'exclusive')"],
			['colors', 'colors', "_red_warm: false; copy('middle', 'colors')"],
		], { scope: blue });
		const batch = createCopyResolutionBatch(registry(base, middle, receiver), [middle, receiver]);

		function items(source: WicElementConfiguration, name: string) {
			const result = materializeConfiguration(batch.get(source, name));
			if (!result || result.kind === 'expression') throw new Error(`Expected a resolved list for ${source.id}.${name}.`);
			return Object.fromEntries(result.items.map(item => [item.label, item]));
		}

		expect(items(middle, 'contributions')).toEqual({ _red_gold: expect.objectContaining({ expressionText: '2' }) });
		expect(Object.keys(items(middle, 'colors'))).toEqual(['_red_warm']);
		expect(items(receiver, 'contributions')).toEqual({
			_blue_gold: expect.objectContaining({ expressionText: '3', expression: { type: 'Literal', value: 3, raw: '3' } }),
			_red_gold: expect.objectContaining({ expressionText: '2' }),
		});
		expect(items(receiver, 'exclusive')).toEqual({
			_blue_kit: expect.objectContaining({ expressionText: null, expression: null }),
			bonus: expect.objectContaining({
				expressionText: '_blue_gate', expression: { type: 'Identifier', name: '_blue_gate' },
			}),
		});
		expect(items(receiver, 'colors')).toEqual({
			_blue_warm: expect.objectContaining({ expressionText: 'false' }),
			_red_warm: expect.objectContaining({ expressionText: 'true' }),
		});
		expect(errors).toEqual([expect.objectContaining({
			source: receiver.element, attributeName: 'contributions', offendingPart: '@gold += 9 +',
		})]);
	});

	test('invalidates every cyclic call and leaves independent list entries available to outside callers', () => {
		const a = owner('a', [
			['hide', 'expression', "copy('b', 'hide')"],
			['contributions', 'contributions', "alpha += 1; copy('b', 'contributions'); end += 2"],
		]);
		const b = owner('b', [
			['hide', 'expression', "copy('a', 'hide')"],
			['contributions', 'contributions', "beta += 3; copy('a', 'contributions')"],
		]);
		const outside = owner('outside', [
			['hide', 'expression', "copy('a', 'hide')"],
			['contributions', 'contributions', "copy('a', 'contributions'); safe += 4; safe += copy('a', 'hide'); next += 5"],
		]);
		const batch = createCopyResolutionBatch(registry(a, b, outside), [outside, a, b]);

		for (const source of [a, b, outside]) expect(batch.get(source, 'hide')).toBeNull();
		for (const [source, winners] of [
			[a, { alpha: '1', end: '2' }], [b, { beta: '3' }], [outside, { alpha: '1', end: '2', next: '5', safe: '4' }],
		] as const) {
			const result = materializeConfiguration(batch.get(source, 'contributions'));
			expect(result?.kind === 'contributions' &&
				Object.fromEntries(result.items.map(({ label, expressionText }) => [label, expressionText]))).toEqual(winners);
		}
		expect(errors.filter(error => error.reason.startsWith('Copy cycle:')).map(error => error.reason).sort()).toEqual([
			'Copy cycle: a.contributions -> b.contributions -> a.contributions',
			'Copy cycle: a.hide -> b.hide -> a.hide',
			'Copy cycle: b.contributions -> a.contributions -> b.contributions',
			'Copy cycle: b.hide -> a.hide -> b.hide',
		]);
	});

	test('reports incompatible and unavailable copy targets while retaining valid list items', () => {
		const rules = owner('rules', [['contributions-base', 'contributions', 'gold += 8'], ['colors-base', 'colors', 'rich: true']], {
			tag: 'wic-clipboard', receiver: false,
		});
		const presence = owner('presence', [['selectable', 'expression', '']]);
		const counter = owner('counter', [
			['expression', 'expression', '2'], ['colors', 'colors', 'rich: true'],
		], { tag: 'wic-show', copyable: false });
		const cases = [
			["copy('rules', 'colors-base')", 'The copy target has an incompatible format. Expected a list of counter contributions.',
				{ id: 'rules', attribute: 'colors-base', expected: 'a list of counter contributions' }],
			["missing += copy('rules', 'expression-missing')", 'Copy target attribute is missing.',
				{ id: 'rules', attribute: 'expression-missing', expected: 'an expression' }],
			["invalid += copy('rules', 'id')", 'Copy target definition is invalid or is not a configuration.',
				{ id: 'rules', attribute: 'id', expected: 'an expression' }],
			["present += copy('presence', 'selectable')", 'The copy target supplies no expression.',
				{ id: 'presence', attribute: 'selectable', expected: 'an expression' }],
		] as const;
		rules.attributes.set('id', { kind: undefined, originalValue: 'rules', resolvedValue: 'rules' });
		const value = [
			"gold += 1; copy('rules', 'contributions-base')", "silver += copy('counter', 'expression')",
			...cases.map(([item]) => item),
		].join('; ');
		const colors = "copy('counter', 'colors'); warm: true";
		const exclusive = "copy('rules', 'colors-base'); gear";
		const receiver = owner('receiver', [
			['contributions', 'contributions', value], ['colors', 'colors', colors], ['exclusive', 'groups', exclusive],
		]);
		const batch = createCopyResolutionBatch(registry(rules, presence, counter, receiver), [receiver]);

		expect(materializeConfiguration(batch.get(receiver, 'contributions'))).toMatchObject({
			kind: 'contributions', items: [{ label: 'gold', expressionText: '8' }, { label: 'silver', expressionText: '(2)' }],
		});
		expect(materializeConfiguration(batch.get(receiver, 'colors'))).toMatchObject({
			kind: 'colors', items: [{ label: 'warm', expressionText: 'true' }],
		});
		expect(materializeConfiguration(batch.get(receiver, 'exclusive'))).toMatchObject({
			kind: 'groups', items: [{ label: 'gear', expressionText: null }],
		});
		expect(errors).toHaveLength(cases.length + 2);
		expect(errors).toContainEqual(expect.objectContaining({
			source: receiver.element, attributeName: 'colors', attributeValue: colors,
			reason: expect.stringContaining('Copy target is not an eligible source.'),
			details: { id: 'counter', attribute: 'colors', expected: 'a colors list' },
		}));
		expect(errors).toContainEqual(expect.objectContaining({
			source: receiver.element, attributeName: 'exclusive', attributeValue: exclusive,
			reason: expect.stringContaining('Expected a list of mutual exclusion groups.'),
			details: { id: 'rules', attribute: 'colors-base', expected: 'a list of mutual exclusion groups' },
		}));
		for (const [item, reason, details] of cases) {
			expect(errors).toContainEqual(expect.objectContaining({
				source: receiver.element, attributeName: 'contributions', attributeValue: value,
				offendingPart: item.slice(item.indexOf('copy(')), reason: expect.stringContaining(reason), details,
			}));
		}
	});

	test('reports a deferred template attribute after binding its address and still links other attributes', () => {
		const template = owner('_shop_rule', [['hide', 'expression', 'soldOut']], { tag: 'template', receiver: false });
		template.attributes.set('selectable', {
			kind: 'expression', originalValue: 'price', resolvedValue: 'price', deferred: true,
		});
		const call = "copy('@rule', 'SELECTABLE')";
		const receiver = owner('buyer', [
			['hide', 'expression', "copy('@rule', 'HIDE')"], ['selectable', 'expression', call],
		], { scope: extendScope(scopes, EMPTY_SCOPE, 'shop') });
		const batch = createCopyResolutionBatch(registry(template, receiver), [receiver]);

		expect(batch.get(receiver, 'selectable')).toBeNull();
		expect(serializeConfiguration(materializeConfiguration(batch.get(receiver, 'hide')))).toBe('(soldOut)');
		expect(errors).toEqual([expect.objectContaining({
			source: receiver.element, attributeName: 'selectable', attributeValue: call, offendingPart: call,
			reason: expect.stringContaining('argument substitution during instance expansion'),
			details: { id: '_shop_rule', attribute: 'selectable', expected: 'an expression' },
		})]);
	});

	test('links against the current registry in each batch without changing an earlier result', () => {
		const bridge = owner('bridge', [['hide', 'expression', "copy('gate', 'hide') + 1"]]);
		const first = owner('first', [['hide', 'expression', "copy('bridge', 'hide') * 2"]]);
		const sources = registry(bridge, first);
		const earlier = createCopyResolutionBatch(sources, [first]);

		const gate = owner('gate', [['hide', 'expression', '2']]);
		const second = owner('second', [['hide', 'expression', "copy('bridge', 'hide') * 2"]]);
		sources.set('gate', gate);
		sources.set('second', second);
		const later = createCopyResolutionBatch(sources, [second]);

		expect(earlier.get(first, 'hide')).toBeNull();
		expect(materializeConfiguration(later.get(second, 'hide'))).toMatchObject({ expressionText: '((2) + 1) * 2' });
	});

	test('reuses a checked tree for unchanged inherited text in separate batches', () => {
		const template = owner('my-choice', [['hide', 'expression', 'gold > 2']], { tag: 'template', receiver: false });
		const defaultHide = template.attributes.get('hide')!;
		const definition = defaultHide.definition;
		if (definition?.kind !== 'expression' || !definition.parts?.checked) {
			throw new Error('Expected a checked template definition.');
		}
		const first = owner('first', []);
		const second = owner('second', []);
		first.attributes.set('hide', { ...defaultHide });
		second.attributes.set('hide', { ...defaultHide });
		const sources = registry(template, first, second);

		for (const receiver of [first, second]) {
			const batch = createCopyResolutionBatch(sources, [receiver]);
			const resolved = materializeConfiguration(batch.get(receiver, 'hide'));
			expect(resolved?.kind === 'expression' && resolved.expression).toBe(definition.parts.checked);
		}
	});

	test('shares a completed expression across both branches of a diamond in each receiver scope', () => {
		const blue = extendScope(scopes, EMPTY_SCOPE, 'blue');
		const green = extendScope(scopes, EMPTY_SCOPE, 'green');
		const first = owner('blue-root', [['hide', 'expression', "copy('b', 'hide') + copy('c', 'hide')"]], { scope: blue });
		const second = owner('green-root', [['hide', 'expression', "copy('b', 'hide') + copy('c', 'hide')"]], { scope: green });
		const b = owner('b', [['hide', 'expression', "copy('d', 'hide') + 1"]]);
		const c = owner('c', [['hide', 'expression', "copy('d', 'hide') * 2"]]);
		const d = owner('d', [['hide', 'expression', "copy('leaf', 'hide') + @gain"]]);
		const leaf = owner('leaf', [['hide', 'expression', '2']]);
		const sources = registry(first, second, b, c, d, leaf);
		const lookups = spyOn(sources, 'get');
		const batch = createCopyResolutionBatch(sources, [first, second]);

		function expanded(source: WicElementConfiguration, scope: ScopeContext) {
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
	});
});

describe('materializeConfiguration', () => {
	const one = { type: 'Literal', value: 1, raw: '1' } as const;

	test('visits a reused list once and keeps the latest valid entry', () => {
		let visits = 0;
		const base: ExpandedList = {
			kind: 'contributions',
			get parts(): ExpandedList['parts'] {
				visits++;
				return [{
					kind: 'entry', label: 'score', labelText: 'score', expression: { kind: 'expression', parts: ['1'], expression: one },
				}];
			},
		};
		let shared = base;
		for (let depth = 0; depth < 19; depth++) {
			shared = { kind: 'contributions', parts: [shared, shared] };
		}

		expect(materializeConfiguration({
			kind: 'contributions',
			parts: [
				shared,
				{ kind: 'entry', label: 'score', labelText: 'score', expression: {
					kind: 'expression', parts: ['2'], expression: { type: 'Literal', value: 2, raw: '2' },
				} },
				shared,
			],
		})).toEqual({
			kind: 'contributions',
			items: [{ kind: 'entry', label: 'score', labelText: 'score', expressionText: '1', expression: one }],
		});
		expect(visits).toBe(1);
	});

	test('caches text only for the requested expression in a deep copy chain', () => {
		let root: ExpandedExpression = { kind: 'expression', parts: ['1'], expression: one };
		const operands: ExpandedExpression[] = [];
		const depth = 1000;
		for (let index = 0; index < depth; index++) {
			operands.push(root);
			root = { kind: 'expression', parts: ['(', root, ')'], expression: one };
		}

		const expressionText = '('.repeat(depth) + '1' + ')'.repeat(depth);
		expect(materializeConfiguration(root)).toEqual({ kind: 'expression', expressionText, expression: one });
		expect(root.text).toBe(expressionText);
		expect(operands.every(operand => operand.text === undefined)).toBe(true);
	});

	test('returns null for a configuration without a completed result', () => {
		expect(materializeConfiguration(null)).toBeNull();
	});
});

describe('serializeConfiguration', () => {
	const one = { type: 'Literal', value: 1, raw: '1' } as const;
	const score: ResolvedListEntry = {
		kind: 'entry', label: 'score', labelText: 'score', expressionText: '1', expression: one,
	};

	test('uses accepted expression text and emits empty strings for null and empty lists', () => {
		expect(serializeConfiguration({ kind: 'expression', expressionText: '(1)', expression: one })).toBe('(1)');
		expect(serializeConfiguration(null)).toBe('');
		expect(serializeConfiguration({ kind: 'contributions', items: [] })).toBe('');
	});

	test('uses list separators, preserving quoted labels and omitted conditions', () => {
		const group: ResolvedListEntry = {
			kind: 'entry', label: 'kit', labelText: String.raw`"\u006bit"`, expressionText: null, expression: null,
		};
		const color = { ...score, label: 'warm-tone', labelText: "'warm-tone'" };
		expect(serializeConfiguration({ kind: 'contributions', items: [score, { ...score, label: 'gold', labelText: 'gold' }] }))
			.toBe('score += 1; gold += 1');
		expect(serializeConfiguration({ kind: 'groups', items: [group, score] })).toBe(String.raw`"\u006bit"; score: 1`);
		expect(serializeConfiguration({ kind: 'colors', items: [color] })).toBe("'warm-tone': 1");
	});
});
