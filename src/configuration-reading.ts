import type { AnyExpression } from 'jse-eval';
import {
	PROVIDED_ATTRIBUTES, type CapturedAttribute, type ResolvedConfiguration, type ResolvedListEntry,
} from './configuration-data';
import { extractConfigurationAttribute } from './configuration-extraction';
import { diagnostics } from './diagnostics';
import { parseConfigurationExpression } from './expression-parsing';
import { parseListLabel } from './label-validation';

/** Validate only complete expressions and keep the receiver's original attribute for diagnostics. */
function readExpression(
	element: Element, name: string, attribute: CapturedAttribute, text: string, offendingPart = text,
): AnyExpression | undefined {
	const parsed = parseConfigurationExpression(text);
	if ('expression' in parsed) return parsed.expression;
	diagnostics.error({
		source: element, attributeName: name, attributeValue: attribute.originalValue,
		offendingPart, reason: parsed.reason, ...(parsed.node && { details: { node: parsed.node } }),
	});
}

/**
 * Validates the assembled text according to its receiver and saves the accepted expression or list entries.
 * @param element Receiver of the configuration.
 * @param name Receiving attribute name.
 * @param attribute Captured attribute whose original string remains available to other receivers.
 * @param value Complete substituted text, or strings separated by failed copy positions.
 * @returns Nothing. The caller publishes the saved result after validation.
 */
export function readConfiguration(
	element: Element, name: string, attribute: CapturedAttribute, value: string | readonly string[],
): void {
	if (!attribute.kind) return;
	// A failed copy invalidates the entire scalar. A successful empty value can instead request the default.
	const failed = typeof value !== 'string';
	if (attribute.kind === 'expression' && failed) {
		attribute.rejected = true;
		attribute.resolved = null;
		return;
	}
	if (!failed) attribute.resolvedValue = value;
	extractConfigurationAttribute(element, name, attribute, failed ? value : undefined);
	if (attribute.kind === 'expression') {
		const { expressionText } = attribute.extracted!;
		const required = !expressionText && PROVIDED_ATTRIBUTES[element.localName]?.some(
			([attributeName, , , rules]) => attributeName === name && rules?.required,
		);
		const expression = expressionText || required
			? readExpression(element, name, attribute, expressionText) : undefined;
		attribute.resolved = expression ? { kind: 'expression', expressionText, expression } : null;
		if (!expression && (expressionText || required)) attribute.rejected = true;
	} else {
		// Insert only valid entries, so a rejected duplicate cannot displace an earlier winner.
		const { kind } = attribute;
		const winners = new Map<string, ResolvedListEntry>();
		const separator = kind === 'contributions' ? ' += ' : ': ';
		for (const item of attribute.extracted!.items) {
			if (!parseListLabel(kind, item, element, name, attribute)) continue;
			const { labelText, expressionText } = item;
			const expression = expressionText === null ? null :
				readExpression(element, name, attribute, expressionText, labelText + separator + expressionText);
			if (expression === undefined) continue;
			const label = item.label!;
			winners.set(label, { kind: 'entry', label, labelText, expressionText, expression });
		}
		attribute.resolved = { kind, items: [...winners.values()] };
	}
	// The saved receiver result owns the accepted trees. Discard intermediate items and losing labels.
	delete attribute.extracted;
}

/**
 * Serializes final records for retained HTML without inventing defaults or changing quoted label spelling.
 * @param result Final receiver configuration, or null for a rejected or empty scalar.
 * @returns Accepted configuration text, or an empty string for a rejected scalar.
 */
export function serializeConfiguration(result: ResolvedConfiguration | null): string {
	if (!result) return '';
	if (result.kind === 'expression') return result.expressionText;
	const separator = result.kind === 'contributions' ? ' += ' : ': ';
	return result.items.map(item => item.expressionText === null
		? item.labelText : item.labelText + separator + item.expressionText).join('; ');
}
