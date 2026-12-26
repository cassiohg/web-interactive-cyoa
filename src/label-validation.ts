import {
	FUNCTION_ARITIES, type CapturedAttribute, type ConfigurationKind, type ExtractedListEntry,
} from './configuration-data';
import { diagnostics } from './diagnostics';

/** Directly written Unicode identifier characters, before WIC reserved-name checks; escapes are unsupported. */
export const IDENTIFIER_NAME = /^[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*$/u;
/** Match complete WIC strings, skipping backslash pairs when locating the closing quote. */
export const QUOTED_STRING_PATTERN = String.raw`(?:"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*')`;
const RESERVED_COLORS = new Set(['selected', 'unselectable', 'locked', 'forceSelected', 'frozen']);
const WHOLE_QUOTED_STRING = new RegExp(`^${QUOTED_STRING_PATTERN}$`);

/**
 * Decodes one complete WIC string, preserving backslashes except before quotes and other backslashes.
 * @param text Single- or double-quoted source text with its delimiters.
 * @returns Decoded string value.
 * @throws SyntaxError if the text is an invalid string literal.
 */
export function readQuotedString(text: string): string {
	if (!WHOLE_QUOTED_STRING.test(text)) throw new SyntaxError('Invalid quoted string.');
	return text.slice(1, -1).replace(/\\(['"\\])/g, '$1');
}

/**
 * Validates and decodes a label without changing its source spelling.
 * @param kind List format that determines spelling and reserved-name rules.
 * @param text Label spelling to validate, including any quotes and escapes.
 * @returns Decoded label or the format-specific rejection reason.
 */
export function readListLabel(
	kind: Exclude<ConfigurationKind, 'expression'>, text: string,
): { label: string } | { reason: string } {
	if (kind === 'link') return { label: text.trim() };
	const quoted = text[0] === '"' || text[0] === "'";
	const counterOrTally = kind === 'contributions' || kind === 'tallies';
	let label: string;
	if (!counterOrTally && quoted) {
		try {
			label = readQuotedString(text);
		} catch {
			return { reason: `Invalid quoted ${kind === 'groups' ? 'group' : 'color'} label.` };
		}
	} else if (!counterOrTally) {
		if (/['":;]/.test(text)) return { reason: `Invalid quoted ${kind === 'groups' ? 'group' : 'color'} label.` };
		label = text;
	} else if (IDENTIFIER_NAME.test(text) && text !== 'true' && text !== 'false') {
		label = text;
	} else {
		return { reason: 'Invalid WIC identifier label.' };
	}

	if (counterOrTally && FUNCTION_ARITIES[label]) {
		return { reason: `${kind === 'tallies' ? 'Tally' : 'Counter'} label "${label}" is reserved for a WIC function.` };
	}
	if (kind === 'colors' && RESERVED_COLORS.has(label)) {
		return { reason: `Color label "${label}" is reserved for an instance state.` };
	}
	if (kind === 'colors' && label === 'error') {
		return { reason: 'Color label "error" is reserved for blocking configuration errors.' };
	}
	return { label };
}

/**
 * Validates one local label, decoding quoted groups and colors, and reports rejection before expression parsing.
 * @param kind List format that determines spelling and reserved-name rules.
 * @param item Existing local entry whose accepted label is saved without rewriting its source spelling.
 * @param element Actual source element retained for diagnostics, including after edits or removal.
 * @param attributeName Captured attribute name supplied to label diagnostics.
 * @param attribute Captured attribute supplying its complete original value for diagnostics.
 * @returns True for an accepted or previously validated label; false after reporting a rejected label.
 */
export function parseListLabel(
	kind: Exclude<ConfigurationKind, 'expression'>,
	item: ExtractedListEntry,
	element: Element,
	attributeName: string,
	attribute: CapturedAttribute,
): boolean {
	// A previously accepted label, including an empty quoted name, needs no repeat decoding.
	if (item.label !== undefined) return true;
	const result = readListLabel(kind, item.labelText);
	if ('label' in result) {
		item.label = result.label;
		return true;
	}

	// Bare items retain just their label text; explicit pairs reconstruct the same source form as expression errors.
	const separator = kind === 'contributions' ? '+=' : ':';
	diagnostics.error({
		source: element,
		attributeName,
		attributeValue: attribute.originalValue,
		offendingPart: item.expressionText === null ? item.labelText :
			`${item.labelText} ${separator} ${item.expressionText}`,
		reason: result.reason,
	});
	return false;
}

