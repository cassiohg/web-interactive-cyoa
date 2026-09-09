import type { Page } from '@playwright/test';

/**
 * Opens a small HTML example as a complete document that loads the built library automatically.
 *
 * @param page - The isolated browser page provided by Playwright for the current test.
 * @param markup - Only the templates and instances needed to exercise this test's feature.
 * @returns A promise that resolves after the browser loads the document and its deferred library script.
 */
export async function openFixture(page: Page, markup: string): Promise<void> {
	// Supply only the HTML fixture through routing; the browser still fetches the real bundle from the test server.
	await page.route('**/tests/feature.html', (route) => route.fulfill({
		contentType: 'text/html',
		body: `<!doctype html>
			<html lang="en">
				<head>
					<meta charset="UTF-8" />
					<title>Templating feature test</title>
					<script defer src="/dist/wic.min.js"></script>
				</head>
				<body>${markup}</body>
			</html>`,
	}));

	// Navigation preserves browser parsing and the normal DOMContentLoaded startup path, without calling WIC helpers.
	await page.goto('/tests/feature.html');
}
