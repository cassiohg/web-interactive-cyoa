import { expect, test } from '@playwright/test';
import { openFixture } from './fixture';

test.describe('Replacements', () => {
	test.describe('Repeated placeholders', { tag: '@repeated-placeholders' }, () => {
		/**
		 * Verifies repeated destinations, as described in `docs/behavior/templates.md#placeholders-and-replacements`.
		 * @param fixtures - Playwright fixtures; page is an isolated browser page.
		 * @returns A promise that resolves after both destinations contain independent copies of the supplied content.
		 */
		test('fills repeated placeholders with independent copies', async ({ page }) => {
			await openFixture(page, `
				<template id="wic-choice">
					<h2><place-holder name="title"></place-holder></h2>
					<p><place-holder name="title"></place-holder></p>
				</template>
				<wic-choice><replace-with name="title"><strong>Rope</strong></replace-with></wic-choice>
			`);
			await expect(page.locator('wic-choice strong')).toHaveText(['Rope', 'Rope']);

			// Editing one destination must not change the other copy.
			await page.locator('wic-choice h2 strong').evaluate((element) => { element.textContent = 'Tent'; });
			await expect(page.locator('wic-choice strong')).toHaveText(['Tent', 'Rope']);
		});
	});

	test.describe('Duplicate sources', { tag: '@duplicate-replacements' }, () => {
		/**
		 * Verifies duplicate source precedence, as described in `docs/behavior/templates.md#placeholders-and-replacements`.
		 * @param fixtures - Playwright fixtures; page is an isolated browser page.
		 * @returns A promise that resolves after the last same-named replacement wins.
		 */
		test('uses the last duplicate replacement', async ({ page }) => {
			await openFixture(page, `
				<template id="wic-choice"><p><place-holder name="title"></place-holder></p></template>
				<wic-choice>
					<replace-with name="title">Rope</replace-with>
					<replace-with name="title">Tent</replace-with>
				</wic-choice>
			`);
			await expect(page.locator('wic-choice > p')).toHaveText('Tent');
		});
	});

	test.describe('Instance isolation', { tag: '@instance-isolation' }, () => {
		/**
		 * Verifies per-instance replacements, as described in `docs/behavior/templates.md#placeholders-and-replacements`.
		 * @param fixtures - Playwright fixtures; page is an isolated browser page.
		 * @returns A promise that resolves after two uses of the same template retain distinct values.
		 */
		test('keeps separate instances independent', async ({ page }) => {
			await openFixture(page, `
				<template id="wic-choice"><p><place-holder name="title"></place-holder></p></template>
				<wic-choice><replace-with name="title">Rope</replace-with></wic-choice>
				<wic-choice><replace-with name="title">Tent</replace-with></wic-choice>
			`);
			await expect(page.locator('wic-choice > p')).toHaveText(['Rope', 'Tent']);
		});
	});

	test.describe('Sibling template scopes', { tag: '@sibling-scope' }, () => {
		/**
		 * Verifies independent template scopes.
		 * See `docs/behavior/templates.md#nested-expansion-and-forwarding`.
		 * @param fixtures - Playwright fixtures; page is an isolated browser page.
		 * @returns A promise that resolves after sibling templates resolve their same-named placeholders independently.
		 */
		test('allows sibling templates to reuse a placeholder name', async ({ page }) => {
			// Neither template contains a nested instance, so failures here cannot come from recursive expansion.
			await openFixture(page, `
				<template id="wic-day"><h1><place-holder name="title"></place-holder></h1></template>
				<template id="wic-choice"><h2><place-holder name="title"></place-holder></h2></template>
				<wic-day><replace-with name="title">Monday</replace-with></wic-day>
				<wic-choice><replace-with name="title">Rope</replace-with></wic-choice>
			`);
			await expect(page.locator('wic-day > h1')).toHaveText('Monday');
			await expect(page.locator('wic-choice > h2')).toHaveText('Rope');
		});
	});
});
