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
		const saved = '{@gate:EXPRESSION-@RULE} + @wood';
		const source = owner('redchoice', { hide: saved }, red);
		const receiver = owner('bluechoice', { hide: '{redchoice:HIDE} * 3' }, blue);
		clipboard('bluegate', { 'expression-bluerule': '@gold + 1' });
		resolveConfigurationCopies(sources, first ? [receiver, source] : [source, receiver]);

		expect(source.attributes.get('hide')).toMatchObject({ originalValue: saved, resolved: null, rejected: true });
		expect(receiver.attributes.get('hide')?.resolved).toMatchObject({
			kind: 'expression', expressionText: 'bluegold + 1 + bluewood * 3',
			expression: { type: 'BinaryExpression', operator: '+', right: { type: 'BinaryExpression', operator: '*' } },
		});
		expect(errors).toEqual([expect.objectContaining({
			source: source.element, attributeName: 'hide', attributeValue: saved,
			reason: 'Copy target is missing. (redgate.expression-redrule)',
			details: expect.objectContaining({ id: 'redgate', attribute: 'expression-redrule' }),
		})]);
	});

	test('decodes quoted address fields, trims exterior spacing and leaves quoted copy text alone', () => {
		const scope = extendScope(scopes, EMPTY_SCOPE, 'red');
		clipboard(String.raw`redr'\u0075les`, { [String.raw`price-(\x2c;)`]: ' 3 ' });
		const quoted = String.raw`selected("text\"{other:hide}") || copycat || '{a:"b"}'`;
		const receiver = owner('receiver', {
			hide: String.raw`2 * { '@r\'\u0075les' : "price-(\x2c;)" } * 4`,
			lock: quoted,
		}, scope);
		resolveConfigurationCopies(sources, [receiver]);
		expect(text(receiver, 'hide')).toBe('2 *  3  * 4');
		expect(text(receiver, 'lock')).toBe(quoted);
		expect(errors).toEqual([]);
	});

	test('accepts each combination of quoted and unquoted fields and matches literal names', () => {
		clipboard('Gear-rules', { value: '2', 'part:;{}': '3', 'É': '4' });
		clipboard(' chapter:2{part};" ', { value: '5' });
		clipboard('two words', { value: '6' });
		clipboard('', { value: '7' });
		const receiver = owner('receiver', {
			hide: `{ Gear-rules : VALUE } + {'Gear-rules':value} + {Gear-rules:"VALUE"}`,
			lock: `{Gear-rules:'part:;{}'} + {Gear-rules:É} + {' chapter:2{part};" ':value}`,
			selectable: `{two words:value} + {'':value}`,
		});
		resolveConfigurationCopies(sources, [receiver]);
		expect(errors.map(({ reason, offendingPart }) => ({ reason, offendingPart }))).toEqual([]);
		expect(text(receiver, 'hide')).toBe('2 + 2 + 2');
		expect(text(receiver, 'lock')).toBe('3 + 4 + 5');
		expect(text(receiver, 'selectable')).toBe('6 + 7');
	});

	test('matches IDs exactly and does not interpret a selector prefix', () => {
		clipboard('Gear', { value: '3' });
		const receiver = owner('receiver', { hide: '{gear:value}', lock: '{#Gear:value}' });
		resolveConfigurationCopies(sources, [receiver]);
		expect(receiver.attributes.get('hide')?.rejected).toBe(true);
		expect(receiver.attributes.get('lock')?.rejected).toBe(true);
		expect(errors.map(error => error.details)).toMatchObject([{ id: 'gear' }, { id: '#Gear' }]);
	});

	test('binds custom parameters in both fields and copied text without interpreting inserted address delimiters', () => {
		const scope = { ...extendScope(scopes, EMPTY_SCOPE, 'red:2{part};'), indexValues: [7] };
		const parameters = createDynamicParameters({ scope: '§', index: '¶' });
		clipboard('red:2{part};rules7', { 'value-red:2{part};7': '3 + ¶' });
		const receiver = owner('receiver', {
			hide: '{§rules¶:VALUE-§¶}',
			lock: `{'§rules¶':"value-§¶"} + ¶`,
			selectable: "'§' === 'red:2{part};'",
		}, scope);
		resolveConfigurationCopies(sources, [receiver], parameters);
		expect(errors.map(({ reason, offendingPart }) => ({ reason, offendingPart }))).toEqual([]);
		expect(text(receiver, 'hide')).toBe('3 + 7');
		expect(text(receiver, 'lock')).toBe('3 + 7 + 7');
		expect(text(receiver, 'selectable')).toBe("'red:2{part};' === 'red:2{part};'");
	});

	test('joins runs across nested copies and arguments before choosing the receiving position', () => {
		const outer = extendScope(scopes, EMPTY_SCOPE, 'team-red');
		const inner = { ...extendScope(scopes, outer, 'hand-a'), indexValues: [8, 1] };
		clipboard('hand-a', { 'part-hand-a': '@', nested: '{@:part-@}' });
		const receiver = owner('receiver', {
			hide: "@{hand-a:nested} + $ARG + selected('@')",
			exclusive: 'left-@: @; selected; team red; true',
		}, inner);
		receiver.attributes.get('hide')!.templateArguments = [{
			matcher: prepareTemplateArguments(['ARG']), values: new Map([['ARG', '$']]),
		}];
		resolveConfigurationCopies(sources, [receiver]);
		expect(text(receiver, 'hide')).toBe("team_red + 8 + selected('hand-a')");
		expect(text(receiver, 'exclusive')).toBe('left-hand-a: hand_a; selected; team red; true');
		expect(errors).toEqual([]);
	});

	test('uses preceding output as syntax and matches arguments before scope runs', () => {
		const outer = extendScope(scopes, EMPTY_SCOPE, 'team-red');
		const inner = extendScope(scopes, outer, 'hand:');
		const receiver = owner('receiver', {
			exclusive: '@@@@; @; @@',
			colors: "@ @@; '@@': selected('@@') && @@",
		}, inner);
		receiver.attributes.get('exclusive')!.templateArguments = [{
			matcher: prepareTemplateArguments(['@@@@']), values: new Map([['@@@@', 'team red']]),
		}];
		resolveConfigurationCopies(sources, [receiver]);
		expect(text(receiver, 'colors')).toBe("hand: team_red; 'team-red': selected('team-red') && team_red");
		expect(text(receiver, 'exclusive')).toBe('team red; team-red');
		expect(errors.map(error => error.offendingPart)).toEqual(['hand:']);
	});

	test('reads quotes from a scope ID without scanning its parameter characters', () => {
		const outer = extendScope(scopes, EMPTY_SCOPE, 'team-red');
		const inner = extendScope(scopes, outer, "'@$");
		const receiver = owner('receiver', { colors: "@ @@': @@" }, inner);
		resolveConfigurationCopies(sources, [receiver]);
		expect(text(receiver, 'colors')).toBe("'@$ team-red': team_red");
		expect(errors).toEqual([]);
	});

	test('keeps failed copies between adjacent runs even when the item is discarded', () => {
		const inner = extendScope(scopes, EMPTY_SCOPE, 'team-red');
		const receiver = owner('receiver', { colors: '@{missing:item}@; bright: @' }, inner);
		resolveConfigurationCopies(sources, [receiver]);
		expect(text(receiver, 'colors')).toBe('bright: team_red');
		expect(errors.map(error => error.offendingPart)).toEqual(['{missing:item}']);
	});

	test('matches arguments across copy boundaries independently for receivers sharing the same scope', () => {
		clipboard('parts', { left: 'pri', right: 'ce', cost: '{parts:left}{parts:right}' });
		const receivers = ['2', '5', '{parts:cost}'].map((price, index) => {
			const receiver = owner('choice' + index, { hide: '{parts:cost}' });
			receiver.attributes.get('hide')!.templateArguments = [{
				matcher: prepareTemplateArguments(['price']), values: new Map([['price', price]]),
			}];
			return receiver;
		});
		resolveConfigurationCopies(sources, receivers);
		expect(receivers.map(receiver => text(receiver, 'hide'))).toEqual(['2', '5', '']);
		expect(errors).toEqual([expect.objectContaining({
			offendingPart: '{parts:cost}', reason: expect.stringContaining('Unable to parse expression:'),
		})]);
	});

	test.each([
		'{target}', '{a:hide:extra}', "{'a' + suffix:hide}", "{a:'hide' + suffix}", '{a:{b:hide}}', '{a;b:hide}',
		'{a:hide;extra}', '{a:bad name}', "{a:'bad/attribute'}", "{a:'bad\0attribute'}", "{a:'bad\uFFFFattribute'}",
		"{a:''}", '{a: }', '{:hide}', '{ :hide}', '{}', '{a:hide',
	])('marks a bad address once and preserves later entries: %s', bad => {
		const value = 'gold += ' + bad + '; wood += 3';
		const receiver = owner('receiver', { contributions: value });
		resolveConfigurationCopies(sources, [receiver]);
		expect(text(receiver, 'contributions')).toBe('wood += 3');
		expect(errors).toEqual([expect.objectContaining({
			source: receiver.element, attributeName: 'contributions', attributeValue: value, offendingPart: bad,
		})]);
	});

	test('recovers an unclosed address before a subsequent item containing another copy', () => {
		clipboard('rules', { cost: '3' });
		const bad = '{rules:cost';
		const receiver = owner('receiver', { contributions: `gold += ${bad}; wood += {rules:cost}; silver += 2` });
		resolveConfigurationCopies(sources, [receiver]);
		expect(text(receiver, 'contributions')).toBe('wood += 3; silver += 2');
		expect(errors).toEqual([expect.objectContaining({ offendingPart: bad })]);
	});

	test('uses raw strings across formats and validates only complete expressions and items', () => {
		const parts = clipboard('parts', {
			range: 'gold >', operator: '+', rest: '2; wood += 1', empty: '', label: 'warm',
			broken: '{unused:unknown}',
		});
		const source = owner('source', { colors: 'ready: 1', hide: '2', selectable: '' });
		const receiver = owner('receiver', {
			lock: '{parts:range} {source:hide}',
			hide: '3 {parts:operator} {source:hide}{parts:empty}',
			selectable: '{source:selectable}',
			contributions: 'gold += 1; gold += {parts:rest}; gold += broken(3)',
			exclusive: '{source:colors}; {parts:label}',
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
			rewards: 'gold += {missing:cost}; silver += 3; {kit:unknown} += 5',
			empty: '',
		});
		const receiver = owner('buyer', {
			contributions: 'gold += 5; {kit:rewards}; more',
			hide: 'a {missing:cost} b',
			lock: 'a {kit:empty} b',
		});
		for (const attribute of receiver.attributes.values()) {
			attribute.templateArguments = [{
				matcher: prepareTemplateArguments(['more', 'a  b']),
				values: new Map([['more', 'wood += 2; water += 4'], ['a  b', 'true']]),
			}];
		}
		resolveConfigurationCopies(sources, [receiver]);
		expect(text(receiver, 'contributions')).toBe('gold += 5; silver += 3; wood += 2; water += 4');
		expect(receiver.attributes.get('hide')?.rejected).toBe(true);
		expect(text(receiver, 'lock')).toBe('true');
		expect(errors).toHaveLength(3);
		expect(errors[0]).toMatchObject({
			source: kit.element, attributeName: 'rewards', offendingPart: '{missing:cost}',
			details: { id: 'missing', attribute: 'cost', chain: ['buyer.contributions', 'kit.rewards', 'missing.cost'] },
		});
		expect(errors[1]?.reason).toContain('Copy target attribute is missing.');
	});

	test('rejects every cyclic edge while preserving independent sibling entries', () => {
		const a = owner('a', { hide: '{b:hide}', contributions: 'alpha += 1; {b:contributions}; end += 2' });
		const b = owner('b', { hide: '{a:hide}', contributions: 'beta += 3; {a:contributions}' });
		const outside = owner('outside', { contributions: '{a:contributions}; safe += 4; x += {a:hide}' });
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
			first: 'gold += 1; {rules:second}', second: '{rules:third}', third: '{rules:first}',
		});
		const receiver = owner('receiver', { contributions: '{rules:first}; wood += 3' });
		resolveConfigurationCopies(sources, [receiver]);
		expect(text(receiver, 'contributions')).toBe('gold += 1; wood += 3');
		const cycle = ['rules.first', 'rules.second', 'rules.third', 'rules.first'];
		expect(errors).toEqual([expect.objectContaining({
			source: rules.element, attributeName: 'first', offendingPart: '{rules:second}',
			details: { id: 'rules', attribute: 'second', chain: ['receiver.contributions', ...cycle], cycle },
		})]);
	});

	test('works through long chains and repeated copies without changing earlier batches', () => {
		const depth = 5000;
		clipboard('end', { limit: '3' });
		for (let i = 0; i < depth; i++) {
			const next = i + 1 === depth ? 'end' : String(i + 1);
			clipboard(String(i), { limit: `{${next}:limit}` });
		}
		const repeated = '{0:limit} + {0:limit}';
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
