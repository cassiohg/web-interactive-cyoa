import {
	FUNCTION_ARITIES, type CapturedAttribute, type ConfigurationKind, type ExtractedListEntry,
} from './configuration-data';
import type { Diagnostics } from './diagnostics';

/** Directly written Unicode identifier characters, before WIC reserved-name checks; escapes are unsupported. */
export const IDENTIFIER_NAME = /^[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*$/u;
const RESERVED_COLORS = new Set(['selected', 'unselectable', 'locked', 'forceSelected', 'frozen']);
const STRING_ESCAPES: Readonly<Record<string, string>> = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' };

/** Rejects malformed quoted source text through the format's label diagnostic path without evaluating it. */
function invalidQuotedLabel(kind: 'group' | 'color'): never {
	throw new SyntaxError(`Invalid quoted ${kind} label.`);
}

/** Decodes one whole quoted JavaScript string, preserving its value without evaluating designer text. */
function readQuotedLabel(text: string, kind: 'group' | 'color'): string {
	const quote = text[0];

	// Consume the complete literal so a closing quote cannot conceal concatenation or trailing text.
	let value = '';
	let index = 1;
	while (index < text.length) {
		let character = text[index++]!;
		if (character === quote) {
			if (index !== text.length) invalidQuotedLabel(kind);
			return value;
		}
		if (character === '\n' || character === '\r') invalidQuotedLabel(kind);
		if (character !== '\\') {
			value += character;
			continue;
		}
		if (index === text.length) invalidQuotedLabel(kind);
		character = text[index++]!;

		// Line continuations contribute no characters, and CRLF is one continuation.
		if (character === '\r' && text[index] === '\n') index++;
		if ('\n\r\u2028\u2029'.includes(character)) continue;
		if (character === 'x' || character === 'u') {
			const braced = character === 'u' && text[index] === '{';
			const start = braced ? ++index : index;
			const end = braced ? text.indexOf('}', start) : start + (character === 'x' ? 2 : 4);
			const digits = text.slice(start, end);
			if (end < start || end >= text.length || !/^[\da-f]+$/i.test(digits)) invalidQuotedLabel(kind);
			const point = Number.parseInt(digits, 16);
			if (point > 0x10ffff) invalidQuotedLabel(kind);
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
	return invalidQuotedLabel(kind);
}

/** Reads a quoted color string or its unquoted name without imposing identifier rules. */
function readColorLabel(text: string): string {
	if (text[0] === '"' || text[0] === "'") return readQuotedLabel(text, 'color');
	if (/['":;]/.test(text)) invalidQuotedLabel('color');
	return text;
}

/**
 * Validates one local label, decoding quoted groups and colors, and reports rejection before expression parsing.
 * @param kind Contribution, group or color format that determines spelling and reserved-name rules.
 * @param item Existing local entry whose accepted label is saved without rewriting its source spelling.
 * @param element Actual source element retained for diagnostics, including after edits or removal.
 * @param attributeName Captured attribute name supplied to label diagnostics.
 * @param attribute Captured attribute supplying its complete original value for diagnostics.
 * @param diagnostics Existing reporting service for rejected labels.
 * @returns True for an accepted or previously validated label; false after reporting a rejected label.
 */
export function parseListLabel(
	kind: Exclude<ConfigurationKind, 'expression'>,
	item: ExtractedListEntry,
	element: Element,
	attributeName: string,
	attribute: CapturedAttribute,
	diagnostics: Diagnostics,
): boolean {
	// A previously accepted label, including an empty quoted name, needs no repeat decoding.
	if (item.label !== undefined) return true;
	let reason: string;
	try {
		// Quoted groups accept the decoded string; only unquoted groups and counters require WIC identifiers.
		const text = item.labelText;
		let label: string | undefined;
		if (kind === 'colors') {
			label = readColorLabel(text);
		} else if (kind === 'groups' && (text[0] === '"' || text[0] === "'")) {
			label = readQuotedLabel(text, 'group');
		} else if (IDENTIFIER_NAME.test(text) && text !== 'true' && text !== 'false') {
			label = text;
		}
		if (label === undefined) {
			reason = 'Invalid WIC identifier label.';
		} else if (kind === 'contributions' && FUNCTION_ARITIES[label]) {
			reason = `Counter label "${label}" is reserved for a WIC function.`;
		} else if (kind === 'colors' && RESERVED_COLORS.has(label)) {
			reason = `Color label "${label}" is reserved for an instance state.`;
		} else {
			item.label = label;
			return true;
		}
	} catch (error) {
		reason = error instanceof Error ? error.message : String(error);
	}

	// Bare groups retain just their label text; explicit pairs reconstruct the same source form as expression errors.
	const separator = kind === 'contributions' ? '+=' : ':';
	diagnostics.error({
		source: element,
		attributeName,
		attributeValue: attribute.originalValue,
		offendingPart: item.expressionText === null ? item.labelText :
			`${item.labelText} ${separator} ${item.expressionText}`,
		reason,
	});
	return false;
}

