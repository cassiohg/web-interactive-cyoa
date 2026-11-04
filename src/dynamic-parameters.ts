import type { Diagnostics } from './diagnostics';
import { HTML_NAMESPACE_URI } from './constants';

/** Resolve instance IDs first so later configuration diagnostics use the resolved identity. */
const INSTANCE_DYNAMIC_ATTRIBUTE_NAMES = [
	'id', 'selected', 'exclusive', 'colors',
	'selectable', 'lock', 'force-select', 'freeze', 'hide',
] as const;

/** Supported dynamic attribute names, with IDs first. */
const PROVIDED_DYNAMIC_ATTRIBUTE_NAMES = new Map<string, readonly string[]>([
	['wic-clipboard', ['id']],
	['wic-counter', ['id', 'expression', 'colors']],
	['wic-cloner', ['id', 'location', 'template']],
	['wic-cloner-remover', ['id', 'for']],
	['wic-summary', ['id', 'selector']],
	['wic-reset', ['id']],
]);

/**
 * Recognizes provided HTML elements whose configuration is processed after initial debug handling.
 * @param element Element classified during document or subtree preparation.
 * @returns Whether the element is a supported provided element other than wic-debug.
 */
export function isProvidedConfigurationElement(element: Element): boolean {
	return element.namespaceURI === HTML_NAMESPACE_URI
		&& PROVIDED_DYNAMIC_ATTRIBUTE_NAMES.has(element.localName);
}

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
 * Recognizes an element's scope setting, ensures it has an ID and reports ignored non-empty scope values.
 * The caller resolves any supported dynamic ID and saves the final scope identity before applying directive cleanup.
 *
 * @param element Element whose own scope attribute should be inspected.
 * @param allocateId Shared allocator that preserves authored IDs, including empty values.
 * @param diagnostics Shared reporting service for ignored scope values.
 * @returns The existing or assigned scope ID, or undefined when scope is absent.
 * The caller resolves any supported dynamic ID before using this scope for descendants.
 */
export function prepareScope(
	element: Element,
	allocateId: (element: Element) => string,
	diagnostics: Diagnostics,
): string | undefined {
	// Attribute presence establishes a scope; unrelated elements need no ID or diagnostics.
	const scopeValue = element.getAttribute('scope');
	if (scopeValue === null) return undefined;

	// Ensure scopes have IDs for descendant prefixes while preserving authored IDs through the shared allocator.
	const scopeId = allocateId(element);
	if (scopeValue !== '') {
		// Report the original ignored value, including whitespace, without changing the authored attribute.
		diagnostics.warn({
			source: element,
			attributeName: 'scope',
			attributeValue: scopeValue,
			reason: 'The scope attribute ignores its value.',
		});
	}

	// Return the current identity; ancestor traversal and dynamic substitution belong to the caller.
	return scopeId;
}

/**
 * Resolves the existing attributes named by an ordinary HTML element's semicolon-separated wic-dynamic list.
 * Trims list entries and processes each matching attribute containing @ once, including aliases resolved by browser lookup.
 *
 * @param element Ordinary HTML element selected by the caller, excluding WIC-provided elements and instances.
 * @param scopeIds Resolved ancestor scope IDs, nearest first, excluding the element itself.
 * @param diagnostics Shared reporting service for missing scope depth in listed attributes.
 * @returns Whether wic-dynamic is present, identifying a processed directive for the caller's immediate cleanup.
 * The caller prevents repeated processing across initialization and applies the saved keepConfigurations setting.
 */
export function substituteOrdinaryDynamicAttributes(
	element: Element,
	scopeIds: readonly string[],
	diagnostics: Diagnostics,
): boolean {
	// Read the opt-in list once so rewriting a listed attribute cannot change which names this pass visits.
	const configuredNames = element.getAttribute('wic-dynamic');
	if (configuredNames === null) return false;
	const processedAttributes = new Set<Attr>();

	// Resolve names through the browser and deduplicate actual nodes, including differently cased HTML names.
	for (const entry of configuredNames.split(';')) {
		const name = entry.trim();
		if (name === '') continue;
		const attribute = element.getAttributeNode(name);
		if (!attribute || processedAttributes.has(attribute)) continue;

		// Values without dynamic runs need no substitution.
		const rawValue = attribute.value;
		if (!rawValue.includes('@')) continue;
		processedAttributes.add(attribute);

		// Diagnostic payloads are constructed only when an error occurs.
		const resolvedValue = substituteDynamicValue(rawValue, scopeIds, element, attribute.name, diagnostics);

		// Ordinary values have no later WIC parser; immediate diagnostics already received the original string.
		if (resolvedValue !== rawValue) attribute.value = resolvedValue;
	}

	// This helper leaves unlisted attributes and content untouched; the caller removes or retains the processed directive.
	return true;
}

/** Resolves one WIC attribute and indexes its original value directly, allocating the lookup only when needed. */
function substituteConfigurationAttribute(
	element: Element,
	attribute: Attr,
	scopeIds: readonly string[],
	diagnostics: Diagnostics,
	originalValues: Map<string, string> | undefined,
): Map<string, string> | undefined {
	// Present attributes without dynamic runs require no substitution or original-value entry.
	const rawValue = attribute.value;
	if (!rawValue.includes('@')) return originalValues;

	// Preserve authored strings for later configuration diagnostics before replacing the DOM value.
	(originalValues ??= new Map()).set(attribute.name, rawValue);
	const resolvedValue = substituteDynamicValue(rawValue, scopeIds, element, attribute.name, diagnostics);
	if (resolvedValue !== rawValue) attribute.value = resolvedValue;
	return originalValues;
}

/**
 * Resolves dynamic IDs and supported WIC configuration values on one expanded template instance.
 * Configuration attributes remain available for later parsing and cleanup.
 *
 * @param element Caller-selected HTML template instance whose defaults and presence metadata are already prepared.
 * @param scopeIds Resolved ancestor scope IDs, nearest first, excluding the instance itself.
 * @param diagnostics Shared reporting service for missing scope depth in instance attributes.
 * @returns Original values indexed by attribute name, or undefined when no supported attribute contains a dynamic run.
 * The caller prevents repeated processing across an initialization operation.
 */
export function substituteInstanceDynamicAttributes(
	element: Element,
	scopeIds: readonly string[],
	diagnostics: Diagnostics,
): ReadonlyMap<string, string> | undefined {
	// Resolve IDs first and index original values as each supported dynamic attribute is discovered.
	let originalValues: Map<string, string> | undefined;
	for (const name of INSTANCE_DYNAMIC_ATTRIBUTE_NAMES) {
		const attribute = element.getAttributeNode(name);
		if (!attribute) continue;
		originalValues = substituteConfigurationAttribute(element, attribute, scopeIds, diagnostics, originalValues);
	}
	return originalValues;
}

/**
 * Resolves dynamic IDs and supported configuration values on one recognized WIC-provided HTML element.
 * Clipboard configuration values are recognized by their expression-, selected-, exclusive- and colors- prefixes.
 * Attributes with WIC-defined value sets, the cloner limit, and wic-debug do not participate in substitution.
 *
 * @param element WIC-provided HTML element whose configured values should be substituted before later parsing.
 * @param scopeIds Resolved ancestor scope IDs, nearest first, excluding the element itself.
 * @param diagnostics Shared reporting service for missing scope depth in provided-element attributes.
 * @returns Original values indexed by attribute name, or undefined for unrecognized elements or no dynamic values.
 * The caller prevents repeated processing across an initialization operation and owns later configuration cleanup.
 */
export function substituteProvidedDynamicAttributes(
	element: Element,
	scopeIds: readonly string[],
	diagnostics: Diagnostics,
): ReadonlyMap<string, string> | undefined {
	// Recognize only defined WIC elements and allocate original-value storage only for dynamic attributes.
	if (element.namespaceURI !== HTML_NAMESPACE_URI) return undefined;
	const names = PROVIDED_DYNAMIC_ATTRIBUTE_NAMES.get(element.localName);
	if (!names) return undefined;
	let originalValues: Map<string, string> | undefined;

	// Process fixed configuration names with the ID first, retaining all attributes for later parsing.
	for (const name of names) {
		const attribute = element.getAttributeNode(name);
		if (!attribute) continue;
		originalValues = substituteConfigurationAttribute(element, attribute, scopeIds, diagnostics, originalValues);
	}

	// Clipboard configurations use authored suffixes, so select their values by the required prefixes.
	if (element.localName === 'wic-clipboard') {
		for (const attribute of element.attributes) {
			const name = attribute.name;
			if (!name.startsWith('expression-') && !name.startsWith('selected-')
				&& !name.startsWith('exclusive-') && !name.startsWith('colors-')) continue;
			originalValues = substituteConfigurationAttribute(element, attribute, scopeIds, diagnostics, originalValues);
		}
	}
	return originalValues;
}
