import { expect, test } from '@playwright/test';
import { openFixture } from './fixture';

test.describe('Nested instances', () => {
	test.describe('Expansion', { tag: '@nesting' }, () => {
		/**
		 * Verifies plain recursive expansion, as described in `docs/behavior/templates.md#discovery-and-expansion`.
		 * @param fixtures - Playwright fixtures; page is an isolated browser page.
		 * @returns A promise that resolves after both instances have expanded without using placeholders.
		 */
		test('expands nested instances without placeholders', async ({ page }) => {
			// Declare dependencies first; declaration-order independence is checked in its own feature project.
			await openFixture(page, `
				<template id="wic-choice"><p>Rope</p></template>
				<template id="wic-day"><section><wic-choice></wic-choice></section></template>
				<wic-day></wic-day>
			`);
			await expect(page.locator('wic-day > section > wic-choice > p')).toHaveText('Rope');
		});
	});

	test.describe('Declaration order', { tag: '@declaration-order' }, () => {
		for (const order of ['outer-first', 'inner-first'] as const) {
			/**
			 * Verifies declaration order independently from replacement processing.
			 * Covers `docs/behavior/templates.md#discovery-and-expansion`.
			 * @param fixtures - Playwright fixtures; page is an isolated browser page.
			 * @returns A promise that resolves after a preceding instance expands in the current declaration order.
			 */
			test(`expands nested instances with ${order} declarations`, async ({ page }) => {
				// The two cases differ only in declaration order; neither uses placeholders or replacements.
				const inner = '<template id="wic-choice"><p>Rope</p></template>';
				const outer = '<template id="wic-day"><section><wic-choice></wic-choice></section></template>';
				await openFixture(page, `<wic-day></wic-day>${order === 'outer-first' ? outer + inner : inner + outer}`);
				await expect(page.locator('wic-day > section > wic-choice > p')).toHaveText('Rope');
			});
		}
	});

	test.describe('Replacements', () => {
		test.describe('Supplied content', { tag: '@nested-replacements' }, () => {
			/**
			 * Verifies replacements inside a nested instance.
			 * See `docs/behavior/templates.md#nested-expansion-and-forwarding`.
			 * @param fixtures - Playwright fixtures; page is an isolated browser page.
			 * @returns A promise that resolves after the child receives its directly supplied value.
			 */
			test('resolves a nested instance replacement', async ({ page }) => {
				// The parent has no placeholders; its child's static replacement must survive until child expansion.
				await openFixture(page, `
					<template id="wic-choice"><p><place-holder name="title"></place-holder></p></template>
					<template id="wic-day">
						<wic-choice><replace-with name="title">Rope</replace-with></wic-choice>
					</template>
					<wic-day></wic-day>
				`);
				await expect(page.locator('wic-day > wic-choice > p')).toHaveText('Rope');
				await expect(page.locator('wic-day place-holder, wic-day replace-with')).toHaveCount(0);
			});
		});

		test.describe('Name isolation', { tag: '@nested-scope' }, () => {
			/**
			 * Verifies name isolation across nested scopes.
			 * See `docs/behavior/templates.md#nested-expansion-and-forwarding`.
			 * @param fixtures - Playwright fixtures; page is an isolated browser page.
			 * @returns A promise that resolves after same-named parent and child destinations retain their own values.
			 */
			test('isolates the same placeholder name in parent and child', async ({ page }) => {
				// Both scopes supply title directly; there is no forwarding or fallback in this example.
				await openFixture(page, `
					<template id="wic-choice"><h2><place-holder name="title"></place-holder></h2></template>
					<template id="wic-day">
						<h1><place-holder name="title"></place-holder></h1>
						<wic-choice><replace-with name="title">Rope</replace-with></wic-choice>
					</template>
					<wic-day><replace-with name="title">Monday</replace-with></wic-day>
				`);
				await expect(page.locator('wic-day > h1')).toHaveText('Monday');
				await expect(page.locator('wic-day > wic-choice > h2')).toHaveText('Rope');
			});
		});
	});

	test.describe('Forwarding', () => {
		test.describe('One level', { tag: '@forwarding' }, () => {
			/**
			 * Verifies one forwarding bridge, as described in `docs/behavior/templates.md#nested-expansion-and-forwarding`.
			 * @param fixtures - Playwright fixtures; page is an isolated browser page.
			 * @returns A promise that resolves after a parent's supplied value reaches its nested instance.
			 */
			test('forwards a replacement through one level', async ({ page }) => {
				await openFixture(page, `
					<template id="wic-choice"><p><place-holder name="title"></place-holder></p></template>
					<template id="wic-day">
						<wic-choice>
							<replace-with name="title"><place-holder name="choice-title"></place-holder></replace-with>
						</wic-choice>
					</template>
					<wic-day><replace-with name="choice-title"><strong>Rope</strong></replace-with></wic-day>
				`);
				await expect(page.locator('wic-day > wic-choice > p > strong')).toHaveText('Rope');
				await expect(page.locator('wic-day place-holder, wic-day replace-with')).toHaveCount(0);
			});
		});

		test.describe('Several levels', { tag: '@multi-level-forwarding' }, () => {
			/**
			 * Verifies chained forwarding, as described in `docs/behavior/templates.md#nested-expansion-and-forwarding`.
			 * @param fixtures - Playwright fixtures; page is an isolated browser page.
			 * @returns A promise that resolves after content crosses two forwarding bridges in three template levels.
			 */
			test('forwards a replacement through several levels', async ({ page }) => {
				// Distinct names, dependency-first declarations, and one supplied instance isolate forwarding depth.
				await openFixture(page, `
					<template id="wic-choice"><p><place-holder name="title"></place-holder></p></template>
					<template id="wic-day">
						<wic-choice>
							<replace-with name="title"><place-holder name="choice-title"></place-holder></replace-with>
						</wic-choice>
					</template>
					<template id="wic-plan">
						<wic-day>
							<replace-with name="choice-title"><place-holder name="activity"></place-holder></replace-with>
						</wic-day>
					</template>
					<wic-plan><replace-with name="activity"><strong>Rope</strong></replace-with></wic-plan>
				`);
				await expect(page.locator('wic-plan > wic-day > wic-choice > p > strong')).toHaveText('Rope');
				await expect(page.locator('wic-plan place-holder, wic-plan replace-with')).toHaveCount(0);
			});
		});

		test.describe('Default content', { tag: '@forwarded-defaults' }, () => {
			/**
			 * Verifies fallback across a forwarding bridge.
			 * See `docs/behavior/templates.md#nested-expansion-and-forwarding`.
			 * @param fixtures - Playwright fixtures; page is an isolated browser page.
			 * @returns A promise that resolves after the parent's default becomes the child's replacement.
			 */
			test('forwards default content when no value is supplied', async ({ page }) => {
				await openFixture(page, `
					<template id="wic-choice"><p><place-holder name="title">Child default</place-holder></p></template>
					<template id="wic-day">
						<wic-choice>
							<replace-with name="title"><place-holder name="choice-title">Rope</place-holder></replace-with>
						</wic-choice>
					</template>
					<wic-day></wic-day>
				`);
				await expect(page.locator('wic-day > wic-choice > p')).toHaveText('Rope');
				await expect(page.locator('wic-day place-holder, wic-day replace-with')).toHaveCount(0);
			});
		});
	});
});
