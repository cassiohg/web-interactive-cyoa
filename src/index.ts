import { runtime } from './runtime';
import { discoverTemplates } from './template-discovery';
import { initializeElements } from './elements-initialization';
import { initializeClicks } from './clicks';
import { initializeWicState } from './wic-state';

// Startup waits for the shared runtime so native DOM readiness and initial debug processing finish first.
runtime.then(context => {
	const templates = discoverTemplates(context.document, context.debugSettings.keepConfigurations);
	initializeWicState(templates, context.debugSettings.keepConfigurations);
	initializeElements(context.document);
	initializeClicks(context.document);
});
