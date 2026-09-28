import { expect, test } from '@playwright/test';

test.describe('Integration examples', () => {
	test.describe('Nested instances', { tag: '@integration-nested' }, () => {
		/**
		 * Verifies automatic nested expansion and forwarding through three template levels.
		 * Covers `docs/behavior/templates.md#discovery-and-expansion` and
		 * `docs/behavior/templates.md#nested-expansion-and-forwarding`.
		 *
		 * @param fixtures - Playwright fixtures; page provides a fresh browser page for this test.
		 * @returns A promise that resolves after the expanded structures and forwarded content have been verified.
		 */
		test('combines three-level forwarding, instance isolation, and defaults', async ({ page }) => {
			// Load a designer-style page whose deferred script is the built library, allowing WIC to initialize itself.
			await page.goto('/tests/e2e/fixtures/nested.html');

			// Separate outer instances must retain their own rich replacement content through the entire nested structure.
			const plans = page.locator('body > wic-plan');
			await expect(plans.nth(0).locator('section > wic-day > article > wic-choice > p > strong')).toHaveText('Hike');
			await expect(plans.nth(1).locator('section > wic-day > article > wic-choice > p > strong')).toHaveText('Kayak');
			await expect(plans.nth(2).locator('section > wic-day > article > wic-choice > p')).toHaveText('Rest');

			// Resolved instances must contain neither unresolved destinations nor replacement wrappers.
			await expect(page.locator('wic-plan place-holder, wic-plan replace-with')).toHaveCount(0);
			await expect(page.locator('wic-plan wic-day')).toHaveCount(3);
			await expect(page.locator('wic-plan wic-choice')).toHaveCount(3);
		});
	});

	test.describe('Template scopes', { tag: '@integration-scopes' }, () => {
		/**
		 * Verifies that separate templates may reuse a placeholder name without sharing replacement values or defaults.
		 * Covers `docs/behavior/templates.md#placeholders-and-replacements` and the scope contract in
		 * `docs/behavior/templates.md#nested-expansion-and-forwarding`.
		 *
		 * @param fixtures - Playwright fixtures; page provides a fresh browser page for this test.
		 * @returns A promise that resolves after each template's supplied and default values have been verified.
		 */
		test('combines sibling template scopes with supplied and default content', async ({ page }) => {
			// Both template types use title, with both supplied and omitted replacements represented on the page.
			await page.goto('/tests/e2e/fixtures/scopes.html');

			// A value supplied to one template must not replace the same-named placeholder in another template.
			await expect(page.locator('body > wic-day > h1')).toHaveText(['Monday', 'Day default']);
			await expect(page.locator('body > wic-choice > h2')).toHaveText(['Standalone choice', 'Choice default']);
		});

		/**
		 * Verifies that nested templates keep their own title replacements while explicitly forwarded content crosses scopes.
		 * Covers `docs/behavior/templates.md#nested-expansion-and-forwarding`.
		 *
		 * @param fixtures - Playwright fixtures; page provides a fresh browser page for this test.
		 * @returns A promise that resolves after nested supplied, forwarded, and default content has been verified.
		 */
		test('combines nested scopes, forwarding, and defaults', async ({ page }) => {
			// The child declaration comes first to exercise expansion with the opposite dependency order from nested.html.
			await page.goto('/tests/e2e/fixtures/scopes.html');

			// The parent's title cannot leak into its nested instances; only the explicit forwarding bridge supplies that value.
			const days = page.locator('body > wic-day');
			await expect(days.nth(0).locator(':scope > h1')).toHaveText('Monday');
			await expect(days.nth(0).locator('wic-choice > h2')).toHaveText([
				'Nested choice', 'Forwarded choice', 'Choice default',
			]);

			// Another instance of the outer template must still use its own defaults and nested replacements.
			await expect(days.nth(1).locator(':scope > h1')).toHaveText('Day default');
			await expect(days.nth(1).locator('wic-choice > h2')).toHaveText([
				'Nested choice', 'Forwarded default', 'Choice default',
			]);
			await expect(page.locator('wic-day place-holder, wic-day replace-with')).toHaveCount(0);
		});
	});
});
