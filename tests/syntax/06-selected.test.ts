import { expect, test } from 'bun:test';
import { readDataLogicAttribute } from '../../src/logic';
import { fixture } from './helpers';

test('missing selected is distinct from bare, empty-string, and empty-object selected', () => {
	expect(fixture('<wic-choice id="choice"></wic-choice>').read('choice')).toBeUndefined();
	for (const attribute of ['selected', 'selected=""', "selected='{}'"]) {
		expect(fixture(`<wic-choice id="choice" ${attribute}></wic-choice>`).read('choice'))
			.toEqual({ selected: {} });
	}
});

test('contribution numbers and counter references work in selected and data-common.selected', () => {
	const contributions = JSON.parse('{"gold":-2.5,"wood":0,"bonus":"capacity","__proto__":3,"constructor":4}');
	const f = fixture('<wic-choice id="choice"></wic-choice>');
	f.element('choice').setAttribute('selected', JSON.stringify(contributions));
	f.element('choice').setAttribute('data-common', JSON.stringify({ selected: contributions }));
	expect(f.read('choice')).toEqual({ selected: contributions });
	expect(readDataLogicAttribute(f.element('choice'), 'data-common', f.instances))
		.toEqual({ selected: contributions });
	expect(Object.hasOwn(f.read('choice')!.selected!, '__proto__')).toBe(true);
});

test('invalid selected attributes do not discard own queries', () => {
	for (const source of [' ', '{', 'null', '[]', '1', 'true', '""']) {
		const f = fixture('<wic-choice id="choice" data-logic=\'{"hide":{"gold":["lt",2]}}\'></wic-choice>');
		f.element('choice').setAttribute('selected', source);
		expect(f.read('choice')).toEqual({ hide: { gold: ['lt', 2] } });
	}
});

test('invalid shared selected shapes do not discard valid shared queries', () => {
	for (const selected of [null, [], 1, true, '']) {
		const f = fixture('<wic-choice id="choice"></wic-choice>');
		const hide = { gold: ['lt', 2] };
		f.element('choice').setAttribute('data-common', JSON.stringify({ selected, hide }));
		expect<unknown>(readDataLogicAttribute(f.element('choice'), 'data-common', f.instances)).toEqual({ hide });
	}
});

test('bad individual contributions are skipped, including reserved references and direct cycles', () => {
	const source = '{"gold":"gold","wood":true,"stone":null,"a":[],"b":{},"c":"inherit",' +
		'"overflow":1e400,"inherit":false,"good":2,"reference":"missing"}';
	for (const shared of [false, true]) {
		const f = fixture('<wic-choice id="choice"></wic-choice>');
		f.element('choice').setAttribute(shared ? 'data-common' : 'selected', shared ? `{"selected":${source}}` : source);
		const result = shared
			? readDataLogicAttribute(f.element('choice'), 'data-common', f.instances)
			: f.read('choice');
		expect(result).toEqual({ selected: { good: 2, reference: 'missing' } });
	}
});

test('selected is rejected in data-logic; shared contributions never become the source own contributions', () => {
	const f = fixture(`<wic-choice id="choice" selected='{"gold":1}'
		data-logic='{"selected":{"gold":9},"select":{"wood":["gt",0]}}'
		data-common='{"selected":{"gold":5}}'></wic-choice>
		<wic-day id="source" data-common='{"selected":{"gold":3}}'></wic-day>`);
	expect(f.read('choice')).toEqual({ selected: { gold: 1 }, select: { wood: ['gt', 0] } });
	expect(f.read('source')).toBeUndefined();
	expect(f.element('source').hasAttribute('selected')).toBe(false);
});

test('invalid query attributes cannot prevent a valid selected attribute from being saved', () => {
	const f = fixture('<wic-choice id="choice" selected=\'{"gold":2}\' data-logic="{" data-common="["></wic-choice>');
	expect(f.read('choice')).toEqual({ selected: { gold: 2 } });
});
