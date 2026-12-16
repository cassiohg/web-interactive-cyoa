import { expect, test } from 'bun:test';
import { INSTANCE_ATTRIBUTES, PROVIDED_ATTRIBUTES } from '../src/configuration-data.ts';

test('only the clipboard ID has a fixed definition, and no clipboard attribute is a receiver', () => {
	expect(PROVIDED_ATTRIBUTES['wic-clipboard']).toEqual([['id', undefined, true]]);
});

test('all expression and list receivers support dynamic parameters', () => {
	for (const definitions of [INSTANCE_ATTRIBUTES, ...Object.values(PROVIDED_ATTRIBUTES)]) {
		for (const [, kind, dynamic] of definitions!) {
			if (kind) expect(dynamic).toBe(true);
		}
	}
});
