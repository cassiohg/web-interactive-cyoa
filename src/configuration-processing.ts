import {
	clipboardConfigurationKind,
	INSTANCE_ATTRIBUTES,
	PROVIDED_ATTRIBUTES,
	type CapturedAttribute,
	type CapturedAttributes,
	type ConfigurationKind,
} from './configuration-data';
import { extractConfigurationAttribute } from './configuration-extraction';
import { parseConfigurationAttributeExpressions } from './configuration-parsing';
import type { Diagnostics } from './diagnostics';

/**
 * Substitutes consecutive @ runs using already-resolved ancestor scope IDs without modifying the DOM.
 * Each run selects one ancestor by depth; inserted prefixes are not processed again.
 *
 * @param value Original attribute value whose other characters remain unchanged.
 * @param scopeIds Resolved ancestor scope IDs, nearest first, excluding the element itself.
 * @param element Source element retained in missing-scope diagnostics.
 * @param attributeName Attribute containing value, used only in diagnostics.
 * @param diagnostics Shared reporting service for references beyond the available scope depth.
 * @returns The resolved value, using __ for each run whose requested ancestor is missing.
 */
export function substituteDynamicValue(
	value: string,
	scopeIds: readonly string[],
	element: Element,
	attributeName: string,
	diagnostics: Diagnostics,
): string {
	// Match each original run once, leaving surrounding text and substituted prefixes untouched.
	return value.replace(/@+/g, run => {
		// A run's length chooses its ancestor; an empty existing ID is distinct from a missing scope.
		let scopeId = scopeIds[run.length - 1];
		if (scopeId === undefined) {
			diagnostics.error({
				source: element,
				attributeName,
				attributeValue: value,
				reason: 'Dynamic parameter scope depth exceeds the available ancestor scopes.',
				offendingPart: run,
				details: { requestedDepth: run.length, availableDepth: scopeIds.length },
			});
			scopeId = '';
		}

		// Normalize only the prefix, retaining the separator even when the scope ID is empty.
		return `${scopeId.replaceAll('-', '_')}__`;
	});
}

/**
 * Creates the configuration entry point shared by every visit in a reusable preparation operation.
 * Each path completes an attribute's local processing before selecting the next attribute.
 * @param diagnostics Existing reporting service for dynamic-substitution, extraction and parsing failures.
 * @returns Three attribute-processing paths for instances, provided elements and ordinary HTML.
 */
export function createConfigurationProcessor(diagnostics: Diagnostics) {
	/** Reads and processes one present attribute directly into the owner's permanent storage. */
	function processConfigurationAttribute(
		element: Element,
		source: Attr,
		kind: ConfigurationKind | undefined,
		dynamic: boolean,
		scopeIds: readonly string[],
		attributes: CapturedAttributes,
	): void {
		// Preserve the original before substitution so diagnostics and capture never need a temporary lookup or DOM reread.
		const originalValue = source.value;
		const resolvedValue = dynamic && originalValue.includes('@')
			? substituteDynamicValue(originalValue, scopeIds, element, source.name, diagnostics)
			: originalValue;
		if (resolvedValue !== originalValue) source.value = resolvedValue;
		const attribute: CapturedAttribute = { kind, originalValue, resolvedValue };
		attributes.set(source.name, attribute);

		// Finish this attribute's processing before advancing the caller's loop.
		extractConfigurationAttribute(element, source.name, attribute, diagnostics);
		parseConfigurationAttributeExpressions(element, source.name, attribute, diagnostics);
	}

	/**
	 * Processes supported attributes after an instance's defaults and saved presence flags have been prepared.
	 * @param element Expanded instance whose defaults and saved presence flags are already prepared.
	 * @param scopeIds Resolved ancestor scopes, nearest first and excluding this instance.
	 * @param attributes Existing attribute map in the instance's preparation record.
	 * @returns Nothing; processed attributes remain in the instance's registered attribute map.
	 */
	function processInstanceConfiguration(
		element: Element,
		scopeIds: readonly string[],
		attributes: CapturedAttributes,
	): void {
		// Definitions put the ID first, independently of authored attribute order, and omit unsupported attributes.
		for (const [name, kind, dynamic] of INSTANCE_ATTRIBUTES) {
			const source = element.getAttributeNode(name);
			if (source) processConfigurationAttribute(element, source, kind, dynamic, scopeIds, attributes);
		}
	}

	/**
	 * Registers and processes a recognized provided element using its supported formats and substitution permissions.
	 * @param element Recognized provided HTML element selected by traversal.
	 * @param scopeIds Resolved ancestor scopes, nearest first and excluding this element.
	 * @param providedElements Current batch's provided-element collection, populated before attribute processing.
	 * @returns Nothing; the attribute map remains in providedElements, even when no supported attributes exist.
	 */
	function processProvidedConfiguration(
		element: Element,
		scopeIds: readonly string[],
		providedElements: Map<Element, CapturedAttributes>,
	): void {
		// Register the owner's storage before processing its fixed attributes, starting with the ID.
		const attributes: CapturedAttributes = new Map();
		providedElements.set(element, attributes);
		for (const [name, kind, dynamic] of PROVIDED_ATTRIBUTES.get(element.localName)!) {
			const source = element.getAttributeNode(name);
			if (!source) continue;
			processConfigurationAttribute(element, source, kind, dynamic, scopeIds, attributes);
		}

		// Clipboard suffixes are authored names; process each recognized attribute in place after the fixed ID.
		if (element.localName === 'wic-clipboard') {
			for (const source of element.attributes) {
				const kind = clipboardConfigurationKind(source.name);
				if (kind) processConfigurationAttribute(element, source, kind, true, scopeIds, attributes);
			}
		}
	}

	/**
	 * Substitutes existing attributes opted in by an ordinary HTML element's wic-dynamic list.
	 * @param element Ordinary HTML element selected by traversal, excluding instances and WIC-provided elements.
	 * @param scopeIds Resolved ancestor scopes, nearest first and excluding this element.
	 * @returns Whether wic-dynamic is present, identifying a directive for later cleanup in this visit.
	 */
	function processOrdinaryAttributes(element: Element, scopeIds: readonly string[]): boolean {
		// Snapshot the directive so substituting a listed attribute cannot alter this loop's selected names.
		const configuredNames = element.getAttribute('wic-dynamic');
		if (configuredNames === null) return false;
		const processedAttributes = new Set<Attr>();

		// Browser lookup resolves aliases; deduplication prevents inserted literal @ characters from being substituted again.
		for (const entry of configuredNames.split(';')) {
			const name = entry.trim();
			if (name === '') continue;
			const attribute = element.getAttributeNode(name);
			if (!attribute || processedAttributes.has(attribute)) continue;
			const originalValue = attribute.value;
			if (!originalValue.includes('@')) continue;
			processedAttributes.add(attribute);

			// Ordinary attributes need no saved configuration record or expression parser.
			const resolvedValue = substituteDynamicValue(originalValue, scopeIds, element, attribute.name, diagnostics);
			if (resolvedValue !== originalValue) attribute.value = resolvedValue;
		}
		return true;
	}

	return {
		processInstanceConfiguration,
		processProvidedConfiguration,
		processOrdinaryAttributes,
	};
}
