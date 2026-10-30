/** Initial debug settings retained independently of later DOM changes. */
export interface DebugSettings {
	readonly keepConfigurations: boolean;
	readonly stateChange: boolean;
}

/** Returns enabled trimmed text, or undefined for an absent or disabled setting. */
function getEnabledValue(value: string | null | undefined): string | undefined {
	// Normalize surrounding whitespace before recognizing the enabled forms.
	const trimmed = value?.trim();

	// Preserve the accepted spelling, including the empty value that enables a bare attribute.
	if (trimmed === '' || trimmed === 'true' || trimmed === 't' || trimmed === '1') {
		return trimmed;
	}
	return undefined;
}

/**
 * Saves the initial debug settings and applies accepted-value and element-removal rules.
 * Call once during initial startup, before template expansion, and retain the result.
 *
 * @param document Page document whose initial debug elements should be processed.
 * @returns Saved settings used throughout the runtime, with both disabled when no debug element exists.
 */
export function initializeDebugSettings(document: Document): DebugSettings {
	// Capture the initial elements in document order; only the first supplies settings.
	const debugElements = document.querySelectorAll('wic-debug');
	const first = debugElements[0];

	// Normalize both values and save their flags before changing or removing any element.
	const keepValue = getEnabledValue(first?.getAttribute('keep-configurations'));
	const stateChangeValue = getEnabledValue(first?.getAttribute('state-change'));
	const settings: DebugSettings = {
		keepConfigurations: keepValue !== undefined,
		stateChange: stateChangeValue !== undefined,
	};

	// Show accepted trimmed text only for enabled settings on the retained element.
	if (first && keepValue !== undefined) {
		first.setAttribute('keep-configurations', keepValue);
		if (stateChangeValue !== undefined) {
			first.setAttribute('state-change', stateChangeValue);
		}
	}

	// Retain only the evaluated element when requested; otherwise remove every initial debug element.
	debugElements.forEach(element => {
		if (element !== first || !settings.keepConfigurations) {
			element.remove();
		}
	});

	// Return the saved values for later runtime consumers rather than reading the elements again.
	return settings;
}
