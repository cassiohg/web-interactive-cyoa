import type { CapturedAttribute, CapturedAttributes, WicElementConfiguration } from './configuration-data';
import { HTML_NAMESPACE_URI } from './constants';
import { diagnostics } from './diagnostics';
import { findSavedTemplate, type SavedTemplate } from './template-discovery';
import type { WicState } from './wic-state';

/** Validated settings and target references for the provided elements that use them. */
type ProvidedElementSettings =
	| {
		readonly kind: 'cloner';
		readonly template: SavedTemplate | null;
		readonly limit: number | null;
		readonly mode: 'child' | 'sibling';
		readonly order: 'before' | 'after';
		locationTarget: Element | null;
	}
	| {
		readonly kind: 'cloner-remover';
		readonly order: 'first' | 'last';
		cloner: Element | null;
	}
	| { readonly kind: 'summary'; sources: readonly Element[] };

/** Complete configuration for a cloner, cloner-remover, or summary. */
export type WicElementWithTargets = WicElementConfiguration & ProvidedElementSettings;
export type ClonerConfiguration = Extract<WicElementWithTargets, { kind: 'cloner' }>;
export type ClonerRemoverConfiguration = Extract<WicElementWithTargets, { kind: 'cloner-remover' }>;

const referenceAttributes = { cloner: 'location', 'cloner-remover': 'for', summary: 'selector' } as const;

/** Records a rejected authored value while keeping its text available for diagnostics. */
function rejectControlAttribute(element: Element, name: string, attribute: CapturedAttribute, reason: string): void {
	attribute.rejected = true;
	diagnostics.error({
		source: element,
		attributeName: name,
		attributeValue: attribute.originalValue,
		offendingPart: attribute.originalValue,
		reason,
		...(attribute.resolvedValue === attribute.originalValue ? {} : { details: { resolvedValue: attribute.resolvedValue } }),
	});
}

/** Reads one fixed choice and supplies the internal default when the attribute is missing or invalid. */
function readControlChoice<T extends string>(
	element: Element, attributes: CapturedAttributes, name: string, fallback: T, alternative: T,
): T {
	const attribute = attributes.get(name);
	if (!attribute || attribute.resolvedValue === fallback) return fallback;
	if (attribute.resolvedValue === alternative) return alternative;
	rejectControlAttribute(element, name, attribute,
		`The ${element.localName} ${name} attribute must be "${fallback}" or "${alternative}".`);
	return fallback;
}

/** Reads the cloner's optional integer limit using the specified Number conversion. */
function readClonerLimit(element: Element, attributes: CapturedAttributes): number | null {
	const attribute = attributes.get('limit');
	if (!attribute) return null;
	const limit = Number(attribute.resolvedValue);
	if (Number.isInteger(limit)) return limit;
	rejectControlAttribute(element, 'limit', attribute, 'The wic-cloner limit attribute must be an integer.');
	return null;
}

/**
 * Checks settings that need no document lookup.
 * @param element Actual control element used for diagnostics.
 * @param attributes Authored and scope-substituted values captured during the element's visit.
 * @param templates Definitions saved before traversal, keyed by normalized tag name.
 * @returns Effective settings for a control, or undefined for another provided element.
 */
export function validateControlSettings(
	element: Element, attributes: CapturedAttributes, templates: ReadonlyMap<string, SavedTemplate>,
): ProvidedElementSettings | undefined {
	switch (element.localName) {
		case 'wic-cloner': {
			// Use the bound declaration ID and save its definition for later clone creation.
			const attribute = attributes.get('template');
			const template = attribute && findSavedTemplate(templates, attribute.resolvedValue);
			if (attribute && !template) {
				rejectControlAttribute(element, 'template', attribute,
					'The wic-cloner template attribute must name a saved template.');
			}
			return {
				kind: 'cloner', template: template ?? null,
				limit: readClonerLimit(element, attributes),
				mode: readControlChoice(element, attributes, 'mode', 'child', 'sibling'),
				order: readControlChoice(element, attributes, 'order', 'after', 'before'),
				locationTarget: null,
			};
		}
		case 'wic-cloner-remover':
			return {
				kind: 'cloner-remover',
				order: readControlChoice(element, attributes, 'order', 'last', 'first'),
				cloner: null,
			};
		case 'wic-summary':
			return { kind: 'summary', sources: [] };
	}
}

/** Selects outermost eligible instances in query order, including instances from earlier batches. */
function collectSummarySources(matches: NodeListOf<Element>, preparedElements: WicState['preparedElements']): Element[] {
	const sources = new Set<Element>();
	matches.forEach(match => {
		const configuration = preparedElements.get(match);
		if (typeof configuration !== 'object' || configuration.kind !== 'instance') return;

		// The document query returns ancestors before descendants. An included ancestor already covers this match.
		for (let ancestor = match.parentElement; ancestor; ancestor = ancestor.parentElement) {
			if (sources.has(ancestor)) return;
			if (ancestor.namespaceURI === HTML_NAMESPACE_URI &&
				(ancestor.localName === 'template' || ancestor.localName === 'wic-summary')) return;
		}
		sources.add(match);
	});
	return Array.from(sources);
}

/** Lets the browser check syntax while querying. The catch covers only the native query. */
function queryControlSelector<T>(
	element: Element, name: string, attribute: CapturedAttribute, query: (selector: string) => T,
): T | null {
	try {
		return query(attribute.resolvedValue);
	} catch {
		rejectControlAttribute(element, name, attribute,
			`The ${element.localName} ${name} attribute must be a valid CSS selector.`);
		return null;
	}
}

/** Looks up the first match for the cloner's saved location, reporting malformed syntax once. */
export function findClonerLocation(configuration: ClonerConfiguration): Element | null {
	const attribute = configuration.attributes.get('location');
	if (!attribute || attribute.rejected) return null;
	const { element } = configuration;
	return queryControlSelector(element, 'location', attribute, selector => element.ownerDocument.querySelector(selector));
}

/**
 * Resolves saved references for newly prepared elements and removes rejected attributes from retained HTML.
 * @param wicElementsWithTargets Cloner, cloner-remover and summary configurations from the current traversal.
 * @param state Saved IDs, visited instances, and the configuration retention setting.
 */
export function resolveProvidedElementsReferences(
	wicElementsWithTargets: ReadonlyMap<Element, WicElementWithTargets>, state: WicState,
): void {
	const rejectedReferences: [element: Element, name: string][] = [];
	for (const configuration of wicElementsWithTargets.values()) {
		const { element, kind, attributes } = configuration;
		const name = referenceAttributes[kind];
		const attribute = attributes.get(name);
		if (!attribute) continue;
		const value = attribute.resolvedValue;
		const document = element.ownerDocument;

		// A remover uses the saved ID registry. Only prepared cloners still in this document can be paired.
		if (kind === 'cloner-remover') {
			const target = state.sources.get(value)?.element;
			if (target?.localName === 'wic-cloner' && target.isConnected && target.ownerDocument === document) {
				configuration.cloner = target;
			} else {
				rejectControlAttribute(element, name, attribute, 'The wic-cloner-remover for attribute must name a live wic-cloner.');
			}
		} else if (kind === 'cloner') {
			// A well-formed location remains saved even when it has no current target.
			configuration.locationTarget = findClonerLocation(configuration);
		} else {
			const matches = queryControlSelector(element, name, attribute, selector => document.querySelectorAll(selector));
			if (matches) configuration.sources = collectSummarySources(matches, state.preparedElements);
		}
		if (attribute.rejected) rejectedReferences.push([element, name]);
	}

	// Remove rejected attributes after every selector has queried the same document.
	if (state.keepConfigurations) {
		for (const [element, name] of rejectedReferences) element.removeAttribute(name);
	}
}
