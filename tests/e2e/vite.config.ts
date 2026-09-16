import { defineConfig } from 'vite';

// Serve the fixtures and built bundle without opening the exercise page or sharing its development server.
export default defineConfig({
	server: {
		host: '127.0.0.1',
		port: 4173,
		strictPort: true,
		open: false,
	},
});
