import { expect, test } from '@playwright/test';
import { openFixture } from './fixture';

test.describe('Templating basics', () => {
	test.describe('Expansion', { tag: '@expansion' }, () => {
		/**
		 * Verifies automatic expansion using only literal template content.
		 * Covers `docs/design/templates.md#template-discovery-and-expansion` and
		 * `docs/design/build-and-runtime.md#browser-startup-and-runtime-ownership`.
		 * @param fixtures - Playwright fixtures; page is an isolated browser page.
		 * @returns A promise that resolves after the copied structure has been verified.
		 */
		test('copies literal template content on page load', async ({ page }) => {
			// No attributes, placeholders, or nesting are needed to test the foundation.
			await openFixture(page, `
				<template id="wic-choice"><p><strong>Rope</strong></p></template>
				<wic-choice></wic-choice>
			`);
			await expect(page.locator('wic-choice > p > strong')).toHaveText('Rope');
		});
	});

	test.describe('Attributes', { tag: '@attributes' }, () => {
		/**
		 * Verifies template attribute defaults, as described in `docs/design/templates.md#template-attribute-inheritance`.
		 * @param fixtures - Playwright fixtures; page is an isolated browser page.
		 * @returns A promise that resolves after the missing attribute has been inherited.
		 */
		test('inherits an absent attribute from the template', async ({ page }) => {
			await openFixture(page, `
				<template id="wic-choice" title="Equipment"><p>Rope</p></template>
				<wic-choice></wic-choice>
			`);
			await expect(page.locator('wic-choice')).toHaveAttribute('title', 'Equipment');
		});

		/**
		 * Verifies instance overrides, as described in `docs/design/templates.md#template-attribute-inheritance`.
		 * @param fixtures - Playwright fixtures; page is an isolated browser page.
		 * @returns A promise that resolves after the instance's attribute value has been preserved.
		 */
		test('preserves an instance attribute over a template default', async ({ page }) => {
			await openFixture(page, `
				<template id="wic-choice" title="Equipment"><p>Rope</p></template>
				<wic-choice title="Climbing"></wic-choice>
			`);
			// Confirm expansion occurred so an untouched instance cannot satisfy the preservation assertion.
			await expect(page.locator('wic-choice > p')).toHaveText('Rope');
			await expect(page.locator('wic-choice')).toHaveAttribute('title', 'Climbing');
		});

		/**
		 * Verifies additive classes, as described in `docs/design/templates.md#template-attribute-inheritance`.
		 * @param fixtures - Playwright fixtures; page is an isolated browser page.
		 * @returns A promise that resolves after both class sources are present without duplicate tokens.
		 */
		test('combines template and instance classes', async ({ page }) => {
			await openFixture(page, `
				<template id="wic-choice" class="choice shared"><p>Rope</p></template>
				<wic-choice class="featured shared"></wic-choice>
			`);
			const classes = await page.locator('wic-choice').evaluate((instance) => Array.from(instance.classList).sort());
			expect(classes).toEqual(['choice', 'featured', 'shared']);
		});

		/**
		 * Verifies declaration IDs are not inherited, as described in `docs/design/templates.md#template-attribute-inheritance`.
		 * @param fixtures - Playwright fixtures; page is an isolated browser page.
		 * @returns A promise that resolves after the expanded instance is confirmed to have no ID.
		 */
		test('does not copy the template id into an instance', async ({ page }) => {
			await openFixture(page, `
				<template id="wic-choice"><p>Rope</p></template>
				<wic-choice></wic-choice>
			`);
			await expect(page.locator('wic-choice > p')).toHaveText('Rope');
			await expect(page.locator('wic-choice')).not.toHaveAttribute('id');
		});

		/**
		 * Verifies instance identity, as described in `docs/design/templates.md#template-attribute-inheritance`.
		 * @param fixtures - Playwright fixtures; page is an isolated browser page.
		 * @returns A promise that resolves after the instance's own ID has been preserved.
		 */
		test('preserves the instance id', async ({ page }) => {
			await openFixture(page, `
				<template id="wic-choice"><p>Rope</p></template>
				<wic-choice id="rope"></wic-choice>
			`);
			await expect(page.locator('wic-choice > p')).toHaveText('Rope');
			await expect(page.locator('wic-choice')).toHaveAttribute('id', 'rope');
		});
	});

	test.describe('Placeholders', () => {
		test.describe('Default content', { tag: '@placeholder-defaults' }, () => {
			/**
			 * Verifies default placeholder content, as described in `docs/design/templates.md#placeholder-replacement`.
			 * @param fixtures - Playwright fixtures; page is an isolated browser page.
			 * @returns A promise that resolves after the default survives and the placeholder wrapper is removed.
			 */
			test('unwraps an unmatched placeholder into its default content', async ({ page }) => {
				// An empty instance isolates fallback behavior from replacement lookup.
				await openFixture(page, `
					<template id="wic-choice"><p><place-holder name="title"><em>Rope</em></place-holder></p></template>
					<wic-choice></wic-choice>
				`);
				await expect(page.locator('wic-choice > p > em')).toHaveText('Rope');
				await expect(page.locator('wic-choice place-holder')).toHaveCount(0);
			});
		});

		test.describe('Supplied content', { tag: '@replacement' }, () => {
			/**
			 * Verifies one named replacement, as described in `docs/design/templates.md#placeholder-replacement`.
			 * @param fixtures - Playwright fixtures; page is an isolated browser page.
			 * @returns A promise that resolves after supplied content replaces the destination and both wrappers disappear.
			 */
			test('replaces one named placeholder with supplied content', async ({ page }) => {
				// Every placeholder has a matching replacement, so this test does not require fallback behavior.
				await openFixture(page, `
					<template id="wic-choice"><p><place-holder name="title">Unused</place-holder></p></template>
					<wic-choice><replace-with name="title"><strong>Rope</strong></replace-with></wic-choice>
				`);
				await expect(page.locator('wic-choice > p > strong')).toHaveText('Rope');
				await expect(page.locator('wic-choice place-holder, wic-choice replace-with')).toHaveCount(0);
			});
		});
	});
});
