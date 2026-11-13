import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import type { CapturedAttributes } from '../src/configuration-data.ts';
import { diagnostics } from '../src/diagnostics.ts';
import {
	resolveProvidedElementsReferences, validateControlSettings,
} from '../src/provided-elements-references-validation.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import { traverseElements } from '../src/template-expansion.ts';
import { getWicState, initializeWicState } from '../src/wic-state.ts';

let window: Window;
let document: Document;
let errorSpy: Mock<typeof diagnostics.error>;

beforeEach(() => {
	window = new Window();
	document = window.document as unknown as Document;
	errorSpy = spyOn(diagnostics, 'error').mockImplementation(() => {});
});

afterEach(async () => {
	errorSpy.mockRestore();
	await window.happyDOM.close();
});

function captureValues(values: Record<string, string>): CapturedAttributes {
	return new Map(Object.entries(values).map(([name, value]) => [name, {
		kind: undefined, originalValue: value, resolvedValue: value,
	}]));
}

describe('validateControlSettings', () => {
	test('requires the exact saved template ID after scope substitution', () => {
		document.body.innerHTML = '<template id="_trip_Gear"></template>';
		const templates = discoverTemplates(document, false);
		const cloner = document.createElement('wic-cloner');
		const matching = captureValues({ template: '@Gear' });
		matching.get('template')!.resolvedValue = '_trip_Gear';
		const differentCase = captureValues({ template: '@gear' });
		differentCase.get('template')!.resolvedValue = '_trip_gear';

		const settings = validateControlSettings(cloner, matching, templates);
		const rejected = validateControlSettings(cloner, differentCase, templates);

		expect(settings?.kind === 'cloner' && settings.template).toBe(templates.get('_trip_gear')!);
		expect(rejected).toMatchObject({ kind: 'cloner', template: null });
		expect(differentCase.get('template')?.rejected).toBe(true);
		expect(errorSpy).toHaveBeenCalledTimes(1);
		expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({
			source: cloner, attributeName: 'template', attributeValue: '@gear', details: { resolvedValue: '_trip_gear' },
		}));
	});

	test.each([
		{ text: null, limit: null, rejected: false },
		{ text: '', limit: 0, rejected: false },
		{ text: ' \t ', limit: 0, rejected: false },
		{ text: '-2', limit: -2, rejected: false },
		{ text: ' 0x10 ', limit: 16, rejected: false },
		{ text: '1e2', limit: 100, rejected: false },
		{ text: '1.5', limit: null, rejected: true },
		{ text: 'Infinity', limit: null, rejected: true },
		{ text: '@limit', limit: null, rejected: true },
	])('applies Number conversion to limit %j', ({ text, limit, rejected }) => {
		const cloner = document.createElement('wic-cloner');
		const attributes = captureValues(text === null ? {} : { limit: text });

		const settings = validateControlSettings(cloner, attributes, new Map());

		expect(settings).toMatchObject({ kind: 'cloner', limit });
		expect(attributes.get('limit')?.originalValue ?? null).toBe(text);
		expect(attributes.get('limit')?.rejected ?? false).toBe(rejected);
		expect(errorSpy).toHaveBeenCalledTimes(Number(rejected));
	});

	test('saves valid choices and falls back on missing or rejected choices', () => {
		const cloner = document.createElement('wic-cloner');
		const remover = document.createElement('wic-cloner-remover');
		const templates = new Map();

		expect(validateControlSettings(cloner, captureValues({ mode: 'sibling', order: 'before' }), templates))
			.toMatchObject({ kind: 'cloner', mode: 'sibling', order: 'before' });
		expect(validateControlSettings(cloner, captureValues({ mode: ' sibling ', order: 'first' }), templates))
			.toMatchObject({ kind: 'cloner', mode: 'child', order: 'after' });
		expect(validateControlSettings(remover, captureValues({}), templates))
			.toMatchObject({ kind: 'cloner-remover', order: 'last' });
		expect(validateControlSettings(remover, captureValues({ order: 'first' }), templates))
			.toMatchObject({ kind: 'cloner-remover', order: 'first' });
		expect(validateControlSettings(remover, captureValues({ order: 'before' }), templates))
			.toMatchObject({ kind: 'cloner-remover', order: 'last' });
		expect(errorSpy.mock.calls.map(([diagnostic]) => diagnostic.attributeName)).toEqual(['mode', 'order', 'order']);
	});
});

function resolveReferences() {
	initializeWicState(discoverTemplates(document), true);
	const state = getWicState();
	const { wicElementsWithTargets } = traverseElements(document, state);
	resolveProvidedElementsReferences(wicElementsWithTargets, state);
	return wicElementsWithTargets;
}

describe('resolveProvidedElementsReferences', () => {
	test('saves the first location match, paired cloner, and outermost eligible summary sources', () => {
		document.body.innerHTML = `
			<template id="parent-choice"><leaf-choice class="match"></leaf-choice></template>
			<template id="leaf-choice"></template>
			<wic-cloner-remover for="creator"></wic-cloner-remover>
			<wic-cloner id="creator" template="parent-choice" location=".slot"></wic-cloner>
			<wic-summary selector=".match"></wic-summary>
			<span id="first-slot" class="slot"></span>
			<span class="slot"></span>
			<parent-choice id="parent" class="match"></parent-choice>
			<leaf-choice id="sibling" class="match"></leaf-choice>
			<div class="match"></div>
			<wic-summary selector=".other"><leaf-choice id="inside" class="match"></leaf-choice></wic-summary>`;

		const records = resolveReferences();

		const creator = document.getElementById('creator')!;
		const cloner = records.get(creator);
		const remover = records.get(document.querySelector('wic-cloner-remover')!);
		const summary = records.get(document.querySelector('wic-summary')!);
		expect(cloner?.kind === 'cloner' && cloner.locationTarget).toBe(document.getElementById('first-slot')!);
		expect(remover?.kind === 'cloner-remover' && remover.cloner).toBe(creator);
		const sources = summary?.kind === 'summary' ? summary.sources : [];
		expect(sources.map(source => source.id)).toEqual(['parent', 'sibling']);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('removes rejected retained attributes after resolving the batch and keeps well-formed unmatched selectors', () => {
		document.body.innerHTML = `
			<template id="my-choice"></template>
			<wic-summary id="summary" selector="["></wic-summary>
			<wic-cloner id="matched" template="my-choice" location="#summary[selector]"></wic-cloner>
			<wic-cloner id="unmatched" template="my-choice" location="#missing"></wic-cloner>
			<wic-cloner-remover id="remover" for="summary"></wic-cloner-remover>`;

		const records = resolveReferences();

		const summary = document.getElementById('summary')!;
		const matched = records.get(document.getElementById('matched')!);
		const unmatched = document.getElementById('unmatched')!;
		expect(matched?.kind === 'cloner' && matched.locationTarget).toBe(summary);
		expect(summary.hasAttribute('selector')).toBe(false);
		expect(document.getElementById('remover')?.hasAttribute('for')).toBe(false);
		expect(records.get(unmatched)).toMatchObject({ kind: 'cloner', locationTarget: null });
		expect(unmatched.getAttribute('location')).toBe('#missing');
		expect(errorSpy.mock.calls.map(([diagnostic]) => [
			diagnostic.source.id, diagnostic.attributeName, diagnostic.attributeValue,
		])).toEqual([['summary', 'selector', '['], ['remover', 'for', 'summary']]);
	});
});
