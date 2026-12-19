import type { WicElementConfiguration } from './configuration-data';

/** A detected problem paired with its actual source element and captured attribute context. */
export interface ConfigurationDiagnostic {
	/** Element retained by reference, including after edits or removal from the document. */
	readonly source: Element;
	/** Present when the error or warning originates in an attribute. */
	readonly attributeName?: string;
	/** Present with attributeName; null means missing, while an authored empty value remains an empty string. */
	readonly attributeValue?: string | null;
	readonly reason: string;
	readonly offendingPart?: string;
	readonly details?: unknown;
}

/**
 * Identifies an operation and its receiver in Solid diagnostics.
 * @param configuration The element and its saved ID.
 * @param operation The operation being named.
 * @returns The operation and the receiver's saved ID or element tag.
 */
export function debugName(configuration: WicElementConfiguration, operation: string): string {
	const receiver = configuration.id ? `#${configuration.id}` : `<${configuration.element.localName}>`;
	return `${operation} (${receiver})`;
}

let stateChangeEnabled = false;

/**
 * Applies the saved state-change setting during runtime startup.
 * @param enabled Whether the initial debug settings enable state-change messages.
 */
export function setStateChangeLogging(enabled: boolean): void {
	stateChangeEnabled = enabled;
}

/**
 * Shared reporting operations for configuration and reactive features.
 * Callers retain source elements and original attribute values and own detection and recovery.
 */
export const diagnostics = {
	/**
	 * Reports a configuration error independently of debug settings.
	 * @param diagnostic Source element, captured attribute context, reason and optional details supplied by the feature.
	 */
	error(diagnostic: ConfigurationDiagnostic): void {
		// Keep the diagnostic inspectable and make its reason readable in the console text.
		console.error('[WIC] Configuration error:', diagnostic, diagnostic.reason);
	},
	/**
	 * Reports a configuration warning independently of debug settings.
	 * @param diagnostic Source element, captured attribute context, reason and optional details supplied by the feature.
	 */
	warn(diagnostic: ConfigurationDiagnostic): void {
		// Required warnings remain visible regardless of optional debug logging.
		console.warn('[WIC] Configuration warning:', diagnostic);
	},
	/**
	 * Reports an instance state change when the saved setting enables it.
	 * @param instanceId Saved ID to report when the source element is unavailable.
	 * @param state Name of the changed state.
	 * @param value New boolean state value.
	 * @param source The actual instance element.
	 */
	stateChange(instanceId: string, state: string, value: boolean, source?: Element): void {
		// Apply only the captured setting, without consulting debug elements again.
		if (!stateChangeEnabled) return;

		// Use the source element to identify the instance when the caller supplies it.
		console.log('[WIC] State change:', source ? { source, state, value } : { instanceId, state, value });
	},
	/**
	 * Reports an applied limit, bound, contribution, generation or increment state change under the saved debug setting.
	 * @param configuration Saved configuration of the element whose value changed.
	 * @param state Name of the changed value.
	 * @param value Applied value, including an uncapped limit or an absent contribution.
	 * @param label Counter or tally label, when reporting a contribution.
	 * @param result Number whose occurrence count changed, when reporting a tally contribution.
	 */
	providedStateChange(
		configuration: WicElementConfiguration,
		state: 'limit' | 'reroll-limit' | 'min' | 'max' | 'contribution' | 'tally' | 'generation' | 'count' | 'locked' | 'frozen',
		value: number | boolean | null | undefined, label?: string, result?: number,
	): void {
		if (!stateChangeEnabled) return;
		console.log('[WIC] State change:', {
			source: configuration.element, state, value,
			...(label !== undefined && { label }), ...(result !== undefined && { number: result }),
		});
	},
};
