import { expect, test } from 'bun:test';
import { readDataLogicAttribute } from '../../src/logic';
import { atoms, fields, fixture } from './helpers';

test('both data attributes ignore absence and empty strings, and accept empty objects', () => {
	for (const attribute of ['data-logic', 'data-common'] as const) {
		const f = fixture('<wic-choice id="choice"></wic-choice>');
		expect(readDataLogicAttribute(f.element('choice'), attribute)).toBeUndefined();
		f.element('choice').setAttribute(attribute, '');
		expect(readDataLogicAttribute(f.element('choice'), attribute)).toBeUndefined();
		f.element('choice').setAttribute(attribute, '{}');
		expect(readDataLogicAttribute(f.element('choice'), attribute)).toEqual({});
	}
});

test('malformed JSON and non-object data attributes are omitted', () => {
	for (const attribute of ['data-logic', 'data-common'] as const) {
		for (const source of [' ', '{', '{"select":}', 'null', '[]', 'true', '1', '"text"']) {
			const f = fixture('<wic-choice id="choice"></wic-choice>');
			f.element('choice').setAttribute(attribute, source);
			expect(readDataLogicAttribute(f.element('choice'), attribute, f.instances)).toBeUndefined();
		}
	}
});

test('every current query key accepts both atomic types in either data attribute', () => {
	for (const attribute of ['data-logic', 'data-common'] as const) {
		for (const field of fields) {
			for (const expression of atoms) {
				const f = fixture('<wic-choice id="choice"></wic-choice>');
				f.element('choice').setAttribute(attribute, JSON.stringify({ [field]: expression }));
				expect(readDataLogicAttribute(f.element('choice'), attribute, f.instances))
					.toEqual({ [field]: expression });
			}
		}
	}
});

test('unknown fields and invalid queries leave valid fields intact', () => {
	for (const attribute of ['data-logic', 'data-common'] as const) {
		const f = fixture('<wic-choice id="choice"></wic-choice>');
		f.element('choice').setAttribute(attribute, JSON.stringify({
			selectable: null, hide: {}, lock: 'locked:#missing', select: atoms[1],
			lockable: atoms[1], hideable: atoms[1], forceSelectable: atoms[1], forceSelected: atoms[1], other: {},
		}));
		expect(readDataLogicAttribute(f.element('choice'), attribute, f.instances)).toEqual({ select: atoms[1] });
	}
});

test('state actions accept expanded targets only, including negation and colon-containing IDs', () => {
	for (const action of ['selected', 'hidden', 'locked']) {
		for (const prefix of ['', '!']) {
			const f = fixture('<wic-choice id="choice"></wic-choice><wic-day id="day:1"></wic-day><div id="ordinary"></div>');
			for (const target of ['choice', 'day:1', 'ordinary', 'missing']) {
				const expression = `${prefix}${action}:#${target}`;
				f.element('choice').setAttribute('data-logic', JSON.stringify({ select: expression }));
					expect<unknown>(readDataLogicAttribute(f.element('choice'), 'data-logic', f.instances))
						.toEqual(['choice', 'day:1'].includes(target) ? { select: expression } : {});
			}
			// A matching custom-element ID is insufficient if expansion did not register that instance.
			f.instances.delete(f.element('day:1'));
			f.element('choice').setAttribute('data-logic', JSON.stringify({ select: `${prefix}${action}:#day:1` }));
			expect(readDataLogicAttribute(f.element('choice'), 'data-logic', f.instances)).toEqual({});
		}
	}
});
