import type { CapturedAttribute, ExtractedList } from './configuration-data';
import { diagnostics } from './diagnostics';

/** Reports a structural failure using saved designer text, even when substitution or later DOM edits changed it. */
function reportItemError(
	element: Element,
	attributeName: string,
	attribute: CapturedAttribute,
	rawValue: string,
	reason: string,
): void {
	diagnostics.error({
		source: element,
		attributeName,
		attributeValue: attribute.originalValue,
		offendingPart: rawValue,
		reason,
	});
}

/** Each boundary between strings is a failed copy. Discard its item before any syntax checks. */
function splitListItems(
	parts: readonly string[],
	element: Element,
	attributeName: string,
	attribute: CapturedAttribute,
): string[] {
	const items: string[] = [];
	let quote: string | undefined;
	for (let part = 0; part < parts.length; part++) {
		const value = parts[part]!;
		// The first item after a failure still contains that failure until an unquoted separator ends it.
		let failed = part > 0;
		let start = 0;
		for (let index = 0; index < value.length; index++) {
			const character = value[index];
			if (quote) {
				if (character === '\\') index++;
				else if (character === quote) quote = undefined;
			} else if (character === "'" || character === '"') {
				quote = character;
			} else if (character === ';') {
				if (!failed) {
					const item = value.slice(start, index).trim();
					if (item) items.push(item);
				}
				start = index + 1;
				failed = false;
			}
		}

		// An item preceding the next marker also contains a failure. Only a complete final tail can survive.
		if (failed || part < parts.length - 1) continue;
		const tail = value.slice(start).trim();
		if (quote) {
			reportItemError(element, attributeName, attribute, tail, 'Unterminated quoted string in list item.');
		} else if (tail) items.push(tail);
	}
	return items;
}

/** Finds the first separator outside strings, leaving operators and ternaries in the expression text untouched. */
function findUnquotedSeparator(value: string, separator: string): number {
	let quote: string | undefined;
	for (let index = 0; index < value.length; index++) {
		const character = value[index];
		if (quote) {
			if (character === '\\') index++;
			else if (character === quote) quote = undefined;
		} else if (character === "'" || character === '"') {
			quote = character;
		} else if (value.startsWith(separator, index)) {
			return index;
		}
	}
	return -1;
}

/**
 * Extracts structured source content into one present configuration attribute's existing record.
 * Expression parsing, label decoding/validation, and duplicate precedence happen later.
 *
 * @param element Actual owner retained as the source of structural diagnostics.
 * @param attributeName Name of the captured attribute, used for diagnostics.
 * @param attribute Saved attribute whose resolved string supplies extraction, independently of current DOM values.
 * @param parts Final strings separated by failed copy positions, if any.
 * @returns Nothing; extracted content remains on the same attribute object alongside its original/resolved strings.
 */
export function extractConfigurationAttribute(
	element: Element,
	attributeName: string,
	attribute: CapturedAttribute,
	parts?: readonly string[],
): void {
	// Identities and provided-element settings do not supply expressions or lists; absent attributes have no entry.
	const { kind, resolvedValue } = attribute;
	if (!kind) return;
	if (kind === 'expression') {
		attribute.extracted = { expressionText: resolvedValue.trim() };
		return;
	}

	const items: (ExtractedList['items'][number])[] = [];
	// Preserve item order and duplicate labels so later validation can apply the specified precedence.
	const separator = kind === 'contributions' ? '+=' : ':';
	for (const rawValue of splitListItems(parts ?? [resolvedValue], element, attributeName, attribute)) {
		// A link item supplies its complete trimmed text as its label.
		if (kind === 'link') {
			items.push({ kind: 'entry', labelText: rawValue, expressionText: null });
			continue;
		}
		// A bare group or tally omits its optional expression; explicit pairs require an expression.
		const separatorIndex = findUnquotedSeparator(rawValue, separator);
		if (separatorIndex === -1 && (kind === 'groups' || kind === 'tallies')) {
			items.push({ kind: 'entry', labelText: rawValue, expressionText: null });
			continue;
		}
		if (separatorIndex === -1) {
			reportItemError(element, attributeName, attribute, rawValue,
				`Expected a label followed by ${separator} and an expression.`);
			continue;
		}

		// Keep quoted label spelling for later decoding, and reject only structurally incomplete pairs here.
		const labelText = rawValue.slice(0, separatorIndex).trim();
		const expressionText = rawValue.slice(separatorIndex + separator.length).trim();
		if (!labelText || !expressionText) {
			reportItemError(element, attributeName, attribute, rawValue,
				'Expected a nonempty label and expression on either side of the list separator.');
			continue;
		}
		items.push({ kind: 'entry', labelText, expressionText });
	}
	attribute.extracted = { items };
}
