import { expect, test } from 'bun:test';
import { readDataLogicAttribute } from '../../src/logic';
import { fields, fixture, nest } from './helpers';

test('query inheritance uses the same key for all fields, at depths one through three, including negation', () => {
	for (const field of fields) {
		for (const target of ['wic-day', '#Day', 'WIC-DAY']) {
			for (const negation of ['', '!'] as const) {
				for (const path of [[], ['and'], ['or', 'not'], ['and', 'or', 'not']] as const) {
					const f = fixture('<wic-day id="Day"><wic-choice id="choice"></wic-choice></wic-day>');
					const common = Object.fromEntries(fields.map((key, index) => [key, { gold: ['gt', index] }]));
					f.element('Day').setAttribute('data-common', JSON.stringify(common));
					const action = `${negation}inherit:${target}` as const;
					f.element('choice').setAttribute('data-logic', JSON.stringify({ [field]: nest([...path], action) }));
					const inherited = { gold: ['gt', fields.indexOf(field)] } as const;
					const expected = negation ? ['not', inherited] : inherited;
					expect(f.read('choice')).toEqual({ [field]: path.reduceRight<unknown>((q, op) => [op, q], expected) });
				}
			}
		}
	}
});

test('nested shared inheritance resolves from each source parent, in either initialization order', () => {
	for (const reverse of [false, true]) {
		const f = fixture(`<wic-day id="outer" data-common='{"selected":{"gold":5,"wood":3},"hide":{"wood":["gt",1]}}'>
			<wic-day id="inner" selected='{"gold":99}'
				data-common='{"selected":{"inherit":"wic-day","gold":4},"hide":["or","inherit:wic-day",{"gold":["lt",9]}]}'>
				<div><wic-choice id="choice" selected='{"inherit":"wic-day","wood":"capacity"}'
					data-logic='{"hide":"inherit:wic-day"}'></wic-choice></div>
			</wic-day></wic-day>`);
		f.all(reverse);
		expect(f.read('choice')).toEqual({
			selected: { gold: 4, wood: 'capacity' }, hide: ['or', { wood: ['gt', 1] }, { gold: ['lt', 9] }],
		});
		expect(f.read('inner')).toEqual({ selected: { gold: 99 } });
	}
});

test('explicit ID can choose a more distant source and IDs are case-sensitive', () => {
	for (const target of ['#Outer', '#outer']) {
		const f = fixture(`<wic-day id="Outer" data-common='{"selected":{"gold":5}}'>
			<wic-day data-common='{"selected":{"gold":2}}'>
				<wic-choice id="choice" selected='{"inherit":"${target}","wood":1}'></wic-choice>
			</wic-day></wic-day>`);
		expect(f.read('choice')?.selected).toEqual(target === '#Outer' ? { gold: 5, wood: 1 } : { wood: 1 });
	}
});

test('self, siblings, descendants, unrelated elements, and ordinary ancestors cannot supply inheritance', () => {
	for (const target of ['#choice', '#sibling', '#descendant', '#unrelated', '#ordinary', '#missing']) {
		const f = fixture(`<wic-day id="unrelated" data-common='{"selected":{"gold":8}}'></wic-day>
			<div id="ordinary" data-common='{"selected":{"gold":8}}'>
				<wic-choice id="sibling" data-common='{"selected":{"gold":8}}'></wic-choice>
				<wic-choice id="choice" data-common='{"selected":{"gold":8}}'
					selected='{"inherit":"${target}","wood":1}'
					data-logic='{"hide":["or","inherit:${target}",{"wood":["gt",0]}]}'>
					<wic-day id="descendant" data-common='{"selected":{"gold":8}}'></wic-day>
				</wic-choice></div>`);
		expect(f.read('choice')).toEqual({ selected: { wood: 1 }, hide: ['or', { wood: ['gt', 0] }] });
	}
});

test('nearest source missing the requested field does not fall back to own attributes or farther ancestors', () => {
	const f = fixture(`<wic-day data-common='{"selected":{"gold":8},"selectable":{"gold":["lt",9]}}'>
		<wic-day selected='{"gold":4}' data-logic='{"selectable":{"gold":["lt",9]}}'>
			<wic-choice id="choice" selected='{"inherit":"wic-day","wood":1}'
				data-logic='{"selectable":"!inherit:wic-day"}'></wic-choice>
		</wic-day></wic-day>`);
	expect(f.read('choice')).toEqual({ selected: { wood: 1 } });
});

test('invalid source expressions and contributions are skipped before inheritance; valid local values overwrite', () => {
	const f = fixture(`<wic-day id="source"
		data-common='{"selected":{"gold":5,"wood":3,"bad":true},"hide":["and",null,{"gold":["lt",9]}]}'>
		<wic-choice id="choice" selected='{"inherit":"wic-day","gold":false,"wood":2,"stone":"capacity"}'
			data-logic='{"hide":["or",["and","inherit:wic-day","selected:#missing"],{"x":["eq","x"]}]}'>
		</wic-choice></wic-day>`);
	expect(f.read('choice')).toEqual({
		selected: { gold: 5, wood: 2, stone: 'capacity' }, hide: ['or', ['and', ['and', { gold: ['lt', 9] }]]],
	});
	expect(readDataLogicAttribute(f.element('source'), 'data-common', f.instances)?.selected)
		.toEqual({ gold: 5, wood: 3 });
});

test('invalid inheritance entries keep local contributions, and emptied inherited queries disappear', () => {
	for (const target of ['', '#', null, 5, {}, []]) {
		const f = fixture('<wic-choice id="choice"></wic-choice>');
		f.element('choice').setAttribute('selected', JSON.stringify({ inherit: target, wood: 1 }));
		expect(f.read('choice')).toEqual({ selected: { wood: 1 } });
	}
	const f = fixture(`<wic-day data-common='{"hide":["and",null]}'>
		<wic-choice id="choice" data-logic='{"hide":["or",["and","!inherit:wic-day"]],"lock":"locked:#choice"}'>
		</wic-choice></wic-day>`);
	expect(f.read('choice')).toEqual({ lock: 'locked:#choice' });
});

test('empty shared contributions are valid and inheritance copies remain independent between consumers', () => {
	const f = fixture(`<wic-day id="source" data-common='{"selected":{},"hide":{"gold":["lt",2]}}'>
		<wic-choice id="one" selected='{"inherit":"wic-day"}' data-logic='{"hide":"inherit:wic-day"}'></wic-choice>
		<wic-choice id="two" selected='{"inherit":"wic-day"}' data-logic='{"hide":"inherit:wic-day"}'></wic-choice>
	</wic-day>`);
	const one = f.read('one')!;
	const two = f.read('two')!;
	expect(one).toEqual({ selected: {}, hide: { gold: ['lt', 2] } });
	one.selected!.gold = 99;
	const comparison = one.hide as { gold: [string, number] };
	comparison.gold[1] = 99;
	expect(two).toEqual({ selected: {}, hide: { gold: ['lt', 2] } });
	expect(f.read('source')).toBeUndefined();
});
