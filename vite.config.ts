import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig(({ command }) => ({
	root: command === 'serve' ? 'playground' : '.',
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
			fileName: () => 'wic.min.js',
		},
	},
}));
