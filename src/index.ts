import { createRoot } from '@solidjs/signals';
import { runtime } from './runtime';

// Begin reactive initialization after the shared runtime is prepared.
runtime.then(_runtime => {
	// Create the owner inside this continuation; asynchronous work does not inherit it.
	createRoot(() => {
		// Stage 2 will begin template expansion here using the prepared runtime.
	});
});
