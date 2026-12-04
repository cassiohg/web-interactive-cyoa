import type { AnyExpression } from 'jse-eval';
import { PROVIDED_ATTRIBUTES, type CapturedAttribute, type ConfigurationKind } from './configuration-data';
import { extractConfigurationAttribute } from './configuration-extraction';
import {
	collectIndexDepths, DEFAULT_DYNAMIC_PARAMETERS, maskParameters, type DynamicParameters,
} from './configuration-scopes';
import { INVALID_COPY_CALL, parseConfigurationExpression } from './expression-parsing';
import { diagnostics } from './diagnostics';
import { QUOTED_STRING_PATTERN, readListLabel, readQuotedString } from './label-validation';

/** One copy call with its decoded address and original spelling for diagnostics. */
export interface CopyReference {
	readonly id: string;
	readonly attribute: string;
	readonly text: string;
}

/** Authored text interleaved with copy calls that will supply grouped operands. */
export interface ExpressionParts {
	readonly segments: readonly (string | CopyReference)[];
	/** Source-check tree when the parser received the unchanged, copy-free source text. */
	readonly checked?: AnyExpression;
}

/** One list entry with its authored label and its optional expression. */
export interface DefinitionEntry {
	readonly kind: 'entry';
	readonly labelText: string;
	/** Null for an exclusive group without an explicit condition. */
	readonly expressionText: string | null;
	readonly expression: ExpressionParts | null;
}

/** A standalone list copy that inserts entries of the surrounding format. */
export interface DefinitionCopy {
	readonly kind: 'copy';
	readonly reference: CopyReference;
}

/** Reusable source text and structured copy addresses available for each receiver. */
export type ConfigurationDefinition =
	| {
		readonly kind: 'expression';
		/** Null for an empty optional expression, including presence-only selectable. */
		readonly parts: ExpressionParts | null;
		readonly text: string;
	}
	| {
		readonly kind: 'contributions' | 'groups' | 'colors';
		readonly items: readonly (DefinitionEntry | DefinitionCopy)[];
		readonly text: string;
	};

const COPY_START = String.raw`(?<![$\u200c\u200d\p{ID_Continue}@])(?<!\.\s*)copy\s*\(`;
const TOKENS = new RegExp([
	QUOTED_STRING_PATTERN,
	String.raw`["'][\s\S]*$`, // Leave an unterminated string for syntax validation.
	String.raw`${COPY_START}\s*(?<id>${QUOTED_STRING_PATTERN})\s*,\s*` +
		String.raw`(?<attribute>${QUOTED_STRING_PATTERN})\s*(?:,\s*)?\)`,
	String.raw`(?<malformedCopy>${COPY_START})`,
].join('|'), 'gu');
const INVALID_HTML_ATTRIBUTE_CHARACTER = /[ "'>/=\p{Cc}\p{Cs}\p{Noncharacter_Code_Point}]/u;

/** Records locally authored index parameters, using decoded text for literal copy addresses. */
export function collectConfigurationIndexDepths(value: string, parameters: DynamicParameters, depths: Set<number>): void {
	// Without escapes, a quoted address contributes the same runs as the authored text.
	if (!value.includes('\\') || !value.includes('copy')) {
		collectIndexDepths(value, parameters, depths);
		return;
	}
	let through = 0;
	for (const match of value.matchAll(TOKENS)) {
		const { id, attribute } = match.groups!;
		if (id === undefined) continue;
		let decodedId: string;
		let decodedAttribute: string;
		try {
			decodedId = readQuotedString(id);
			decodedAttribute = readQuotedString(attribute!);
		} catch {
			// An invalid string still contributes any authored runs; definition validation reports its error.
			continue;
		}
		collectIndexDepths(value.slice(through, match.index), parameters, depths);
		collectIndexDepths(decodedId, parameters, depths);
		collectIndexDepths(decodedAttribute, parameters, depths);
		through = match.index + match[0].length;
	}
	collectIndexDepths(value.slice(through), parameters, depths);
}

/** Reads the literal address without resolving any receiver's scopes or targets. */
function readCopy(id: string, attribute: string, text: string, parameters: DynamicParameters): CopyReference {
	try {
		id = readQuotedString(id);
		attribute = readQuotedString(attribute);
	} catch {
		throw new SyntaxError('Invalid quoted string in copy arguments.');
	}
	if (!attribute || INVALID_HTML_ATTRIBUTE_CHARACTER.test(maskParameters(attribute, parameters))) {
		throw new SyntaxError('Invalid HTML attribute name in copy arguments.');
	}
	return { id, attribute, text };
}

/** Reads literal copy calls and optionally checks source syntax with placeholder identifiers for parameters. */
function readExpressionParts(text: string, checkSyntax: boolean, parameters: DynamicParameters): ExpressionParts {
	const segments: (string | CopyReference)[] = [];
	let checkedText = '';
	let checkedThrough = 0;
	let copiedThrough = 0;
	let copyCount = 0;
	for (const match of text.matchAll(TOKENS)) {
		const { id, attribute, malformedCopy } = match.groups!;
		if (malformedCopy) throw new SyntaxError(INVALID_COPY_CALL);
		if (checkSyntax) {
			checkedText += maskParameters(text.slice(checkedThrough, match.index), parameters);
			// Normalize copy spacing because jsep recognizes fewer whitespace characters than the copy scanner.
			checkedText += id === undefined ? match[0] : `copy(${id}, ${attribute})`;
			checkedThrough = match.index + match[0].length;
		}
		if (id === undefined) continue;
		if (match.index > copiedThrough) segments.push(text.slice(copiedThrough, match.index));
		segments.push(readCopy(id, attribute!, match[0], parameters));
		copiedThrough = match.index + match[0].length;
		copyCount++;
	}
	if (copiedThrough < text.length) segments.push(text.slice(copiedThrough));
	if (!checkSyntax) return { segments };

	checkedText += maskParameters(text.slice(checkedThrough), parameters);
	const parsed = parseConfigurationExpression(checkedText, copyCount);
	if ('reason' in parsed) throw new SyntaxError(parsed.reason);
	return copyCount === 0 && checkedText === text ? { segments, checked: parsed.expression } : { segments };
}

/**
 * Reads a reusable definition while preserving its authored parameters and copy addresses.
 * @param element Actual configuration owner retained for diagnostics.
 * @param name Attribute name used for diagnostics and required-attribute checks.
 * @param kind Format that determines expression and list validation.
 * @param originalValue Complete attribute value before scope substitution.
 * @param checkSyntax Whether to validate the reusable source before any receiver uses it.
 * @param parameters Document-wide substitution strings used for source validation.
 * @returns Accepted definition, including empty lists, or null for a rejected scalar.
 */
export function readConfigurationDefinition(
	element: Element,
	name: string,
	kind: ConfigurationKind,
	originalValue: string,
	checkSyntax = true,
	parameters = DEFAULT_DYNAMIC_PARAMETERS,
): ConfigurationDefinition | null {
	const attribute: Exclude<CapturedAttribute, { kind: undefined }> = { kind, originalValue, resolvedValue: originalValue };
	extractConfigurationAttribute(element, name, attribute);
	const report = (offendingPart: string, error: unknown) => {
		diagnostics.error({
			source: element, attributeName: name, attributeValue: originalValue, offendingPart,
			reason: error instanceof Error ? error.message : String(error),
		});
	};
	if (attribute.kind === 'expression') {
		const text = attribute.extracted!.expressionText;
		if (text === '') {
			const required = PROVIDED_ATTRIBUTES[element.localName]?.some(([attributeName, , , rules]) =>
				attributeName === name && rules?.required);
			if (!required) return { kind: 'expression', text, parts: null };
		}
		try {
			return { kind: 'expression', text, parts: readExpressionParts(text, checkSyntax, parameters) };
		} catch (error) {
			report(text, error);
			return null;
		}
	}

	const items: (DefinitionEntry | DefinitionCopy)[] = [];
	const acceptedText: string[] = [];
	const separator = kind === 'contributions' ? ' += ' : ': ';
	for (const item of attribute.extracted!.items) {
		const text = item.kind === 'copy' ? item.expressionText : item.labelText +
			(item.expressionText === null ? '' : separator + item.expressionText);
		try {
			if (item.kind === 'copy') {
				// Extraction already checked that any text around the call is grouping parentheses.
				const reference = readExpressionParts(text, false, parameters).segments.find(part => typeof part !== 'string');
				if (!reference) throw new SyntaxError(INVALID_COPY_CALL);
				items.push({ kind: 'copy', reference });
			} else {
				const { labelText, expressionText } = item;
				if (checkSyntax) {
					const quoted = labelText[0] === '"' || labelText[0] === "'";
					const label = readListLabel(attribute.kind, quoted ? labelText : maskParameters(labelText, parameters));
					if ('reason' in label) throw new SyntaxError(label.reason);
				}
				const expression = expressionText === null ? null : readExpressionParts(expressionText, checkSyntax, parameters);
				items.push({ kind: 'entry', labelText, expressionText, expression });
			}
			acceptedText.push(text);
		} catch (error) {
			report(text, error);
		}
	}
	return { kind: attribute.kind, items, text: acceptedText.join('; ') };
}
