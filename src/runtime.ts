import { createDynamicParameters, type DynamicParameters } from './configuration-scopes';
import { initializeConfigurationSettings } from './configuration-settings';
import { initializeDebugSettings, type DebugSettings } from './debug-settings';
import { setStateChangeLogging } from './diagnostics';
import { createReadiness, type Readiness } from './readiness';

/** Shared services and lifecycle signals retained for one document's runtime. */
export interface RuntimeContext {
	readonly document: Document;
	readonly debugSettings: DebugSettings;
	readonly parameters: DynamicParameters;
	readonly readiness: Readiness;
}

// Establish both native lifecycle signals when this module is first evaluated.
const readiness = createReadiness(document, window);

/** Shared promise that prepares this page's runtime once after DOMContentLoaded. */
export const runtime: Promise<RuntimeContext> = readiness.domContentLoaded.then(() => {
	// Save and apply the initial debug settings before preparing consumers of those settings.
	const debugSettings = initializeDebugSettings(document);
	setStateChangeLogging(debugSettings.stateChange);
	const parameters = createDynamicParameters(initializeConfigurationSettings(document, debugSettings.keepConfigurations));

	// Retain independent load readiness for the document runtime.
	return {
		document,
		debugSettings,
		parameters,
		readiness,
	};
});
