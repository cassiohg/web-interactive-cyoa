/** Saved element and optional attribute context retained independently of later DOM changes. */
export interface ConfigurationSource {
	readonly elementId: string;
	/** Local tag name of the element identified by elementId. */
	readonly elementTagName: string;
	/** Present when the error or warning originates in an attribute. */
	readonly attributeName?: string;
	/** Present with attributeName; null means missing, while an authored empty value remains an empty string. */
	readonly attributeValue?: string | null;
}

/** A detected problem paired with its saved source and any available details. */
export interface ConfigurationDiagnostic {
	readonly source: ConfigurationSource;
	readonly reason: string;
	readonly offendingPart?: string;
	readonly details?: unknown;
}

/** Internal reporting operations shared by configuration and reactive features. */
export interface Diagnostics {
	/**
	 * Reports a configuration error independently of debug settings.
	 * @param diagnostic Saved source, reason, and optional details supplied by the detecting feature.
	 */
	error(diagnostic: ConfigurationDiagnostic): void;
	/**
	 * Reports a configuration warning independently of debug settings.
	 * @param diagnostic Saved source, reason, and optional details supplied by the detecting feature.
	 */
	warn(diagnostic: ConfigurationDiagnostic): void;
	/**
	 * Reports an instance state change when the saved setting enables it.
	 * @param instanceId Saved ID of the instance whose state changed.
	 * @param state Name of the changed state.
	 * @param value New boolean state value.
	 */
	stateChange(instanceId: string, state: string, value: boolean): void;
}

/**
 * Creates reporting functions using one runtime's saved state-change setting.
 * Callers retain source values and own error detection and recovery.
 *
 * @param stateChangeEnabled Whether the evaluated initial debug setting enables state-change messages.
 * @returns Reporting functions that use saved context without reading or modifying the DOM.
 */
export function createDiagnostics(stateChangeEnabled: boolean): Diagnostics {
	// Retain the setting with the reporting functions for this runtime's lifetime.
	return {
		error(diagnostic) {
			// Emit every detected error and preserve supplied values without serialization.
			console.error('[WIC] Configuration error:', diagnostic);
		},
		warn(diagnostic) {
			// Required warnings remain visible regardless of optional debug logging.
			console.warn('[WIC] Configuration warning:', diagnostic);
		},
		stateChange(instanceId, state, value) {
			// Apply only the captured setting, without consulting debug elements again.
			if (!stateChangeEnabled) return

			// Include the instance, changed state, and new value in the optional message.
			console.log('[WIC] State change:', { instanceId, state, value });
		},
	};
}
