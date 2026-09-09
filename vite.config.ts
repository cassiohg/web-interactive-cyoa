import { defineConfig } from 'vite';

export default defineConfig({
	server: {
		port: 3000,
		open: '/',
	},
	build: {
		target: 'es2023',
		minify: true,
		lib: {
			entry: 'src/index.ts',
			name: 'WIC',
			formats: ['iife'],
			fileName: () => 'wic.min.js',
		},
	},
});
