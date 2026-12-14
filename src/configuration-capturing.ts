import {
	clipboardConfigurationKind,
	INSTANCE_ATTRIBUTES,
	PROVIDED_ATTRIBUTES,
	type CapturedAttribute,
	type CapturedAttributes,
	type ConfigurationKind,
	type WicElementConfiguration,
} from './configuration-data';
import { discardBareAttributeValue } from './bare-attributes';
import { collectConfigurationIndexDepths } from './configuration-reading';
import { readClonerRemoverSettings, readClonerSettings } from './cloning';
import {
	collectIndexDepths, DEFAULT_DYNAMIC_PARAMETERS, substituteParameterValue, type DynamicParameters, type ScopeContext,
} from './configuration-scopes';
import { diagnostics } from './diagnostics';
import type { IncrementConfiguration } from './increments';
import { readPickerSettings } from './picker';
import { readRollSettings, type RollConfiguration } from './rolls';
import type { SavedTemplate } from './template-discovery';
import type { WicElementWithTargets } from './wic-elements-with-targets';

interface ParameterCapture {
	readonly parameters: DynamicParameters;
	readonly indexDepths?: Set<number>;
}

const DEFAULT_CAPTURE: ParameterCapture = { parameters: DEFAULT_DYNAMIC_PARAMETERS };

/** Captures one present attribute in the element's saved attribute map. */
function captureConfigurationAttribute(
	element: Element,
	source: Attr,
	kind: ConfigurationKind | undefined,
	dynamic: boolean,
	scope: ScopeContext,
	attributes: CapturedAttributes,
	capture = DEFAULT_CAPTURE,
): void {
	// Preserve the original before substitution so diagnostics and capture never need a temporary lookup or DOM reread.
	const originalValue = source.value;
	const { parameters, indexDepths } = capture;
	if (dynamic && indexDepths) {
		if (kind) collectConfigurationIndexDepths(originalValue, parameters, indexDepths);
		else collectIndexDepths(originalValue, parameters, indexDepths);
	}
	const resolvedValue = !kind && dynamic
		? substituteParameterValue(originalValue, scope, element, source.name, originalValue, parameters)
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
 * @param capture Document substitution strings and index depths used by the element's own attributes.
 * @returns The function stores captured attributes in the instance's registered attribute map and returns void.
 */
export function captureInstanceConfiguration(
	element: Element,
	scope: ScopeContext,
	attributes: CapturedAttributes,
	capture = DEFAULT_CAPTURE,
): void {
	// Definitions put the ID first, independently of authored attribute order, and omit unsupported attributes.
	for (const [name, kind, dynamic] of INSTANCE_ATTRIBUTES) {
		const source = element.getAttributeNode(name);
		if (source) captureConfigurationAttribute(element, source, kind, dynamic, scope, attributes, capture);
	}
}

/**
 * Captures a provided element's supported values and validates settings that need no document lookup.
 * @param element Recognized provided HTML element selected by traversal.
 * @param scope Linked ancestor context excluding this element.
 * @param templates Saved definitions from initial template discovery.
 * @param capture Document substitution strings and index depths used by the element's own attributes.
 * @returns The captured configuration and any validated settings and target fields for this element.
 */
export function processProvidedConfiguration(
	element: Element,
	scope: ScopeContext,
	templates: ReadonlyMap<string, SavedTemplate>,
	capture = DEFAULT_CAPTURE,
): WicElementWithTargets | IncrementConfiguration | RollConfiguration |
	(WicElementConfiguration & { readonly kind: 'provided' }) {
	// Process fixed attributes in definition order, starting with the ID.
	const attributes: CapturedAttributes = new Map();
	for (const [name, kind, dynamic, rules] of PROVIDED_ATTRIBUTES[element.localName]!) {
		const source = element.getAttributeNode(name);
		if (!source) {
			if (rules?.required) {
				diagnostics.error({
					source: element,
					attributeName: name,
					attributeValue: null,
					reason: `The ${element.localName} element requires the ${name} attribute.`,
				});
			}
			continue;
		}
		if (rules?.bare) {
			const originalValue = source.value;
			discardBareAttributeValue(source);
			attributes.set(name, { kind: undefined, originalValue, resolvedValue: '' });
			continue;
		}
		captureConfigurationAttribute(element, source, kind, dynamic, scope, attributes, capture);
	}

	// Clipboard definitions retain parameters for their eventual receivers, so only the ID can advance an index here.
	const clipboard = element.localName === 'wic-clipboard';
	if (clipboard) {
		for (const source of element.attributes) {
			const kind = clipboardConfigurationKind(source.name);
			if (kind) captureConfigurationAttribute(element, source, kind, true, scope, attributes);
		}
	}
	const settings = readProvidedElementSettings(element, attributes, templates);
	return {
		element, id: attributes.get('id')?.resolvedValue ?? null, attributes, scope,
		copyable: clipboard || settings?.kind === 'increment', receiver: !clipboard,
		...(settings ?? { kind: 'provided' as const }),
	};
}

/** Dispatches settings that can be checked before the document is ready for reference lookups. */
function readProvidedElementSettings(
	element: Element, attributes: CapturedAttributes, templates: ReadonlyMap<string, SavedTemplate>,
) {
	switch (element.localName) {
		case 'wic-cloner': return readClonerSettings(element, attributes, templates);
		case 'wic-cloner-remover': return readClonerRemoverSettings(element, attributes);
		case 'wic-increment': return { kind: 'increment' as const };
		case 'wic-decrement': return { kind: 'decrement' as const, increment: null, lockedByExpression: false };
		case 'wic-roll': return readRollSettings(element, attributes);
		case 'wic-summary': return { kind: 'summary' as const, sources: [] };
		case 'wic-picker': return readPickerSettings(element, attributes, templates);
	}
}

/**
 * Substitutes existing attributes opted in by an ordinary HTML element's wic-dynamic list.
 * @param element Ordinary HTML element selected by traversal, excluding instances and WIC-provided elements.
 * @param scope Linked ancestor context excluding this element.
 * @param capture Document substitution strings and index depths used by the element's own attributes.
 * @returns Whether wic-dynamic is present, identifying a directive for later cleanup in this visit.
 */
export function processOrdinaryAttributes(element: Element, scope: ScopeContext, capture = DEFAULT_CAPTURE): boolean {
	// Snapshot the directive so substituting a listed attribute cannot alter this loop's selected names.
	const configuredNames = element.getAttribute('wic-dynamic');
	if (configuredNames === null) return false;
	const processedAttributes = new Set<Attr>();

	// Browser lookup resolves aliases; deduplication keeps inserted text literal when a name is listed twice.
	const { parameters, indexDepths } = capture;
	for (const entry of configuredNames.split(';')) {
		const name = entry.trim();
		if (name === '') continue;
		const attribute = element.getAttributeNode(name);
		if (!attribute || processedAttributes.has(attribute)) continue;
		const originalValue = attribute.value;
		processedAttributes.add(attribute);

		// Ordinary attributes need no saved configuration record or expression parser.
		if (indexDepths) collectIndexDepths(originalValue, parameters, indexDepths);
		const resolvedValue = substituteParameterValue(originalValue, scope, element, attribute.name, originalValue, parameters);
		if (resolvedValue !== originalValue) attribute.value = resolvedValue;
	}
	return true;
}
