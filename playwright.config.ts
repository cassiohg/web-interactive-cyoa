import { defineConfig } from '@playwright/test';

export default defineConfig({
	testDir: './tests/e2e',
	testMatch: '**/*.spec.ts',
	// A failed feature blocks only projects listing it as a prerequisite; independent branches keep running.
	// Feature describe blocks pass one tag to each test. See docs/testing.md for the dependency plan.
	projects: [
		{ name: 'expansion', grep: /@expansion\b/ },
		{ name: 'attributes', grep: /@attributes\b/, dependencies: ['expansion'] },
		{ name: 'selection', grep: /@selection\b(?!-)/, dependencies: ['expansion'] },
		{ name: 'selection-attributes', grep: /@selection-attributes\b/, dependencies: ['selection', 'attributes'] },
		{ name: 'selection-nesting', grep: /@selection-nesting\b/, dependencies: ['selection', 'nesting'] },
		{ name: 'selection-lifecycle', grep: /@selection-lifecycle\b/, dependencies: ['selection'] },
		{ name: 'placeholder-defaults', grep: /@placeholder-defaults\b/, dependencies: ['expansion'] },
		{ name: 'replacement', grep: /@replacement\b/, dependencies: ['expansion'] },
		{ name: 'repeated-placeholders', grep: /@repeated-placeholders\b/, dependencies: ['replacement'] },
		{ name: 'duplicate-replacements', grep: /@duplicate-replacements\b/, dependencies: ['replacement'] },
		{ name: 'instance-isolation', grep: /@instance-isolation\b/, dependencies: ['replacement'] },
		{ name: 'sibling-scope', grep: /@sibling-scope\b/, dependencies: ['replacement'] },
		{ name: 'nesting', grep: /@nesting\b/, dependencies: ['expansion'] },
		{ name: 'declaration-order', grep: /@declaration-order\b/, dependencies: ['nesting'] },
		{
			name: 'nested-replacements',
			grep: /@nested-replacements\b/,
			dependencies: ['nesting', 'replacement'],
		},
		{
			name: 'nested-scope',
			grep: /@nested-scope\b/,
			dependencies: ['nested-replacements', 'sibling-scope'],
		},
		{ name: 'forwarding', grep: /@forwarding\b/, dependencies: ['nested-replacements'] },
		{ name: 'multi-level-forwarding', grep: /@multi-level-forwarding\b/, dependencies: ['forwarding'] },
		{
			name: 'forwarded-defaults',
			grep: /@forwarded-defaults\b/,
			dependencies: ['forwarding', 'placeholder-defaults'],
		},
		{
			name: 'integration-nested',
			grep: /@integration-nested\b/,
			dependencies: [
				'declaration-order', 'instance-isolation', 'nested-scope', 'multi-level-forwarding', 'forwarded-defaults',
			],
		},
		{
			name: 'integration-scopes',
			grep: /@integration-scopes\b/,
			dependencies: ['nested-scope', 'instance-isolation', 'forwarded-defaults'],
		},
	],
	use: {
		baseURL: 'http://127.0.0.1:4173',
		browserName: 'chromium',
	},
	webServer: {
		// Rebuild before serving fixtures so the tests exercise the current distributable and its automatic startup.
		command: 'bun run build && bun run --bun vite --config tests/e2e/vite.config.ts',
		url: 'http://127.0.0.1:4173/tests/e2e/fixtures/nested.html',
	},
});
