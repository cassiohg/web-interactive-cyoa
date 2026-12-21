import type { ClonerConfiguration, ClonerRemoverConfiguration } from './cloning';
import type { CapturedAttribute, CapturedAttributes, WicElementConfiguration } from './configuration-data';
import { diagnostics } from './diagnostics';
import type { DecrementConfiguration } from './increments';
import type { ResetConfiguration } from './reset';
import type { SummaryConfiguration } from './summary';
import type { PickerConfiguration } from './picker';
import type { RerollConfiguration } from './rolls';
import type { ShowConfiguration } from './shows';

/** Complete configurations for the provided elements whose targets are resolved after traversal. */
export type WicElementWithTargets = ClonerConfiguration | ClonerRemoverConfiguration | SummaryConfiguration
	| PickerConfiguration | DecrementConfiguration | RerollConfiguration | ResetConfiguration | ShowConfiguration;

/** Checks both attachment and document identity because an element can be adopted by another document. */
export function isInDocument(element: Element, document: Document): boolean {
	return element.isConnected && element.ownerDocument === document;
}

/**
 * Resolves a saved `for` value to an element of the expected kind in the same document.
 * @param element The element that supplied the reference.
 * @param attribute The saved reference after dynamic parameter substitution, if present.
 * @param sources The saved configurations by ID.
 * @param targetName The expected tag name.
 * @returns The live target, or null for an unpaired element.
 */
export function resolveForTarget(
	element: Element, attribute: CapturedAttribute | undefined, sources: ReadonlyMap<string, WicElementConfiguration>,
	targetName: 'wic-cloner' | 'wic-increment' | 'wic-roll',
): Element | null {
	if (!attribute) return null;
	if (attribute.resolvedValue.trim()) {
		const configuration = sources.get(attribute.resolvedValue);
		if (configuration) {
			const target = configuration.element;
			// A prepared wic-roll can be in a detached picker expansion; its saved configuration establishes its identity.
			if (target.localName === targetName && (targetName === 'wic-roll'
				? target.ownerDocument === element.ownerDocument && 'kind' in configuration && configuration.kind === 'roll'
				: isInDocument(target, element.ownerDocument))) return target;
		}
	} else if (targetName === 'wic-increment') return null;
	rejectSavedAttribute(element, 'for', attribute, `The ${element.localName} for attribute must name a live ${targetName}.`);
	return null;
}

/** Resolves the nonblank saved reference of a wic-show to a prepared value source, including a detached source. */
export function resolveShowTarget(
	element: Element, attribute: CapturedAttribute, sources: ReadonlyMap<string, WicElementConfiguration>,
): Element | null {
	const configuration = sources.get(attribute.resolvedValue);
	if (configuration && 'kind' in configuration && configuration.element.ownerDocument === element.ownerDocument &&
		(configuration.kind === 'roll' || configuration.kind === 'reroll' || configuration.kind === 'increment' ||
			configuration.kind === 'cloner')) return configuration.element;
	rejectSavedAttribute(element, 'for', attribute,
		'The wic-show for attribute must name a live wic-roll, wic-reroll, wic-increment or wic-cloner.');
	return null;
}

/**
 * Reads an optional setting that needs a nonempty value to take effect.
 * @param attributes The element's saved configuration attributes.
 * @param name The optional setting to read.
 * @returns The saved attribute when it has a nonempty value, otherwise undefined.
 */
export function getOptionalAttribute(attributes: CapturedAttributes, name: string): CapturedAttribute | undefined {
	const attribute = attributes.get(name);
	return attribute?.resolvedValue.trim() ? attribute : undefined;
}

/**
 * Marks a saved attribute as rejected and reports its authored and substituted values.
 * @param element The WIC element that supplied the attribute.
 * @param name The attribute name for the diagnostic.
 * @param attribute The saved attribute to reject.
 * @param reason The reason the value was rejected.
 */
export function rejectSavedAttribute(element: Element, name: string, attribute: CapturedAttribute, reason: string): void {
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

/**
 * Runs a native selector query and rejects the saved attribute if the browser reports malformed syntax.
 * @param element The WIC element that supplied the selector.
 * @param name The selector attribute name.
 * @param attribute The saved selector to query.
 * @param query The native lookup for the first match or all matches.
 * @returns The lookup result, or null when the selector is rejected.
 */
export function querySavedSelector<T>(
	element: Element, name: string, attribute: CapturedAttribute, query: (selector: string) => T,
): T | null {
	try {
		if (attribute.resolvedValue.trim()) return query(attribute.resolvedValue);
	} catch {
		// Malformed and empty selectors both reject the saved reference.
	}
	rejectSavedAttribute(element, name, attribute,
		`The ${element.localName} ${name} attribute must be a valid CSS selector.`);
	return null;
}
