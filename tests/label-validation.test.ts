import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import type { CapturedAttribute, ExtractedListEntry } from '../src/configuration-data.ts';
import { diagnostics, type ConfigurationDiagnostic } from '../src/diagnostics.ts';
import { parseListLabel } from '../src/label-validation.ts';
import { initializeElements } from '../src/elements-initialization.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import { initializeWicState } from '../src/wic-state.ts';

describe('local list label validation', () => {
	let window: Window;
	let document: Document;
	let source: Element;
	let errors: ConfigurationDiagnostic[];
	let errorSpy: Mock<typeof diagnostics.error>;
	let warnSpy: Mock<typeof diagnostics.warn>;

	beforeEach(() => {
		window = new Window();
		document = window.document as unknown as Document;
		source = document.createElement('my-choice');
		document.body.append(source);
		errors = [];
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(diagnostic => { errors.push(diagnostic); });
		warnSpy = spyOn(diagnostics, 'warn').mockImplementation(() => {});
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		warnSpy.mockRestore();
		await window.happyDOM.close();
	});

	test.each(['contributions', 'groups'] as const)('accepts directly written WIC IdentifierName %s labels', kind => {
		const separator = kind === 'contributions' ? '+=' : ':';
		const spellings = [
			'café', '𐐀name', '$value', '_value', 'a\u200Cb', 'a\u200Db', 'class', 'null', 'this',
			'constructor', 'toString', '__proto__',
		];
		const value = spellings.map(label => `${label} ${separator} 1`).join('; ');
		const attribute: CapturedAttribute = { kind, originalValue: value, resolvedValue: value };
		const items: ExtractedListEntry[] = spellings.map(labelText => ({
			kind: 'entry', labelText, expressionText: '1',
		}));

		for (const item of items) {
			expect(parseListLabel(kind, item, source, 'configuration', attribute)).toBe(true);
			expect(parseListLabel(kind, item, source, 'configuration', attribute)).toBe(true);
		}

		expect(items.map(item => item.label)).toEqual(spellings);
		expect(items.map(item => item.labelText)).toEqual(spellings);
		expect(errors).toEqual([]);
	});

	test.each(['contributions', 'groups'] as const)('rejects invalid %s identifiers', kind => {
		const separator = kind === 'contributions' ? '+=' : ':';
		const labels = ['bad-name', '0name', 'with space', 'true', 'false', '😀', '\u0301name',
			String.raw`\u0030name`, String.raw`\u002Dname`, String.raw`\u{110000}`, String.raw`\x61`,
			String.raw`\u00GG`, String.raw`tr\u0075e`, String.raw`fals\u0065`, String.raw`\U0061`,
			String.raw`\uD801\uDC00`, String.raw`\u{D800}`, String.raw`\u200Cname`,
			String.raw`\u0067old`, String.raw`\u{10400}name`, String.raw`a\u0030`];
		if (kind === 'contributions') labels.push('"quoted"');
		const value = labels.map(label => `${label} ${separator} unknown(1)`).join('; ');
		const attribute: CapturedAttribute = { kind, originalValue: value, resolvedValue: value };
		const items: ExtractedListEntry[] = labels.map(labelText => ({
			kind: 'entry', labelText, expressionText: 'unknown(1)',
		}));

		for (const item of items) {
			expect(parseListLabel(kind, item, source, 'configuration', attribute)).toBe(false);
			expect(item).not.toHaveProperty('label');
		}

		expect(errors).toHaveLength(labels.length);
		expect(errors.map(error => error.offendingPart)).toEqual(
			labels.map(label => `${label} ${separator} unknown(1)`),
		);
		expect(errors.every(error => error.reason === 'Invalid WIC identifier label.')).toBe(true);
		expect(errors.every(error => !Object.hasOwn(error, 'details'))).toBe(true);
	});

	test.each(['selected', 'selectable', 'locked', 'forceSelected', 'frozen', 'hidden', 'copy', 'round', 'ceil', 'floor'])(
		'reserves counter function label %s while allowing it as a group', name => {
			const counterValue = `${name} += unknown(1)`;
			const counter: CapturedAttribute = {
				kind: 'contributions', originalValue: counterValue, resolvedValue: counterValue,
			};
			const counterItem: ExtractedListEntry = { kind: 'entry', labelText: name, expressionText: 'unknown(1)' };
			const groupValue = `${name}; ${name}: true`;
			const group: CapturedAttribute = { kind: 'groups', originalValue: groupValue, resolvedValue: groupValue };
			const groupItems: ExtractedListEntry[] = [
				{ kind: 'entry', labelText: name, expressionText: null },
				{ kind: 'entry', labelText: name, expressionText: 'true' },
			];

			expect(parseListLabel('contributions', counterItem, source, 'selected', counter)).toBe(false);
			expect(counterItem).not.toHaveProperty('label');
			for (const item of groupItems) {
				expect(parseListLabel('groups', item, source, 'exclusive', group)).toBe(true);
				expect(item.label).toBe(name);
				expect(item.labelText).toBe(name);
			}
			expect(errors).toEqual([{
				source, attributeName: 'selected', attributeValue: `${name} += unknown(1)`,
				offendingPart: `${name} += unknown(1)`, reason: `Counter label "${name}" is reserved for a WIC function.`,
			}]);
		},
	);

	test.each(['groups', 'colors'] as const)(
		'decodes quoted %s labels without normalizing their accepted values', kind => {
			const spellings = [
				[String.raw`"tone:;\"bright"`, 'tone:;"bright'], [String.raw`'it\'s;blue'`, "it's;blue"],
				[String.raw`"path\\"`, 'path\\'], [String.raw`"\b\f\n\r\t\v\0"`, '\b\f\n\r\t\v\0'],
				[String.raw`"\x41\u0042\u{1F600}"`, 'AB😀'], [String.raw`"\141\8\9\q"`, 'a89q'],
				['"a\\\nb"', 'ab'], ['"a\\\r\nb"', 'ab'], ["''", ''], ['"  "', '  '],
				['"  spaced  "', '  spaced  '], ['"é"', 'é'], ['"é"', 'é'],
			] as const;
			for (const [labelText, label] of spellings) {
				const value = `${labelText}: true`;
				const attribute: CapturedAttribute = { kind, originalValue: value, resolvedValue: value };
				const item: ExtractedListEntry = { kind: 'entry', labelText, expressionText: 'true' };

				expect(parseListLabel(kind, item, source, 'configuration', attribute)).toBe(true);
				expect(item).toEqual({ kind: 'entry', labelText, label, expressionText: 'true' });
				expect(attribute.originalValue).toBe(value);
				expect(attribute.resolvedValue).toBe(value);
				expect(parseListLabel(kind, item, source, 'configuration', attribute)).toBe(true);
				expect(item).toEqual({ kind: 'entry', labelText, label, expressionText: 'true' });
			}
			expect(errors).toEqual([]);
		},
	);

	test.each(['Selected', 'hidden', 'copy(name)', 'has space', 'true', String.raw`unquoted\name`])(
		'accepts unquoted color %s without applying group identifier rules', labelText => {
			const value = `${labelText}: true`;
			const attribute: CapturedAttribute = { kind: 'colors', originalValue: value, resolvedValue: value };
			const item: ExtractedListEntry = { kind: 'entry', labelText, expressionText: 'true' };
			expect(parseListLabel('colors', item, source, 'colors', attribute)).toBe(true);
			expect(item.label).toBe(labelText);
			expect(errors).toEqual([]);
		},
	);

	test.each(['true', 'false', 'selected', 'selectable', 'locked', 'forceSelected', 'frozen', 'hidden',
		'copy', 'round', 'ceil', 'floor'])(
		'accepts quoted group %s without applying identifier or reserved-name restrictions', name => {
			for (const labelText of [`"${name}"`, `'${name}'`]) {
				const attribute: CapturedAttribute = { kind: 'groups', originalValue: labelText, resolvedValue: labelText };
				const item: ExtractedListEntry = { kind: 'entry', labelText, expressionText: null };
				expect(parseListLabel('groups', item, source, 'exclusive', attribute)).toBe(true);
				expect(item).toEqual({ kind: 'entry', labelText, label: name, expressionText: null });
			}
			expect(errors).toEqual([]);
		},
	);

	test.each(['selected', 'unselectable', 'locked', 'forceSelected', 'frozen'])(
		'rejects reserved color %s after quoted-string decoding', name => {
			for (const labelText of [name, `"${name}"`, `"\\u${name.charCodeAt(0).toString(16).padStart(4, '0')}${name.slice(1)}"`]) {
				const value = `${labelText}: unknown(1)`;
				const attribute: CapturedAttribute = { kind: 'colors', originalValue: value, resolvedValue: value };
				const item: ExtractedListEntry = { kind: 'entry', labelText, expressionText: 'unknown(1)' };
				expect(parseListLabel('colors', item, source, 'colors', attribute)).toBe(false);
				expect(item).not.toHaveProperty('label');
				expect(item.labelText).toBe(labelText);
				expect(errors.at(-1)).toEqual({
					source, attributeName: 'colors', attributeValue: value, offendingPart: `${labelText} : unknown(1)`,
					reason: `Color label "${name}" is reserved for an instance state.`,
				});
			}
			expect(errors).toHaveLength(3);
		},
	);

	test.each(['groups', 'colors'] as const)('rejects malformed quoted %s labels', kind => {
		for (const labelText of [
			String.raw`"\xG0"`, String.raw`'\u12'`, String.raw`"\u{110000}"`, '"a" trailing', '"a\nb"',
			'"unterminated', "'unterminated", '"trailing\\',
		]) {
			const value = `${labelText}: unknown(1)`;
			const attribute: CapturedAttribute = { kind, originalValue: value, resolvedValue: value };
			const item: ExtractedListEntry = { kind: 'entry', labelText, expressionText: 'unknown(1)' };
			expect(parseListLabel(kind, item, source, 'configuration', attribute)).toBe(false);
			expect(item).not.toHaveProperty('label');
			expect(item.labelText).toBe(labelText);
			expect(errors.at(-1)).toEqual({
				source, attributeName: 'configuration', attributeValue: value, offendingPart: `${labelText} : unknown(1)`,
				reason: `Invalid quoted ${kind === 'groups' ? 'group' : 'color'} label.`,
			});
		}
		expect(errors).toHaveLength(8);
	});

	describe('configuration parsing and preparation integration', () => {
		/** Loads the markup and initializes WIC state for the test. */
		function setupMarkup(markup: string, keepConfigurations = false) {
			document.body.innerHTML = markup;
			initializeWicState(discoverTemplates(document), keepConfigurations);
		}

		test('rejects invalid labels before parsing their expressions and keeps valid neighbors', () => {
			const selected = String.raw`@gold += 1; \u0063opy += unknown(1); @wood += 2`;
			const exclusive = 'before; bad-name; broken-name: unknown(1); "with;colon:": false; after';
			setupMarkup(`
				<template id="my-choice"></template>
				<section id="trip-a" scope>
					<my-choice selected="${selected}" exclusive='${exclusive}'></my-choice>
				</section>
			`);
			const choice = document.querySelector('my-choice')!;
			const instance = initializeElements(document).instances.get(choice)!;

			expect(instance.attributes.get('selected')?.resolved).toMatchObject({
				kind: 'contributions', items: [
					{ label: 'trip_a__gold', expression: { type: 'Literal', value: 1 } },
					{ label: 'trip_a__wood', expression: { type: 'Literal', value: 2 } },
				],
			});
			expect(instance.attributes.get('exclusive')?.resolved).toMatchObject({
				kind: 'groups', items: [
					{ label: 'before', expression: null },
					{ label: 'with;colon:', expression: { type: 'Literal', value: false } },
					{ label: 'after', expression: null },
				],
			});
			expect(errors).toEqual([
				{
					source: choice, attributeName: 'selected', attributeValue: selected,
					offendingPart: String.raw`\u0063opy += unknown(1)`, reason: 'Invalid WIC identifier label.',
				},
				{
					source: choice, attributeName: 'exclusive', attributeValue: exclusive,
					offendingPart: 'bad-name', reason: 'Invalid WIC identifier label.',
				},
				{
					source: choice, attributeName: 'exclusive', attributeValue: exclusive,
					offendingPart: 'broken-name : unknown(1)', reason: 'Invalid WIC identifier label.',
				},
			]);
		});

		test.each([false, true])('preparation validates labels on every owner with retention %s', keepConfigurations => {
			setupMarkup(`
				<template id="my-choice"
					selected="@gold += 1; bad-name += unknown(1); @gold += 2"
					exclusive="@hand; true: unknown(1); selected"
					colors="warm: true; 'sel\\u0065cted': unknown(1); cool: false">
					<a data-label-descendant href="#@done" wic-dynamic="href"></a>
				</template>
				<section id="trip-a" scope>
					<my-choice id="@choice"></my-choice>
					<wic-clipboard selected-points="before += 1; copy += unknown(1); after += 2"
						exclusive-groups="before; bad-name; after"
						colors-classes="before: true; frozen: unknown(1); after: false"></wic-clipboard>
					<wic-counter colors="before: true; locked: unknown(1); after: false"></wic-counter>
				</section>
			`, keepConfigurations);
			const choice = document.querySelector('my-choice')!;
			const clipboard = document.querySelector('wic-clipboard')!;
			const counter = document.querySelector('wic-counter')!;
			const prepared = initializeElements(document);
			const instance = prepared.instances.get(choice)!;
			const clipboardAttributes = prepared.providedElements.get(clipboard)!;
			const counterAttributes = prepared.providedElements.get(counter)!;
			expect(instance.attributes.get('selected')?.resolved).toMatchObject({
				kind: 'contributions', items: [
					{ kind: 'entry', labelText: 'trip_a__gold', label: 'trip_a__gold', expressionText: '2' },
				],
			});
			expect(instance.attributes.get('selected')?.definition).toMatchObject({ kind: 'contributions', items: [
				{ labelText: '@gold', expressionText: '1' }, { labelText: '@gold', expressionText: '2' },
			] });
			const groups = instance.attributes.get('exclusive')?.resolved;
			if (groups?.kind !== 'groups') throw new Error('Expected resolved groups.');
			expect(new Set(groups.items)).toEqual(new Set([
				{ kind: 'entry', labelText: 'trip_a__hand', label: 'trip_a__hand', expressionText: null, expression: null },
				{ kind: 'entry', labelText: 'selected', label: 'selected', expressionText: null, expression: null },
			]));
			const colors = instance.attributes.get('colors')?.resolved;
			if (colors?.kind !== 'colors') throw new Error('Expected resolved colors.');
			expect(new Set(colors.items.map(item => item.label))).toEqual(new Set(['warm', 'cool']));
			for (const attribute of [
				clipboardAttributes.get('selected-points'), clipboardAttributes.get('exclusive-groups'),
				clipboardAttributes.get('colors-classes'),
			]) {
				expect(attribute?.definition).toMatchObject({
					items: [{ kind: 'entry', labelText: 'before' }, { kind: 'entry', labelText: 'after' }],
				});
			}
			expect(counterAttributes.get('colors')?.resolved).toMatchObject({
				items: [{ label: 'before' }, { label: 'after' }],
			});
			expect(instance.selectedPresent).toBe(true);
			expect(instance.selectablePresent).toBe(false);
			expect(errors.map(error => error.attributeName)).toEqual([
				'selected', 'exclusive', 'colors', 'selected-points', 'exclusive-groups', 'colors-classes', 'colors',
			]);
			expect(errors[0]).toEqual({
				source: instance.template.element, attributeName: 'selected',
				attributeValue: '@gold += 1; bad-name += unknown(1); @gold += 2',
				offendingPart: 'bad-name += unknown(1)', reason: 'Invalid WIC identifier label.',
			});
			expect(errors.every(error => !Object.hasOwn(error, 'details'))).toBe(true);
			expect(choice.querySelector('[data-label-descendant]')?.getAttribute('href')).toBe('#trip_a__done');
			expect(choice.getAttribute('selected')).toBe(keepConfigurations ? 'trip_a__gold += 2' : null);
			expect(clipboard.isConnected).toBe(keepConfigurations);
			if (keepConfigurations) expect(clipboard.getAttribute('selected-points')).toBe('before += 1; after += 2');
			expect(initializeElements(document).instances.size).toBe(0);
			expect(errors).toHaveLength(7);

			const parent = document.querySelector('section')!;
			parent.id = 'edited';
			const later = document.createElement('wic-clipboard');
			later.setAttribute('selected-later', '@gold += 3; false += unknown(1)');
			parent.append(later);
			const next = initializeElements(later);
			expect(next.providedElements.get(later)?.get('selected-later')).toMatchObject({
				originalValue: '@gold += 3; false += unknown(1)',
				resolvedValue: '@gold += 3',
				definition: { kind: 'contributions', items: [{ kind: 'entry', labelText: '@gold', expressionText: '3' }] },
			});
			expect(errors).toHaveLength(8);
			expect(errors[7]).toEqual({
				source: later, attributeName: 'selected-later', attributeValue: '@gold += 3; false += unknown(1)',
				offendingPart: 'false += unknown(1)', reason: 'Invalid WIC identifier label.',
			});
		});
	});
});
