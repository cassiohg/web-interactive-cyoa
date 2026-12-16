import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import type { CapturedAttributes, ConfigurationKind, WicElementConfiguration } from '../src/configuration-data.ts';
import { serializeConfiguration } from '../src/configuration-reading.ts';
import {
	createDynamicParameters, EMPTY_SCOPE, extendScope, type ScopeCache, type ScopeContext,
} from '../src/configuration-scopes.ts';
import { diagnostics, type ConfigurationDiagnostic } from '../src/diagnostics.ts';
import { resolveConfigurationCopies } from '../src/expression-copying.ts';
import { prepareTemplateArguments } from '../src/template-arguments.ts';

describe('resolveConfigurationCopies', () => {
	let window: Window;
	let document: Document;
	let errors: ConfigurationDiagnostic[];
	let errorSpy: Mock<typeof diagnostics.error>;
	let scopes: ScopeCache;
	let sources: Map<string, WicElementConfiguration>;

	beforeEach(() => {
		window = new Window();
		document = window.document as unknown as Document;
		errors = [];
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(error => { errors.push(error); });
		scopes = new WeakMap();
		sources = new Map();
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		await window.happyDOM.close();
	});

	function owner(
		id: string, values: Record<string, string>, scope: ScopeContext = EMPTY_SCOPE, tag = 'my-choice',
	): WicElementConfiguration {
		const element = document.createElement(tag);
		element.id = id;
		const attributes: CapturedAttributes = new Map();
		const receiver = tag !== 'wic-clipboard';
		const lists: Record<string, ConfigurationKind> = {
			contributions: 'contributions', colors: 'colors', exclusive: 'groups',
		};
		for (const [name, originalValue] of Object.entries(values)) {
			const kind = receiver ? lists[name] ?? 'expression' : undefined;
			attributes.set(name, { kind, originalValue, resolvedValue: originalValue });
		}
		const configuration = { element, id, attributes, scope, receiver };
		sources.set(id, configuration);
		return configuration;
	}

	function clipboard(id: string, values: Record<string, string>) {
		return owner(id, values, EMPTY_SCOPE, 'wic-clipboard');
	}

	function text(receiver: WicElementConfiguration, name: string) {
		return serializeConfiguration(receiver.attributes.get(name)!.resolved!);
	}

	test.each([false, true])('uses the original receiver scope throughout the chain, receiver first=%j', first => {
		const red = extendScope(scopes, EMPTY_SCOPE, 'red');
		const blue = extendScope(scopes, EMPTY_SCOPE, 'blue');
		const saved = "copy('@gate', 'EXPRESSION-@RULE') + @wood";
		const source = owner('_red_choice', { hide: saved }, red);
		const receiver = owner('_blue_choice', { hide: "copy('_red_choice', 'HIDE') * 3" }, blue);
		clipboard('_blue_gate', { 'expression-_blue_rule': '@gold + 1' });
		resolveConfigurationCopies(sources, first ? [receiver, source] : [source, receiver]);

		expect(source.attributes.get('hide')).toMatchObject({ originalValue: saved, resolved: null, rejected: true });
		expect(receiver.attributes.get('hide')?.resolved).toMatchObject({
			kind: 'expression', expressionText: '_blue_gold + 1 + _blue_wood * 3',
			expression: { type: 'BinaryExpression', operator: '+', right: { type: 'BinaryExpression', operator: '*' } },
		});
		expect(errors).toEqual([expect.objectContaining({
			source: source.element, attributeName: 'hide', attributeValue: saved,
			reason: 'Copy target is missing. (_red_gate.expression-_red_rule)',
			details: expect.objectContaining({ id: '_red_gate', attribute: 'expression-_red_rule' }),
		})]);
	});

	test('decodes addresses, accepts trailing commas and leaves strings, escapes and other names alone', () => {
		const scope = extendScope(scopes, EMPTY_SCOPE, 'red');
		clipboard('_red_rules', { 'price-(,;)': ' 3 ' });
		const quoted = String.raw`selected("text\"copy('other', hide)") || copycat || 'copy("a", "b")'`;
		const receiver = owner('receiver', {
			hide: String.raw`2 * copy('\u0040r\u0075les', "price-(\x2c;)", ) * 4`,
			lock: quoted,
		}, scope);
		resolveConfigurationCopies(sources, [receiver]);
		expect(text(receiver, 'hide')).toBe('2 *  3  * 4');
		expect(text(receiver, 'lock')).toBe(quoted);
		expect(errors).toEqual([]);
	});

	test('recognizes direct calls only after custom parameters bind in each incoming string', () => {
		const scope = extendScope(scopes, EMPTY_SCOPE, 'red');
		const parameters = createDynamicParameters({ scope: '§', index: '¶' });
		clipboard('rules', { indirect: "§copy('missing', 'value')", value: '3' });
		const receiver = owner('receiver', {
			hide: "copy('rules','indirect')", lock: "§copy('rules','value')", selectable: "copy('rules','value')",
		}, scope);
		resolveConfigurationCopies(sources, [receiver], parameters);
		expect(errors.map(error => error.reason)).toEqual([
			'Unsupported function "_red_copy".', 'Unsupported function "_red_copy".',
		]);
		expect(text(receiver, 'selectable')).toBe('3');
	});

	test('matches arguments across copy boundaries independently for receivers sharing the same scope', () => {
		clipboard('parts', { left: 'pri', right: 'ce', cost: "copy('parts','left')copy('parts','right')" });
		const receivers = ['2', '5', "copy('parts', 'cost')"].map((price, index) => {
			const receiver = owner('choice' + index, { hide: "copy('parts','cost')" });
			receiver.attributes.get('hide')!.templateArguments = [{
				matcher: prepareTemplateArguments('price')!, values: new Map([['price', price]]),
			}];
			return receiver;
		});
		resolveConfigurationCopies(sources, receivers);
		expect(receivers.map(receiver => text(receiver, 'hide'))).toEqual(['2', '5', '']);
		expect(errors).toEqual([expect.objectContaining({
			offendingPart: "copy('parts', 'cost')", reason: 'A copy call cannot be evaluated after substitution.',
		})]);
	});

	test.each([
		"copy(target, 'hide')", "copy(@target, 'hide')", "copy('a' + suffix, 'hide')", "copy('a', 'hide' + suffix)",
		"copy('a', hide + suffix)", "copy('a', floor(1))", "copy('a', 'hide', 'extra')", "copy('a', 'hide',,)",
		"copy('a', 'bad name')", String.raw`copy('a', 'bad\u002fattribute')`, String.raw`copy('a', 'bad\u0000attribute')`,
		String.raw`copy('a', 'bad\uFFFFattribute')`, String.raw`copy('a', 'bad\u{110000}')`, String.raw`copy('\xZ1', 'hide')`,
		"copy('a', '')", "copy('a', )", "copy('a',,)", "copy('a', 'hide'",
	])('marks a bad address once and preserves later entries: %s', bad => {
		const value = 'gold += ' + bad + '; wood += 3';
		const receiver = owner('receiver', { contributions: value });
		resolveConfigurationCopies(sources, [receiver]);
		expect(text(receiver, 'contributions')).toBe('wood += 3');
		expect(errors).toEqual([expect.objectContaining({
			source: receiver.element, attributeName: 'contributions', attributeValue: value, offendingPart: bad,
		})]);
	});

	test('uses raw strings across formats and validates only complete expressions and items', () => {
		const parts = clipboard('parts', {
			range: 'gold >', operator: '+', rest: '2; wood += 1', empty: '', label: 'warm',
			broken: "copy('unused', 'unknown')",
		});
		const source = owner('source', { colors: 'ready: 1', hide: '2', selectable: '' });
		const receiver = owner('receiver', {
			lock: "copy('parts', 'range') copy('source', 'hide')",
			hide: "3 copy('parts', 'operator') copy('source', 'hide')copy('parts','empty')",
			selectable: "copy('source','selectable')",
			contributions: "gold += 1; gold += copy('parts', 'rest'); gold += broken(3)",
			exclusive: "copy('source','colors'); copy('parts','label')",
		});
		resolveConfigurationCopies(sources, [receiver]);
		expect(text(receiver, 'lock')).toBe('gold > 2');
		expect(text(receiver, 'hide')).toBe('3 + 2');
		expect(receiver.attributes.get('selectable')?.resolved).toBeNull();
		expect(receiver.attributes.get('selectable')?.rejected).toBeUndefined();
		expect(text(receiver, 'contributions')).toBe('gold += 2; wood += 1');
		expect(text(receiver, 'exclusive')).toBe('ready: 1; warm');
		expect(parts.attributes.get('broken')?.resolved).toBeUndefined();
		expect(source.attributes.get('colors')?.resolved).toBeUndefined();
		expect(errors.map(error => error.offendingPart)).toEqual(['gold += broken(3)']);
	});

	test('preserves failed positions across arguments, list separators and nested copies', () => {
		const kit = clipboard('kit', {
			rewards: "gold += copy('missing', 'cost'); silver += 3; copy('kit','unknown') += 5",
			empty: '',
		});
		const receiver = owner('buyer', {
			contributions: "gold += 5; copy('kit', 'rewards'); more",
			hide: "a copy('missing', 'cost') b",
			lock: "a copy('kit','empty') b",
		});
		for (const attribute of receiver.attributes.values()) {
			attribute.templateArguments = [{
				matcher: prepareTemplateArguments('more;a  b')!,
				values: new Map([['more', 'wood += 2; water += 4'], ['a  b', 'true']]),
			}];
		}
		resolveConfigurationCopies(sources, [receiver]);
		expect(text(receiver, 'contributions')).toBe('gold += 5; silver += 3; wood += 2; water += 4');
		expect(receiver.attributes.get('hide')?.rejected).toBe(true);
		expect(text(receiver, 'lock')).toBe('true');
		expect(errors).toHaveLength(3);
		expect(errors[0]).toMatchObject({
			source: kit.element, attributeName: 'rewards', offendingPart: "copy('missing', 'cost')",
			details: { id: 'missing', attribute: 'cost', chain: ['buyer.contributions', 'kit.rewards', 'missing.cost'] },
		});
		expect(errors[1]?.reason).toContain('Copy target attribute is missing.');
	});

	test('rejects every cyclic edge while preserving independent sibling entries', () => {
		const a = owner('a', { hide: "copy('b','hide')", contributions: "alpha += 1; copy('b','contributions'); end += 2" });
		const b = owner('b', { hide: "copy('a','hide')", contributions: "beta += 3; copy('a','contributions')" });
		const outside = owner('outside', { contributions: "copy('a','contributions'); safe += 4; x += copy('a','hide')" });
		resolveConfigurationCopies(sources, [outside, b, a]);
		expect(a.attributes.get('hide')?.rejected).toBe(true);
		expect(b.attributes.get('hide')?.rejected).toBe(true);
		expect(text(a, 'contributions')).toBe('alpha += 1; end += 2');
		expect(text(b, 'contributions')).toBe('beta += 3');
		expect(text(outside, 'contributions')).toBe('alpha += 1; end += 2; safe += 4');
		expect(new Set(errors.map(error => error.reason))).toEqual(new Set([
			'Copy cycle: a.contributions -> b.contributions -> a.contributions',
			'Copy cycle: a.hide -> b.hide -> a.hide',
			'Copy cycle: b.contributions -> a.contributions -> b.contributions',
			'Copy cycle: b.hide -> a.hide -> b.hide',
		]));
	});

	test('reports the entire nested clipboard cycle and preserves siblings outside the cycle', () => {
		const rules = clipboard('rules', {
			first: "gold += 1; copy('rules', 'second')", second: "copy('rules', 'third')", third: "copy('rules', 'first')",
		});
		const receiver = owner('receiver', { contributions: "copy('rules', 'first'); wood += 3" });
		resolveConfigurationCopies(sources, [receiver]);
		expect(text(receiver, 'contributions')).toBe('gold += 1; wood += 3');
		const cycle = ['rules.first', 'rules.second', 'rules.third', 'rules.first'];
		expect(errors).toEqual([expect.objectContaining({
			source: rules.element, attributeName: 'first', offendingPart: "copy('rules', 'second')",
			details: { id: 'rules', attribute: 'second', chain: ['receiver.contributions', ...cycle], cycle },
		})]);
	});

	test('works through long chains and repeated calls without changing earlier batches', () => {
		const depth = 5000;
		clipboard('end', { limit: '3' });
		for (let i = 0; i < depth; i++) {
			const next = i + 1 === depth ? 'end' : String(i + 1);
			clipboard(String(i), { limit: "copy('" + next + "', 'limit')" });
		}
		const repeated = "copy('0','limit') + copy('0','limit')";
		const first = owner('first', { hide: repeated });
		resolveConfigurationCopies(sources, [first]);
		expect(text(first, 'hide')).toBe('3 + 3');
		clipboard('end', { limit: '7' });
		const second = owner('second', { hide: repeated });
		resolveConfigurationCopies(sources, [second]);
		expect(text(second, 'hide')).toBe('7 + 7');
		expect(text(first, 'hide')).toBe('3 + 3');
		expect(errors).toEqual([]);
	});
});
