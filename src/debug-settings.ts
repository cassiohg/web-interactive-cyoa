/** Initial debug settings retained independently of later DOM changes. */
export interface DebugSettings {
	readonly keepConfigurations: boolean;
	readonly stateChange: boolean;
}

/** Interprets a debug attribute value, including an absent element or attribute. */
function isEnabled(value: string | null | undefined): boolean {
	// An empty DOM value represents an enabled bare attribute; absence matches none of these values.
	return value === '' || value === 'true' || value === 't' || value === '1';
}

/**
 * Saves the initial debug settings and applies the debug-element removal rules.
 * Call once during initial startup, before template expansion, and retain the result.
 *
 * @param document Page document whose initial debug elements should be processed.
 * @returns Saved settings used throughout the runtime, with both disabled when no debug element exists.
 */
export function initializeDebugSettings(document: Document): DebugSettings {
	// Capture the initial elements in document order; only the first supplies settings.
	const debugElements = document.querySelectorAll('wic-debug');
	const first = debugElements[0];

	// Save both flags before removing any element, keeping their values independent of the DOM.
	const settings: DebugSettings = {
		keepConfigurations: isEnabled(first?.getAttribute('keep-configurations')),
		stateChange: isEnabled(first?.getAttribute('state-change')),
	};

	// Retain only the evaluated element when requested; otherwise remove every initial debug element.
	debugElements.forEach(element => {
		if (element !== first || !settings.keepConfigurations) {
			element.remove();
		}
	});

	// Return the saved values for later runtime consumers rather than reading the elements again.
	return settings;
}
