import { randomUUID } from 'node:crypto';
import { readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const bundleName = 'wic.min.js';
const examplesDirectory = fileURLToPath(new URL('./examples/', import.meta.url));
const embeddedScript = /(<script id="wic-bundle">)[\s\S]*?([ \t]*<\/script>)/;

const inlineExampleBundle: Plugin = {
	name: 'wic-inline-examples',
	apply: 'build',
	async writeBundle(_options, output) {
		const bundle = output[bundleName];
		if (bundle?.type !== 'chunk') return;
		if (/<\/script[\t\n\f\r />]/i.test(bundle.code)) {
			this.error(`${bundleName} contains a sequence that would close an inline script.`);
		}

		// Refresh the marked script in each example while preserving the surrounding HTML.
		const code = bundle.code.trimEnd();
		const entries = await readdir(examplesDirectory, { recursive: true, withFileTypes: true })
			.catch((error: NodeJS.ErrnoException) => {
				if (error.code === 'ENOENT') return [];
				throw error;
			});
		for (const entry of entries) {
			if (!entry.isFile() || !entry.name.endsWith('.html')) continue;
			const path = join(entry.parentPath, entry.name);
			const html = await readFile(path, 'utf8');
			const updated = html.replace(embeddedScript, (_match, opening, closing) => `${opening}\n${code}\n${closing}`);
			if (updated === html) continue;

			// Replace the example only after its updated contents have been written in full.
			const temporaryPath = `${path}.${randomUUID()}.tmp`;
			try {
				await writeFile(temporaryPath, updated, { flag: 'wx' });
				await rename(temporaryPath, path);
			} finally {
				await rm(temporaryPath, { force: true });
			}
		}
	},
};

export default defineConfig(({ command }) => ({
	root: command === 'serve' ? 'playground' : '.',
	plugins: [inlineExampleBundle],
	resolve: {
		// Keep the playground's source entry connected to the library outside the dev root.
		alias: {
			'/src': fileURLToPath(new URL('./src', import.meta.url)),
		},
	},
	server: {
		port: 3000,
		open: '/',
	},
	build: {
		// Generate syntax supported by WIC's minimum browser version.
		target: 'chrome132',
		minify: true,
		lib: {
			entry: 'src/index.ts',
			name: 'WIC',
			formats: ['iife'],
			fileName: () => bundleName,
		},
	},
}));
