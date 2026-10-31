import { initializeDebugSettings, type DebugSettings } from './debug-settings';
import { createDiagnostics, type Diagnostics } from './diagnostics';
import { createIdAllocator } from './id-allocator';
import { createReadiness, type Readiness } from './readiness';

/** Shared services and lifecycle signals retained for one document's runtime. */
export interface RuntimeContext {
	readonly document: Document;
	readonly allocateId: (element: Element) => string;
	readonly debugSettings: DebugSettings;
	readonly diagnostics: Diagnostics;
	readonly readiness: Readiness;
}

// Establish both native lifecycle signals when this module is first evaluated.
const readiness = createReadiness(document, window);

/** Shared promise that prepares this page's runtime once after DOMContentLoaded. */
export const runtime: Promise<RuntimeContext> = readiness.domContentLoaded.then(() => {
	// Save and apply the initial debug settings before preparing consumers of those settings.
	const debugSettings = initializeDebugSettings(document);

	// Create shared services and retain independent load readiness for later summary initialization.
	return {
		document,
		allocateId: createIdAllocator(document),
		debugSettings,
		diagnostics: createDiagnostics(debugSettings.stateChange),
		readiness,
	};
});
