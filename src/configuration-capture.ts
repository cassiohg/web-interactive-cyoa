import type { CapturedAttributes, ConfigurationKind } from './configuration-data';

type AttributeDefinition = readonly [name: string, kind?: ConfigurationKind];

const INSTANCE_ATTRIBUTES: readonly AttributeDefinition[] = [
	['id'],
	['selectable', 'expression'],
	['lock', 'expression'],
	['force-select', 'expression'],
	['freeze', 'expression'],
	['hide', 'expression'],
	['selected', 'contributions'],
	['exclusive', 'groups'],
	['colors', 'colors'],
];

/** Fixed provided-element settings include control values even though their validation is not implemented yet. */
const PROVIDED_ATTRIBUTES = new Map<string, readonly AttributeDefinition[]>([
	['wic-clipboard', [['id']]],
	['wic-counter', [['id'], ['expression', 'expression'], ['colors', 'colors']]],
	['wic-cloner', [['id'], ['location'], ['template'], ['limit'], ['mode'], ['order']]],
	['wic-cloner-remover', [['id'], ['for'], ['order']]],
	['wic-summary', [['id'], ['selector']]],
	['wic-reset', [['id']]],
]);

/** Reads one prepared value while preserving substitution's original complete value when available. */
function captureAttribute(
	source: Element,
	attributeName: string,
	kind: ConfigurationKind | undefined,
	originalValues: ReadonlyMap<string, string> | undefined,
	attributes: CapturedAttributes,
): void {
	// Capture strings before later processing changes attributes, while keeping the actual source element by reference.
	const resolvedValue = source.getAttribute(attributeName);
	if (resolvedValue === null) return;
	attributes.set(attributeName, {
		kind,
		originalValue: originalValues?.get(attributeName) ?? resolvedValue,
		resolvedValue,
	});
}

/** Classifies clipboard attributes by the prefixes that define their configuration formats. */
function clipboardKind(attributeName: string): ConfigurationKind | undefined {
	if (attributeName.startsWith('expression-')) return 'expression';
	if (attributeName.startsWith('selected-')) return 'contributions';
	if (attributeName.startsWith('exclusive-')) return 'groups';
	if (attributeName.startsWith('colors-')) return 'colors';
	return undefined;
}

/**
 * Saves one prepared owner's present supported attributes directly into its element's processing map.
 * The preparation traversal calls this after substitution and before configuration cleanup or child traversal.
 * Subsequent operations use this same map rather than rereading or reconstructing attribute values.
 *
 * @param source Actual instance or recognized provided element selected by the preparation traversal.
 * @param attributes Attribute map already associated with source in the preparation result.
 * @param originalValues Sparse originals returned by this element's dynamic substitution.
 * @param instance Whether the traversal expanded source from a saved template.
 * @returns Nothing; captured identities and configuration remain in the supplied attribute map.
 */
export function captureConfiguration(
	source: Element,
	attributes: CapturedAttributes,
	originalValues: ReadonlyMap<string, string> | undefined,
	instance: boolean,
): void {
	// Save present identity and configuration values; missing attributes have no entry, while empty values remain.
	const definitions = instance ? INSTANCE_ATTRIBUTES : PROVIDED_ATTRIBUTES.get(source.localName)!;
	for (const [name, kind] of definitions) {
		captureAttribute(source, name, kind, originalValues, attributes);
	}

	// Clipboard suffixes are designer supplied, so classify the existing prefixed attributes on this owner.
	if (!instance && source.localName === 'wic-clipboard') {
		for (const attribute of source.attributes) {
			const kind = clipboardKind(attribute.name);
			if (kind) captureAttribute(source, attribute.name, kind, originalValues, attributes);
		}
	}
}
