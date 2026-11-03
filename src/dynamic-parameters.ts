import type { Diagnostics } from './diagnostics';

/** A substituted attribute retained for later configuration handling, independently of subsequent DOM attribute changes. */
export interface DynamicAttributeRecord {
	readonly element: Element;
	/** Attribute name as reported by the browser. */
	readonly attributeName: string;
	/** Original value before dynamic substitution. */
	readonly rawValue: string;
	/** Value produced by this substitution pass. */
	readonly resolvedValue: string;
}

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
 * Retains authored attributes for later configuration processing.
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
 * @returns Undefined without wic-dynamic; otherwise records for attributes containing @, possibly an empty array.
 * The caller prevents repeated processing across an initialization operation and owns later configuration cleanup.
 */
export function substituteOrdinaryDynamicAttributes(
	element: Element,
	scopeIds: readonly string[],
	diagnostics: Diagnostics,
): DynamicAttributeRecord[] | undefined {
	// Read the opt-in list once so rewriting a listed attribute cannot change which names this pass visits.
	const configuredNames = element.getAttribute('wic-dynamic');
	if (configuredNames === null) return undefined;
	const records: DynamicAttributeRecord[] = [];
	const processedAttributes = new Set<Attr>();

	// Resolve names through the browser and deduplicate actual nodes, including differently cased HTML names.
	for (const entry of configuredNames.split(';')) {
		const name = entry.trim();
		if (name === '') continue;
		const attribute = element.getAttributeNode(name);
		if (!attribute || processedAttributes.has(attribute)) continue;

		// Values without dynamic runs need neither substitution nor a retained record.
		const rawValue = attribute.value;
		if (!rawValue.includes('@')) continue;
		processedAttributes.add(attribute);

		// Diagnostic payloads are constructed only when an error occurs.
		const resolvedValue = substituteDynamicValue(rawValue, scopeIds, element, attribute.name, diagnostics);

		// Update only the opted-in value and retain both strings for later parsing and diagnostics.
		if (resolvedValue !== rawValue) attribute.value = resolvedValue;
		records.push({ element, attributeName: attribute.name, rawValue, resolvedValue });
	}

	// Unlisted attributes, element content and the directive itself remain available to later processing.
	return records;
}

/**
 * Resolves dynamic IDs and supported WIC configuration values on one expanded template instance.
 * Configuration attributes remain available for later parsing and cleanup.
 *
 * @param element Caller-selected HTML template instance whose defaults and presence metadata are already prepared.
 * @param scopeIds Resolved ancestor scope IDs, nearest first, excluding the instance itself.
 * @param diagnostics Shared reporting service for missing scope depth in instance attributes.
 * @returns Records for attributes containing @, or undefined when no supported attribute contains a dynamic run.
 * The caller prevents repeated processing across an initialization operation.
 */
export function substituteInstanceDynamicAttributes(
	element: Element,
	scopeIds: readonly string[],
	diagnostics: Diagnostics,
): DynamicAttributeRecord[] | undefined {
	// Defer result allocation until a supported attribute actually needs dynamic substitution.
	let records: DynamicAttributeRecord[] | undefined;
	for (const name of INSTANCE_DYNAMIC_ATTRIBUTE_NAMES) {
		// Leave absent and plain values untouched for the later configuration parser.
		const attribute = element.getAttributeNode(name);
		if (!attribute) continue;
		const rawValue = attribute.value;
		if (!rawValue.includes('@')) continue;

		// Resolve the ID before other values, constructing diagnostic payloads only when errors occur.
		const resolvedValue = substituteDynamicValue(rawValue, scopeIds, element, attribute.name, diagnostics);
		if (resolvedValue !== rawValue) attribute.value = resolvedValue;

		// Retain the original string independently of later DOM edits without changing presence metadata.
		(records ??= []).push({ element, attributeName: attribute.name, rawValue, resolvedValue });
	}
	return records;
}

/** Resolves one existing dynamic attribute for a provided element, allocating a record only when needed. */
function substituteProvidedAttribute(
	element: Element,
	attribute: Attr | null,
	scopeIds: readonly string[],
	diagnostics: Diagnostics,
): DynamicAttributeRecord | undefined {
	// Missing and plain attributes have nothing to substitute or retain.
	if (!attribute) return undefined;
	const rawValue = attribute.value;
	if (!rawValue.includes('@')) return undefined;

	// Preserve raw context while the shared core reports any missing scope against the actual element.
	const resolvedValue = substituteDynamicValue(rawValue, scopeIds, element, attribute.name, diagnostics);
	if (resolvedValue !== rawValue) attribute.value = resolvedValue;
	return { element, attributeName: attribute.name, rawValue, resolvedValue };
}

/**
 * Resolves dynamic IDs and supported configuration values on one recognized WIC-provided HTML element.
 * Clipboard configuration values are recognized by their expression-, selected-, exclusive- and colors- prefixes.
 * Attributes with WIC-defined value sets, the cloner limit, and wic-debug do not participate in substitution.
 *
 * @param element WIC-provided HTML element whose configured values should be substituted before later parsing.
 * @param scopeIds Resolved ancestor scope IDs, nearest first, excluding the element itself.
 * @param diagnostics Shared reporting service for missing scope depth in provided-element attributes.
 * @returns Records for attributes containing @, or undefined for unrecognized elements or no dynamic values.
 * The caller prevents repeated processing across an initialization operation and owns later configuration cleanup.
 */
export function substituteProvidedDynamicAttributes(
	element: Element,
	scopeIds: readonly string[],
	diagnostics: Diagnostics,
): DynamicAttributeRecord[] | undefined {
	// Recognize only defined WIC elements and keep result allocation conditional on actual dynamic values.
	if (element.namespaceURI !== 'http://www.w3.org/1999/xhtml') return undefined;
	const names = PROVIDED_DYNAMIC_ATTRIBUTE_NAMES.get(element.localName);
	if (!names) return undefined;
	let records: DynamicAttributeRecord[] | undefined;

	// Process fixed configuration names with the ID first, retaining all attributes for later parsing.
	for (const name of names) {
		const record = substituteProvidedAttribute(element, element.getAttributeNode(name), scopeIds, diagnostics);
		if (record) (records ??= []).push(record);
	}

	// Clipboard configurations use authored suffixes, so select their values by the required prefixes.
	if (element.localName === 'wic-clipboard') {
		for (const attribute of element.attributes) {
			const name = attribute.name;
			if (!name.startsWith('expression-') && !name.startsWith('selected-')
				&& !name.startsWith('exclusive-') && !name.startsWith('colors-')) continue;
			const record = substituteProvidedAttribute(element, attribute, scopeIds, diagnostics);
			if (record) (records ??= []).push(record);
		}
	}
	return records;
}
