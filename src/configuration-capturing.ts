import {
	clipboardConfigurationKind,
	INSTANCE_ATTRIBUTES,
	PROVIDED_ATTRIBUTES,
	type CapturedAttribute,
	type CapturedAttributes,
	type ConfigurationKind,
} from './configuration-data';
import { substituteScopeValue, type ScopeContext } from './configuration-scopes';
import { diagnostics } from './diagnostics';
import { validateControlSettings, type PreparedControl } from './provided-elements-references-validation';
import type { SavedTemplate } from './template-discovery';

/** Captures one present attribute in the owner's saved attribute map. */
function captureConfigurationAttribute(
	element: Element,
	source: Attr,
	kind: ConfigurationKind | undefined,
	dynamic: boolean,
	scope: ScopeContext,
	attributes: CapturedAttributes,
): void {
	// Preserve the original before substitution so diagnostics and capture never need a temporary lookup or DOM reread.
	const originalValue = source.value;
	const resolvedValue = !kind && dynamic && originalValue.includes('@')
		? substituteScopeValue(originalValue, scope, element, source.name)
		: originalValue;
	if (resolvedValue !== originalValue) source.value = resolvedValue;
	const inherited = attributes.get(source.name);
	const attribute: CapturedAttribute = inherited?.originalValue === originalValue
		? inherited : { kind, originalValue, resolvedValue };
	attributes.set(source.name, attribute);
}

/**
 * Captures supported attributes after an instance's defaults and saved presence flags have been prepared.
 * @param element Expanded instance whose defaults and saved presence flags are already prepared.
 * @param scope Linked ancestor context excluding this instance.
 * @param attributes Existing attribute map in the instance's preparation record.
 * @returns The function stores captured attributes in the instance's registered attribute map and returns void.
 */
export function captureInstanceConfiguration(
	element: Element,
	scope: ScopeContext,
	attributes: CapturedAttributes,
): void {
	// Definitions put the ID first, independently of authored attribute order, and omit unsupported attributes.
	for (const [name, kind, dynamic] of INSTANCE_ATTRIBUTES) {
		const source = element.getAttributeNode(name);
		if (source) captureConfigurationAttribute(element, source, kind, dynamic, scope, attributes);
	}
}

/**
 * Registers a provided element, captures its supported values, and validates settings that need no document lookup.
 * @param element Recognized provided HTML element selected by traversal.
 * @param scope Linked ancestor context excluding this element.
 * @param providedElements Current batch's provided-element collection, populated before attribute processing.
 * @param templates Saved definitions from initial template discovery.
 * @returns Effective settings for a cloner, remover or summary. Every provided element keeps its captured attribute map.
 */
export function processProvidedConfiguration(
	element: Element,
	scope: ScopeContext,
	providedElements: Map<Element, CapturedAttributes>,
	templates: ReadonlyMap<string, SavedTemplate>,
): PreparedControl | undefined {
	// Register the owner's storage before processing its fixed attributes, starting with the ID.
	const attributes: CapturedAttributes = new Map();
	providedElements.set(element, attributes);
	for (const [name, kind, dynamic, required] of PROVIDED_ATTRIBUTES[element.localName]!) {
		const source = element.getAttributeNode(name);
		if (!source) {
			if (required) {
				diagnostics.error({
					source: element,
					attributeName: name,
					attributeValue: null,
					reason: `The ${element.localName} element requires the ${name} attribute.`,
				});
			}
			continue;
		}
		captureConfigurationAttribute(element, source, kind, dynamic, scope, attributes);
	}

	// Clipboard suffixes are authored names; process each recognized attribute in place after the fixed ID.
	if (element.localName === 'wic-clipboard') {
		for (const source of element.attributes) {
			const kind = clipboardConfigurationKind(source.name);
			if (kind) captureConfigurationAttribute(element, source, kind, true, scope, attributes);
		}
	}
	return validateControlSettings(element, attributes, templates);
}

/**
 * Substitutes existing attributes opted in by an ordinary HTML element's wic-dynamic list.
 * @param element Ordinary HTML element selected by traversal, excluding instances and WIC-provided elements.
 * @param scope Linked ancestor context excluding this element.
 * @returns Whether wic-dynamic is present, identifying a directive for later cleanup in this visit.
 */
export function processOrdinaryAttributes(element: Element, scope: ScopeContext): boolean {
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
		const resolvedValue = substituteScopeValue(originalValue, scope, element, attribute.name);
		if (resolvedValue !== originalValue) attribute.value = resolvedValue;
	}
	return true;
}
