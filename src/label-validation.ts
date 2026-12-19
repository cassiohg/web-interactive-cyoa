import {
	FUNCTION_ARITIES, type CapturedAttribute, type ConfigurationKind, type ExtractedListEntry,
} from './configuration-data';
import { diagnostics } from './diagnostics';

/** Directly written Unicode identifier characters, before WIC reserved-name checks; escapes are unsupported. */
export const IDENTIFIER_NAME = /^[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*$/u;
/** Tokenizes complete strings; readQuotedString also checks escape and line-terminator syntax. */
export const QUOTED_STRING_PATTERN = String.raw`(?:"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*')`;
const RESERVED_COLORS = new Set(['selected', 'unselectable', 'locked', 'forceSelected', 'frozen']);
const STRING_ESCAPES: Readonly<Record<string, string>> = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' };

function invalidQuotedString(): never {
	throw new SyntaxError('Invalid quoted string.');
}

/**
 * Decodes one whole quoted JavaScript string without evaluating designer text.
 * @param text Single- or double-quoted source text with its delimiters.
 * @returns Decoded string value.
 * @throws SyntaxError if the text is an invalid string literal.
 */
export function readQuotedString(text: string): string {
	const quote = text[0];
	if (quote !== '"' && quote !== "'") invalidQuotedString();

	// Consume the complete literal so a closing quote cannot conceal concatenation or trailing text.
	let value = '';
	let index = 1;
	while (index < text.length) {
		let character = text[index++]!;
		if (character === quote) {
			if (index !== text.length) invalidQuotedString();
			return value;
		}
		if (character === '\n' || character === '\r') invalidQuotedString();
		if (character !== '\\') {
			value += character;
			continue;
		}
		if (index === text.length) invalidQuotedString();
		character = text[index++]!;

		// Line continuations contribute no characters, and CRLF is one continuation.
		if (character === '\r' && text[index] === '\n') index++;
		if ('\n\r\u2028\u2029'.includes(character)) continue;
		if (character === 'x' || character === 'u') {
			const braced = character === 'u' && text[index] === '{';
			const start = braced ? ++index : index;
			const end = braced ? text.indexOf('}', start) : start + (character === 'x' ? 2 : 4);
			const digits = text.slice(start, end);
			if (end < start || end >= text.length || !/^[\da-f]+$/i.test(digits)) invalidQuotedString();
			const point = Number.parseInt(digits, 16);
			if (point > 0x10ffff) invalidQuotedString();
			value += String.fromCodePoint(point);
			index = braced ? end + 1 : end;
		} else if (/[0-7]/.test(character)) {
			// Ordinary JavaScript string literals accept legacy octal escapes of up to three digits.
			let digits = character;
			const maximum = character <= '3' ? 3 : 2;
			while (digits.length < maximum && /[0-7]/.test(text[index] ?? '')) digits += text[index++];
			value += String.fromCharCode(Number.parseInt(digits, 8));
		} else {
			value += STRING_ESCAPES[character] ?? character;
		}
	}
	return invalidQuotedString();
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
	} else if (kind === 'colors') {
		if (/['":;]/.test(text)) return { reason: 'Invalid quoted color label.' };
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

