import { runtime } from './runtime';
import { discoverTemplates } from './template-discovery';
import { initializeElements } from './elements-initialization';
import { initializeClicks } from './clicks';
import { initializeWicState } from './wic-state';
import { hideDocumentForInitialization } from './hidden';

// Apply the temporary visibility changes during script evaluation, before waiting for parsing to finish.
const restoreDocument = hideDocumentForInitialization(document);
void runtime.then(context => {
	const { document, parameters, debugSettings: { keepConfigurations } } = context;
	const templates = discoverTemplates(document, keepConfigurations, parameters);
	initializeWicState(templates, keepConfigurations, undefined, parameters);
	initializeElements(context.document);
	initializeClicks(context.document);
}).finally(restoreDocument);
