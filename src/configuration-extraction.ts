import type { CapturedAttribute, CapturedAttributes, ExtractedList } from './configuration-data';
import type { Diagnostics } from './diagnostics';

/** Reports a structural failure using saved designer text, even when substitution or later DOM edits changed it. */
function reportItemError(
	element: Element,
	attributeName: string,
	attribute: CapturedAttribute,
	rawValue: string,
	reason: string,
	diagnostics: Diagnostics,
): void {
	diagnostics.error({
		source: element,
		attributeName,
		attributeValue: attribute.originalValue,
		offendingPart: rawValue,
		reason,
	});
}

/** Splits complete list items; an unclosed quoted tail is rejected without losing earlier complete items. */
function splitListItems(
	value: string,
	element: Element,
	attributeName: string,
	attribute: CapturedAttribute,
	diagnostics: Diagnostics,
): string[] {
	// Only unquoted semicolons separate items; escaped characters cannot close a quoted string.
	const items: string[] = [];
	let start = 0;
	let quote: string | undefined;
	for (let index = 0; index < value.length; index++) {
		const character = value[index];
		if (quote) {
			if (character === '\\') index++;
			else if (character === quote) quote = undefined;
		} else if (character === "'" || character === '"') {
			quote = character;
		} else if (character === ';') {
			const item = value.slice(start, index).trim();
			if (item) items.push(item);
			start = index + 1;
		}
	}

	// A final unclosed quote makes the entire current item invalid, including text after apparent separators.
	const tail = value.slice(start).trim();
	if (quote) {
		reportItemError(element, attributeName, attribute, tail, 'Unterminated quoted string in list item.', diagnostics);
	} else if (tail) {
		items.push(tail);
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

/** Recognizes the whole-call boundary without parsing arguments or treating a class like copy(name) as a copy. */
function isStandaloneListCopy(value: string): boolean {
	// Grouping parentheses around a call do not change its role as a standalone list item.
	const prefix = value.match(/^(?:\(\s*)*copy\s*\(/);
	if (!prefix) return false;
	const wrappers = prefix[0].match(/\(/g)!.length - 1;
	let depth = 1;
	let quote: string | undefined;
	for (let index = prefix[0].length; index < value.length; index++) {
		const character = value[index];
		if (quote) {
			if (character === '\\') index++;
			else if (character === quote) quote = undefined;
		} else if (character === "'" || character === '"') {
			quote = character;
		} else if (character === '(') {
			depth++;
		} else if (character === ')' && --depth === 0) {
			// A suffix other than the outer closing parentheses makes this something other than a whole copy call.
			return value.slice(index + 1).replace(/\s/g, '') === ')'.repeat(wrappers);
		}
	}
	return false;
}

/**
 * Extracts structured source content into each present configuration attribute's existing record.
 * Expression parsing, label decoding/validation, duplicate precedence and copy resolution happen later.
 *
 * @param element Actual owner retained as the source of structural diagnostics.
 * @param attributes Saved attributes whose resolved strings supply extraction, independently of current DOM values.
 * @param diagnostics Existing reporting service for invalid list structure and unclosed quoted strings.
 * @returns Nothing; extracted content remains on the same attribute objects alongside their original/resolved strings.
 */
export function extractConfiguration(element: Element, attributes: CapturedAttributes, diagnostics: Diagnostics): void {
	for (const [attributeName, attribute] of attributes) {
		// Identities and provided-element settings do not supply expressions or lists; absent attributes have no entry.
		const { kind, resolvedValue } = attribute;
		if (!kind) continue;
		if (kind === 'expression') {
			attribute.extracted = { expressionText: resolvedValue.trim() };
			continue;
		}

		const items: (ExtractedList['items'][number])[] = [];
		// Diagnose authored-empty input before item rejection can turn a nonempty malformed list into an empty result.
		if (/^[;\s]*$/.test(resolvedValue)) {
			const listName = kind === 'contributions' ? 'selected' :
			                 kind === 'groups' ? 'mutual exclusion group' : 'colors';
			reportItemError(element, attributeName, attribute, resolvedValue, `The ${listName} list is empty.`, diagnostics);
			attribute.extracted = { items };
			continue;
		}

		// Preserve item order and duplicate labels so later validation can apply the specified precedence.
		const separator = kind === 'contributions' ? '+=' : ':';
		for (const rawValue of splitListItems(resolvedValue, element, attributeName, attribute, diagnostics)) {
			if (isStandaloneListCopy(rawValue)) {
				items.push({ kind: 'copy', expressionText: rawValue });
				continue;
			}

			// A bare group omits its optional condition; all other local entries require a label/expression pair.
			const separatorIndex = findUnquotedSeparator(rawValue, separator);
			if (separatorIndex === -1 && kind === 'groups') {
				items.push({ kind: 'entry', labelText: rawValue, expressionText: null });
				continue;
			}
			if (separatorIndex === -1) {
				reportItemError(element, attributeName, attribute, rawValue,
					`Expected a label followed by ${separator} and an expression, or a standalone copy call.`, diagnostics);
				continue;
			}

			// Keep quoted label spelling for later decoding, and reject only structurally incomplete pairs here.
			const labelText = rawValue.slice(0, separatorIndex).trim();
			const expressionText = rawValue.slice(separatorIndex + separator.length).trim();
			if (!labelText || !expressionText) {
				reportItemError(element, attributeName, attribute, rawValue,
					'Expected a nonempty label and expression on either side of the list separator.', diagnostics);
				continue;
			}
			items.push({ kind: 'entry', labelText, expressionText });
		}
		attribute.extracted = { items };
	}
}
