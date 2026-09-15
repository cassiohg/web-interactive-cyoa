import { expect, test } from '@playwright/test';
import { openFixture } from './fixture';

test.describe('Click selection', () => {
	test.describe('Opt-in and state', { tag: '@selection' }, () => {
		/**
		 * Verifies presence-based opt-in on real template instances, as described in `docs/design/reactivity.md#click-selection`.
		 * @param fixtures - Playwright fixtures; page is an isolated browser page.
		 * @returns A promise that resolves after only the opted-in instance responds to clicks.
		 */
		test('toggles only template instances with a selectable attribute', async ({ page }) => {
			await openFixture(page, `
				<template id="wic-choice"><p>Rope</p></template>
				<template id="wic-unknown,div"><p>No tag has this name</p></template>
				<wic-choice selectable="false"></wic-choice>
				<wic-choice></wic-choice>
				<div selectable>Ordinary content</div>
				<wic-unknown selectable>Undeclared content</wic-unknown>
			`);
			const selectable = page.locator('wic-choice[selectable]');
			const passive = page.locator('wic-choice:not([selectable])');
			await expect(selectable.locator('p')).toHaveText('Rope');
			await expect(passive.locator('p')).toHaveText('Rope');

			// The attribute opts in by its presence, including when its text happens to say false.
			await selectable.click();
			await expect(selectable).toHaveClass('selected');
			await selectable.click();
			await expect(selectable).not.toHaveClass(/\bselected\b/);

			// Template names identify exact tag names, not other elements matched by interpreting the ID as CSS.
			for (const selector of ['wic-choice:not([selectable])', 'div[selectable]', 'wic-unknown']) {
				const element = page.locator(selector);
				await element.click();
				await expect(element).not.toHaveClass(/\bselected\b/);
			}
		});

		/**
		 * Verifies descendant clicks select their containing instance, as described in
		 * `docs/design/reactivity.md#click-selection`.
		 * @param fixtures - Playwright fixtures; page is an isolated browser page.
		 * @returns A promise that resolves after child clicks toggle the instance without marking its child.
		 */
		test('toggles the instance when its child content is clicked', async ({ page }) => {
			await openFixture(page, `
				<template id="wic-choice"><p><strong>Rope</strong></p></template>
				<wic-choice selectable></wic-choice>
			`);
			const instance = page.locator('wic-choice');
			const content = instance.locator('strong');
			await content.click();
			await expect(instance).toHaveClass('selected');
			await expect(content).not.toHaveClass(/\bselected\b/);
			await content.click();
			await expect(instance).not.toHaveClass(/\bselected\b/);
		});

		/**
		 * Verifies designer-authored initial selection in `docs/design/reactivity.md#click-selection`.
		 * @param fixtures - Playwright fixtures; page is an isolated browser page.
		 * @returns A promise that resolves after the first click removes initial selection and preserves other classes.
		 */
		test('preserves initial selection until the first click deselects it', async ({ page }) => {
			await openFixture(page, `
				<template id="wic-choice"><p>Rope</p></template>
				<wic-choice selectable class="featured selected"></wic-choice>
			`);
			const instance = page.locator('wic-choice');
			await expect(instance.locator('p')).toHaveText('Rope');
			await expect(instance).toHaveClass('featured selected');
			await instance.click();
			await expect(instance).toHaveClass('featured');
		});
	});

	test.describe('Nested instances', { tag: '@selection-nesting' }, () => {
		/**
		 * Verifies nearest-instance click ownership, as described in `docs/design/reactivity.md#click-selection`.
		 * @param fixtures - Playwright fixtures; page is an isolated browser page.
		 * @returns A promise that resolves after nested and parent instances toggle independently.
		 */
		test('toggles only the nearest selectable instance', async ({ page }) => {
			await openFixture(page, `
				<template id="wic-choice"><p>Rope</p></template>
				<template id="wic-day"><h2>Monday</h2><wic-choice selectable></wic-choice></template>
				<wic-day selectable></wic-day>
			`);
			const parent = page.locator('wic-day');
			const child = parent.locator('wic-choice');
			await child.locator('p').click();
			await expect(child).toHaveClass('selected');
			await expect(parent).not.toHaveClass(/\bselected\b/);
			await parent.locator('h2').click();
			await expect(parent).toHaveClass('selected');
			await child.locator('p').click();
			await expect(child).not.toHaveClass(/\bselected\b/);
			await expect(parent).toHaveClass('selected');
		});

		/**
		 * Verifies that a passive nested instance owns its clicks, as described in `docs/design/reactivity.md#click-selection`.
		 * @param fixtures - Playwright fixtures; page is an isolated browser page.
		 * @returns A promise that resolves after nested clicks leave a selectable ancestor unchanged.
		 */
		test('does not select an ancestor through a non-selectable nested instance', async ({ page }) => {
			await openFixture(page, `
				<template id="wic-choice"><p>Rope</p></template>
				<template id="wic-day"><h2>Monday</h2><wic-choice></wic-choice></template>
				<wic-day selectable></wic-day>
			`);
			const parent = page.locator('wic-day');
			const child = parent.locator('wic-choice');
			await child.locator('p').click();
			await expect(child).not.toHaveClass(/\bselected\b/);
			await expect(parent).not.toHaveClass(/\bselected\b/);
			await parent.locator('h2').click();
			await expect(parent).toHaveClass('selected');
			await child.locator('p').click();
			await expect(parent).toHaveClass('selected');
		});
	});

	test.describe('Runtime lifecycle', { tag: '@selection-lifecycle' }, () => {
		/**
		 * Verifies repeated initialization in `docs/design/architecture.md#initialization-and-runtime-ownership`.
		 * @param fixtures - Playwright fixtures; page is an isolated browser page.
		 * @returns A promise that resolves after existing content and selection survive replacement of runtime listeners.
		 */
		test('reinitializes without replacing child DOM, resetting selection, or duplicating listeners', async ({ page }) => {
			await openFixture(page, `
				<template id="wic-choice"><p>Rope</p></template>
				<wic-choice selectable class="selected"></wic-choice>
			`);
			const instance = page.locator('wic-choice');
			await expect(instance.locator('p')).toHaveText('Rope');

			/**
			 * Replaces the runtime while comparing the original child node with the surviving content.
			 * @returns Whether initialization retained the same child node.
			 */
			const retainedChild = await page.evaluate(() => {
				const wicWindow = window as unknown as { WIC: { initialize(root: ParentNode): void } };
				const choice = document.querySelector('wic-choice')!;
				const content = choice.querySelector('p')!;
				content.textContent = 'Preserved content';
				wicWindow.WIC.initialize(document);
				return choice.querySelector('p') === content;
			});
			expect(retainedChild).toBe(true);
			await expect(instance.locator('p')).toHaveText('Preserved content');
			await expect(instance).toHaveClass('selected');
			await instance.locator('p').click();
			await expect(instance).not.toHaveClass(/\bselected\b/);

			/**
			 * Replaces the runtime again after a click has changed the instance's selection.
			 * @returns Nothing.
			 */
			await page.evaluate(() => {
				const wicWindow = window as unknown as { WIC: { initialize(root: ParentNode): void } };
				wicWindow.WIC.initialize(document);
			});
			await expect(instance).not.toHaveClass(/\bselected\b/);
			await instance.locator('p').click();
			await expect(instance).toHaveClass('selected');
		});

		/**
		 * Verifies old runtime disposal in `docs/design/architecture.md#initialization-and-runtime-ownership`.
		 * @param fixtures - Playwright fixtures; page is an isolated browser page.
		 * @returns A promise that resolves after only the replacement runtime's subtree responds to clicks.
		 */
		test('disposes previous listeners when initializing a different subtree', async ({ page }) => {
			await openFixture(page, `
				<section>
					<template id="wic-first"><p>First choice</p></template>
					<wic-first selectable></wic-first>
				</section>
				<section>
					<template id="wic-next"><p>Next choice</p></template>
					<wic-next selectable></wic-next>
				</section>
			`);
			const oldInstance = page.locator('wic-first');
			const nextInstance = page.locator('wic-next');
			await oldInstance.locator('p').click();
			await expect(oldInstance).toHaveClass('selected');

			/**
			 * Moves runtime ownership to the second section, which contains its own template declaration.
			 * @returns Nothing.
			 */
			await page.evaluate(() => {
				const wicWindow = window as unknown as { WIC: { initialize(root: ParentNode): void } };
				wicWindow.WIC.initialize(document.querySelector('section:last-of-type')!);
			});

			// A discarded runtime must not react even though its old instances remain in the document.
			await oldInstance.locator('p').click();
			await expect(oldInstance).toHaveClass('selected');
			await nextInstance.locator('p').click();
			await expect(nextInstance).toHaveClass('selected');
		});
	});
});
