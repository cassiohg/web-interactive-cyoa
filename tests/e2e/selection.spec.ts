import { expect, test } from '@playwright/test';
import { openFixture } from './fixture';

test.describe('Click selection', () => {
	test.describe('Opt-in and state', { tag: '@selection' }, () => {
		const selectedForms = [
			{ name: 'a bare attribute', markup: 'selected', value: '' },
			{ name: 'an empty string', markup: 'selected=""', value: '' },
			{ name: 'an empty contribution object', markup: "selected='{}'", value: '{}' },
			{
				name: 'counter contributions',
				markup: `selected='{"gold":2,"wood":"bonus"}'`,
				value: '{"gold":2,"wood":"bonus"}',
			},
			{ name: 'invalid contributions', markup: 'selected="false"', value: 'false' },
		];

		for (const { name, markup, value } of selectedForms) {
			/**
			 * Checks attribute presence independently of contribution validity and selection state.
			 * Covers docs/technical/reactivity.md#current-click-handler and
			 * docs/technical/initialization.md#current-configuration-cache.
			 * @param fixtures - Playwright fixtures; page provides an isolated browser document.
			 * @returns A promise that resolves after both click transitions preserve the attribute.
			 */
			test(`opts in with ${name}`, async ({ page }) => {
				// Load the authored form through real startup, including contribution parsing on expanded instances.
				await openFixture(page, `
					<template id="wic-choice"><p>Rope</p></template>
					<wic-choice ${markup}></wic-choice>
				`);
				const instance = page.locator('wic-choice');
				await expect(instance.locator('p')).toHaveText('Rope');
				await expect(instance).toHaveAttribute('selected', value);
				await expect(instance).not.toHaveClass(/\bselected\b/);

				// The attribute enables clicking; the class records state and changes in both directions.
				await instance.click();
				await expect(instance).toHaveClass('selected');
				await instance.click();
				await expect(instance).not.toHaveClass(/\bselected\b/);
				await expect(instance).toHaveAttribute('selected', value);
			});
		}

		const nonOptInForms = [
			{ name: 'a missing selected attribute', markup: '' },
			{ name: 'the obsolete selectable attribute', markup: 'selectable' },
			{ name: 'a selectable query', markup: `data-logic='{"selectable":{"gold":["gte",0]}}'` },
			{ name: 'shared contributions', markup: `data-common='{"selected":{"gold":2}}'` },
		];

		for (const { name, markup } of nonOptInForms) {
			/**
			 * Checks that query and shared-contribution declarations do not opt their owner into clicking.
			 * Covers docs/technical/initialization.md#current-configuration-cache.
			 * @param fixtures - Playwright fixtures; page provides an isolated browser document.
			 * @returns A promise that resolves after clicks leave the passive instance unchanged.
			 */
			test(`does not opt in through ${name}`, async ({ page }) => {
				// Confirm expansion so missing startup cannot satisfy this negative assertion.
				await openFixture(page, `
					<template id="wic-choice"><p>Rope</p></template>
					<wic-choice ${markup}></wic-choice>
				`);
				const instance = page.locator('wic-choice');
				await expect(instance.locator('p')).toHaveText('Rope');
				await expect(instance).not.toHaveAttribute('selected');

				// No selected attribute exists on the clicked element or its ancestors.
				await instance.locator('p').click();
				await expect(instance).not.toHaveClass(/\bselected\b/);
			});
		}

		for (const tag of ['div', 'wic-undeclared']) {
			/**
			 * Checks that click eligibility does not depend on template-instance membership.
			 * Covers docs/technical/reactivity.md#current-click-handler.
			 * @param fixtures - Playwright fixtures; page provides an isolated browser document.
			 * @returns A promise that resolves after an ordinary or undeclared element toggles.
			 */
			test(`allows a ${tag} without a template declaration to opt in`, async ({ page }) => {
				// No template is needed to enable the document's click handler.
				await openFixture(page, `<${tag} selected>Ordinary content</${tag}>`);
				const target = page.locator(`body > ${tag}`);

				// A successful toggle proves that startup registered the handler even with no expanded instances.
				await target.click();
				await expect(target).toHaveClass('selected');
				await target.click();
				await expect(target).not.toHaveClass(/\bselected\b/);
			});
		}

		/**
		 * Checks descendant clicks against docs/technical/reactivity.md#current-click-handler.
		 * @param fixtures - Playwright fixtures; page provides an isolated browser document.
		 * @returns A promise that resolves after only the containing instance changes state.
		 */
		test('toggles the instance when its passive child content is clicked', async ({ page }) => {
			// A nested text container has no opt-in of its own.
			await openFixture(page, `
				<template id="wic-choice"><p><strong>Rope</strong></p></template>
				<wic-choice selected></wic-choice>
			`);
			const instance = page.locator('wic-choice');
			const content = instance.locator('strong');

			// The nearest opted-in ancestor receives both clicks, leaving the content's classes alone.
			await content.click();
			await expect(instance).toHaveClass('selected');
			await expect(content).not.toHaveClass(/\bselected\b/);
			await content.click();
			await expect(instance).not.toHaveClass(/\bselected\b/);
		});

		/**
		 * Checks that an opted-in ordinary descendant takes precedence over its containing instance.
		 * Covers docs/technical/reactivity.md#current-click-handler.
		 * @param fixtures - Playwright fixtures; page provides an isolated browser document.
		 * @returns A promise that resolves after the nearest ordinary element and its ancestor toggle independently.
		 */
		test('prefers an ordinary selected descendant over its containing instance', async ({ page }) => {
			// Both the instance and an ordinary element introduced by expansion opt in.
			await openFixture(page, `
				<template id="wic-choice"><h2>Choice</h2><p selected>Rope</p></template>
				<wic-choice selected></wic-choice>
			`);
			const instance = page.locator('wic-choice');
			const content = instance.locator('p');

			// Selecting the inner paragraph must not toggle the outer instance.
			await content.click();
			await expect(content).toHaveClass('selected');
			await expect(instance).not.toHaveClass(/\bselected\b/);
			await instance.locator('h2').click();
			await expect(instance).toHaveClass('selected');
			await expect(content).toHaveClass('selected');
		});

		/**
		 * Checks initial class state independently of click opt-in, as described in
		 * docs/technical/reactivity.md#current-click-handler.
		 * @param fixtures - Playwright fixtures; page provides an isolated browser document.
		 * @returns A promise that resolves after only the opted-in initial selection is toggled.
		 */
		test('preserves initial selection and unrelated classes', async ({ page }) => {
			// Both instances begin selected, but only the first permits click transitions.
			await openFixture(page, `
				<template id="wic-choice"><p>Rope</p></template>
				<wic-choice selected class="featured selected"></wic-choice>
				<wic-choice class="featured selected"></wic-choice>
			`);
			const active = page.locator('wic-choice[selected]');
			const passive = page.locator('wic-choice:not([selected])');
			await expect(page.locator('wic-choice > p')).toHaveText(['Rope', 'Rope']);
			await expect(active).toHaveClass('featured selected');
			await expect(passive).toHaveClass('featured selected');

			// Initial selection comes from the class, and removing it must retain unrelated designer styling.
			await active.click();
			await expect(active).toHaveClass('featured');
			await passive.click();
			await expect(passive).toHaveClass('featured selected');
		});
	});

	test.describe('Template opt-in', { tag: '@selection-attributes' }, () => {
		/**
		 * Checks template defaults and instance overrides for the selected attribute.
		 * Covers docs/behavior/templates.md#ordinary-attributes and
		 * docs/technical/reactivity.md#current-click-handler.
		 * @param fixtures - Playwright fixtures; page provides an isolated browser document.
		 * @returns A promise that resolves after both inherited and overridden declarations permit clicking.
		 */
		test('inherits selected from the template and preserves instance contributions', async ({ page }) => {
			// One instance inherits contributions; the other explicitly overrides them with an empty object.
			await openFixture(page, `
				<template id="wic-choice" selected='{"gold":2}'><p>Rope</p></template>
				<wic-choice></wic-choice>
				<wic-choice selected='{}'></wic-choice>
			`);
			const instances = page.locator('wic-choice');
			await expect(instances.locator('p')).toHaveText(['Rope', 'Rope']);
			await expect(instances.nth(0)).toHaveAttribute('selected', '{"gold":2}');
			await expect(instances.nth(1)).toHaveAttribute('selected', '{}');

			// Both attribute forms opt in, and clicking leaves each declaration intact.
			for (const instance of await instances.all()) {
				await expect(instance).not.toHaveClass(/\bselected\b/);
				await instance.click();
				await expect(instance).toHaveClass('selected');
			}
			await expect(instances.nth(0)).toHaveAttribute('selected', '{"gold":2}');
			await expect(instances.nth(1)).toHaveAttribute('selected', '{}');
		});
	});

	test.describe('Nested instances', { tag: '@selection-nesting' }, () => {
		/**
		 * Checks nearest opted-in instance ownership under docs/technical/reactivity.md#current-click-handler.
		 * @param fixtures - Playwright fixtures; page provides an isolated browser document.
		 * @returns A promise that resolves after nested and parent instances toggle independently.
		 */
		test('toggles only the nearest instance with a selected attribute', async ({ page }) => {
			// Both template instances opt in, so their own content must address different targets.
			await openFixture(page, `
				<template id="wic-choice"><p>Rope</p></template>
				<template id="wic-day"><h2>Monday</h2><wic-choice selected></wic-choice></template>
				<wic-day selected></wic-day>
			`);
			const parent = page.locator('wic-day');
			const child = parent.locator('wic-choice');

			// Clicks inside the child affect it alone; direct parent content can still toggle the parent.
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
		 * Checks that a passive nested instance allows lookup to reach an opted-in ancestor.
		 * Covers docs/technical/reactivity.md#current-click-handler.
		 * @param fixtures - Playwright fixtures; page provides an isolated browser document.
		 * @returns A promise that resolves after child-content clicks toggle only the parent.
		 */
		test('selects the nearest ancestor through a passive nested instance', async ({ page }) => {
			// The nested instance expands normally but has no selected attribute.
			await openFixture(page, `
				<template id="wic-choice"><p>Rope</p></template>
				<template id="wic-day"><h2>Monday</h2><wic-choice></wic-choice></template>
				<wic-day selected></wic-day>
			`);
			const parent = page.locator('wic-day');
			const child = parent.locator('wic-choice');
			await expect(child.locator('p')).toHaveText('Rope');
			await expect(child).not.toHaveAttribute('selected');

			// Passing through a passive instance must toggle the parent's class in both directions.
			await child.locator('p').click();
			await expect(parent).toHaveClass('selected');
			await expect(child).not.toHaveClass(/\bselected\b/);
			await child.locator('p').click();
			await expect(parent).not.toHaveClass(/\bselected\b/);
			await expect(child).not.toHaveClass(/\bselected\b/);
		});
	});

	test.describe('Runtime lifecycle', { tag: '@selection-lifecycle' }, () => {
		/**
		 * Checks that current attribute presence controls clicks throughout the page lifetime.
		 * Covers docs/technical/reactivity.md#current-click-handler.
		 * @param fixtures - Playwright fixtures; page provides an isolated browser document.
		 * @returns A promise that resolves after opt-in changes take effect without another startup.
		 */
		test('uses selected attribute changes on subsequent clicks', async ({ page }) => {
			// This instance starts without opt-in, so its saved configuration cannot supply the later attribute.
			await openFixture(page, `
				<template id="wic-choice"><p>Rope</p></template>
				<wic-choice></wic-choice>
			`);
			const instance = page.locator('wic-choice');
			await expect(instance.locator('p')).toHaveText('Rope');

			// Adding opt-in makes the existing document listener handle this instance.
			await instance.evaluate((element) => element.setAttribute('selected', '{}'));
			await instance.click();
			await expect(instance).toHaveClass('selected');

			// Removing opt-in disables further toggles without clearing the current class state.
			await instance.evaluate((element) => element.removeAttribute('selected'));
			await instance.click();
			await expect(instance).toHaveClass('selected');

			// Restoring the attribute reenables toggling through that same page-lifetime listener.
			await instance.evaluate((element) => element.setAttribute('selected', ''));
			await instance.click();
			await expect(instance).not.toHaveClass(/\bselected\b/);
		});

		/**
		 * Checks delegated clicks on later insertions without automatic template expansion.
		 * Covers docs/technical/reactivity.md#current-click-handler and
		 * docs/behavior/runtime.md#browser-startup-and-runtime-ownership.
		 * @param fixtures - Playwright fixtures; page provides an isolated browser document.
		 * @returns A promise that resolves after newly inserted elements toggle and existing DOM is retained.
		 */
		test('handles later insertions while retaining existing content and selection', async ({ page }) => {
			// Establish a live selected instance before changing the document.
			await openFixture(page, `
				<template id="wic-choice"><p>Rope</p></template>
				<wic-choice id="existing" selected></wic-choice>
			`);
			const existing = page.locator('#existing');
			await expect(existing.locator('p')).toHaveText('Rope');
			await existing.click();
			await expect(existing).toHaveClass('selected');
			const originalContent = await existing.locator('p').elementHandle();

			// Insert both an ordinary element and a declared tag after the startup scan has completed.
			await page.evaluate(() => {
				document.querySelector('#existing p')!.textContent = 'Edited content';
				document.body.insertAdjacentHTML('beforeend', `
					<wic-choice id="inserted" selected><strong>Inserted content</strong></wic-choice>
					<div id="ordinary" selected>Ordinary content</div>
				`);
			});

			// Both targets use the existing listener, and the later instance keeps its unexpanded authored content.
			for (const selector of ['#inserted', '#ordinary']) {
				const target = page.locator(selector);
				await target.click();
				await expect(target).toHaveClass('selected');
				await target.click();
				await expect(target).not.toHaveClass(/\bselected\b/);
			}
			await expect(page.locator('#inserted > strong')).toHaveText('Inserted content');
			await expect(page.locator('#inserted > p')).toHaveCount(0);
			await expect(existing.locator('p')).toHaveText('Edited content');
			await expect(existing).toHaveClass('selected');
			expect(await originalContent!.evaluate((element) => element.isConnected)).toBe(true);
		});

		/**
		 * Checks that refreshing the document restores authored content and starts a fresh runtime.
		 * Covers docs/behavior/runtime.md#browser-startup-and-runtime-ownership.
		 * @param fixtures - Playwright fixtures; page provides an isolated browser document.
		 * @returns A promise that resolves after reload restores initial markup and working click handling.
		 */
		test('starts fresh on page reload without exposing a restart API', async ({ page }) => {
			// Startup preserves authored initial selection and exposes no public runtime initializer.
			await openFixture(page, `
				<template id="wic-choice"><p>Rope</p></template>
				<wic-choice selected class="featured selected"></wic-choice>
			`);
			const instance = page.locator('wic-choice');
			await expect(instance.locator('p')).toHaveText('Rope');
			const initializerType = await page.evaluate(() => {
				const wicWindow = window as unknown as { WIC: { initialize?: unknown } };
				return typeof wicWindow.WIC.initialize;
			});
			expect(initializerType).toBe('undefined');

			// Mutate live state and content before refreshing the document through the browser.
			await instance.click();
			await expect(instance).toHaveClass('featured');
			await instance.locator('p').evaluate((element) => { element.textContent = 'Edited content'; });
			await page.reload();

			// Reload supplies the original HTML and a new functioning runtime.
			await expect(instance.locator('p')).toHaveText('Rope');
			await expect(instance).toHaveClass('featured selected');
			await instance.click();
			await expect(instance).toHaveClass('featured');
			await instance.click();
			await expect(instance).toHaveClass('featured selected');
		});

		/**
		 * Checks the immediate startup path when the bundle loads after document readiness.
		 * Covers docs/behavior/runtime.md#browser-startup-and-runtime-ownership.
		 * @param fixtures - Playwright fixtures; page provides an isolated browser document.
		 * @returns A promise that resolves after the late-loaded bundle expands markup and handles clicks.
		 */
		test('starts when the bundle loads after the document is ready', async ({ page }) => {
			// Load the real bundle only after the fixture document has completed loading.
			await openFixture(page, `
				<template id="wic-choice"><p>Rope</p></template>
				<wic-choice selected></wic-choice>
			`, 'after-load');
			const instance = page.locator('wic-choice');
			await expect(instance.locator('p')).toHaveText('Rope');

			// Expansion and a successful toggle verify both startup stages without invoking WIC internals.
			await instance.click();
			await expect(instance).toHaveClass('selected');
			await instance.click();
			await expect(instance).not.toHaveClass(/\bselected\b/);
		});
	});
});
