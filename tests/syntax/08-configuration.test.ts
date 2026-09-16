import { expect, test } from 'bun:test';
import { fixture } from './helpers';

test('all cyclic references are removed across instances independent of initialization order', () => {
	for (const reverse of [false, true]) {
		const f = fixture(`<wic-choice id="one" selected='{"gold":"bonus","wood":2}'></wic-choice>
			<wic-choice id="two" selected='{"bonus":"gold","iron":"gold"}'></wic-choice>
			<wic-choice id="three" selected='{"gold":3,"other":"missing"}'></wic-choice>`);
		f.all(reverse);
		expect(f.read('one')).toEqual({ selected: { wood: 2 } });
		expect(f.read('two')).toEqual({ selected: { iron: 'gold' } });
		expect(f.read('three')).toEqual({ selected: { gold: 3, other: 'missing' } });
	}
});

test('three-counter cycles are removed, while unused shared cycles and overridden references do not count', () => {
	const f = fixture(`<wic-day data-common='{"selected":{"gold":"bonus","bonus":"gold"}}'>
		<wic-choice id="safe" selected='{"inherit":"wic-day","gold":2}'></wic-choice>
		<wic-choice id="cycle" selected='{"a":"b","b":"c","c":"a"}'></wic-choice>
	</wic-day>`);
	f.all(true);
	expect(f.read('safe')).toEqual({ selected: { gold: 2, bonus: 'gold' } });
	expect(f.read('cycle')).toEqual({ selected: {} });
});

test('inherited cycles are pruned from each consumer without discarding unrelated contributions', () => {
	const f = fixture(`<wic-day data-common='{"selected":{"gold":"bonus","wood":1}}'>
		<wic-choice id="one" selected='{"inherit":"wic-day"}'></wic-choice>
		<wic-choice id="two" selected='{"inherit":"wic-day"}'></wic-choice>
	</wic-day><wic-choice id="other" selected='{"bonus":"gold"}'></wic-choice>`);
	f.all();
	expect(f.read('one')).toEqual({ selected: { wood: 1 } });
	expect(f.read('two')).toEqual({ selected: { wood: 1 } });
	expect(f.read('other')).toEqual({ selected: {} });
});

test('saved own and shared syntax is reused after HTML changes, including absent and invalid attributes', () => {
	const f = fixture(`<wic-day id="source" data-common='{"selected":{"gold":2},"hide":{"gold":["gt",0]}}'>
		<wic-choice id="one" selected='{"inherit":"wic-day"}' data-logic='{"hide":"inherit:wic-day"}'></wic-choice>
		<wic-choice id="two" selected='{"inherit":"wic-day"}'></wic-choice>
	</wic-day><wic-choice id="absent"></wic-choice><wic-choice id="invalid" selected="{"></wic-choice>`);
	const saved = f.read('one');
	expect(f.read('absent')).toBeUndefined();
	expect(f.read('invalid')).toBeUndefined();
	f.element('one').setAttribute('selected', '{"gold":99}');
	f.element('one').setAttribute('data-logic', '{}');
	f.element('source').setAttribute('data-common', '{"selected":{"gold":99}}');
	for (const id of ['absent', 'invalid']) f.element(id).setAttribute('selected', '{"gold":99}');
	expect(f.read('one')).toBe(saved);
	expect(saved).toEqual({ selected: { gold: 2 }, hide: { gold: ['gt', 0] } });
	expect(f.read('two')).toEqual({ selected: { gold: 2 } });
	expect(f.read('absent')).toBeUndefined();
	expect(f.read('invalid')).toBeUndefined();
});
