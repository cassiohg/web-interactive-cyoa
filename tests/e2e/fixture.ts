import type { Page } from '@playwright/test';

/**
 * Opens a small HTML example as a complete document that loads the built library automatically.
 *
 * @param page - The isolated browser page provided by Playwright for the current test.
 * @param markup - Only the templates and instances needed to exercise this test's feature.
 * @param startup - Whether the bundle is deferred in the HTML or loaded after the document is ready.
 * @returns A promise that resolves after the document and real library bundle have loaded.
 */
export async function openFixture(
	page: Page,
	markup: string,
	startup: 'defer' | 'after-load' = 'defer',
): Promise<void> {
	const script = startup === 'defer' ? '<script defer src="/dist/wic.min.js"></script>' : '';

	// Supply only the HTML fixture through routing; the browser still fetches the real bundle from the test server.
	await page.route('**/tests/e2e/feature.html', (route) => route.fulfill({
		contentType: 'text/html',
		body: `<!doctype html>
			<html lang="en">
				<head>
					<meta charset="UTF-8" />
					<title>Templating feature test</title>
					${script}
				</head>
				<body>${markup}</body>
			</html>`,
	}));

	// Navigation preserves browser parsing and waits for the document to finish loading.
	await page.goto('/tests/e2e/feature.html');

	// Loading the bundle after the page load exercises its ready-document startup path without calling WIC helpers.
	if (startup === 'after-load') await page.addScriptTag({ url: '/dist/wic.min.js' });
}
