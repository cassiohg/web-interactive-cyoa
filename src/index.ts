import { runtime } from './runtime';
import { discoverTemplates } from './template-discovery';
import { initializeElements } from './elements-initialization';
import { initializeClicks } from './clicks';
import { initializeWicState } from './wic-state';

// Startup waits for native DOM readiness and initial settings before discovering templates.
runtime.then(context => {
	const { document, parameters, debugSettings: { keepConfigurations } } = context;
	const templates = discoverTemplates(document, keepConfigurations, parameters);
	initializeWicState(templates, keepConfigurations, undefined, parameters);
	initializeElements(context.document);
	initializeClicks(context.document);
});
