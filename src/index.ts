import { createRoot } from 'solid-js';
import { runtime } from './runtime';

// Begin reactive initialization after the shared runtime is prepared.
runtime.then(_runtime => {
	// Create the owner inside this continuation; asynchronous work does not inherit it.
	createRoot(() => {
		// Stage 2 will begin template expansion here using the prepared runtime.
	});
});
