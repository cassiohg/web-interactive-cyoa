import { createRoot } from '@solidjs/signals';
import { runtime } from './runtime';
import { discoverTemplates } from './template-discovery';
import { initializeElements } from './elements-initialization';
import { initializeWicState } from './wic-state';

// Startup waits for the shared runtime so native DOM readiness and initial debug processing finish first.
runtime.then(context => {
	// Startup creates its reactive owner inside this continuation.
	// Asynchronous work does not inherit an earlier owner, so synchronous initialization runs inside this root.
	createRoot(() => {
		const templates = discoverTemplates(context.document, context.debugSettings.keepConfigurations);
		initializeWicState(templates, context.debugSettings.keepConfigurations);
		initializeElements(context.document);
	});
});
