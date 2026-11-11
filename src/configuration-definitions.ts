import type { AnyExpression } from 'jse-eval';
import type { CapturedAttribute, CapturedAttributes, ConfigurationKind } from './configuration-data';
import { extractConfigurationAttribute } from './configuration-extraction';
import { parseConfigurationExpression } from './configuration-parsing';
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
		/** Null for a presence-only selectable setting. */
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
		String.raw`(?<attribute>${QUOTED_STRING_PATTERN}|[^\s"'(),;]+)\s*(?:,\s*)?\)`,
	String.raw`(?<malformedCopy>${COPY_START})`,
].join('|'), 'gu');
const INVALID_HTML_ATTRIBUTE_CHARACTER = /[ "'>/=\p{Cc}\p{Cs}\p{Noncharacter_Code_Point}]/u;
const INVALID_COPY = 'Expected a direct copy call with a quoted ID and a literal attribute name.';

/** Reads the literal address without resolving any receiver's scopes or targets. */
function readCopy(id: string, attribute: string, text: string): CopyReference {
	try {
		id = readQuotedString(id);
		if (attribute[0] === '"' || attribute[0] === "'") attribute = readQuotedString(attribute);
	} catch {
		throw new SyntaxError('Invalid quoted string in copy arguments.');
	}
	if (!attribute || INVALID_HTML_ATTRIBUTE_CHARACTER.test(attribute)) {
		throw new SyntaxError('Invalid HTML attribute name in copy arguments.');
	}
	return { id, attribute, text };
}

/** Reads literal copy calls and optionally checks source syntax using placeholder operands and identifiers. */
function readExpressionParts(text: string, checkSyntax: boolean): ExpressionParts {
	const segments: (string | CopyReference)[] = [];
	let masked = '';
	let checkedThrough = 0;
	let copiedThrough = 0;
	for (const match of text.matchAll(TOKENS)) {
		const { id, attribute, malformedCopy } = match.groups!;
		if (malformedCopy) throw new SyntaxError(INVALID_COPY);
		if (checkSyntax) {
			masked += text.slice(checkedThrough, match.index).replaceAll('@', '_');
			checkedThrough = match.index + match[0].length;
		}
		if (id === undefined) {
			if (checkSyntax) masked += match[0]; // Quoted strings can contain copy-like text.
			continue;
		}
		if (match.index > copiedThrough) segments.push(text.slice(copiedThrough, match.index));
		segments.push(readCopy(id, attribute!, match[0]));
		copiedThrough = match.index + match[0].length;
		if (checkSyntax) masked += '(0)'; // An expression copy supplies exactly one grouped operand.
	}
	if (copiedThrough < text.length) segments.push(text.slice(copiedThrough));
	if (!checkSyntax) return { segments };

	masked += text.slice(checkedThrough).replaceAll('@', '_');
	const parsed = parseConfigurationExpression(masked);
	if ('reason' in parsed) throw new SyntaxError(parsed.reason);
	return masked === text ? { segments, checked: parsed.expression } : { segments };
}

/**
 * Reads a reusable definition while preserving its authored parameters and copy addresses.
 * @param element Actual configuration owner retained for diagnostics.
 * @param name Attribute name, including the name used to recognize presence-only selectable.
 * @param kind Format that determines expression and list validation.
 * @param originalValue Complete attribute value before scope substitution.
 * @param checkSyntax Whether to validate the reusable source before any receiver uses it.
 * @returns Accepted definition, including empty lists, or null for a rejected scalar.
 */
export function readConfigurationDefinition(
	element: Element,
	name: string,
	kind: ConfigurationKind,
	originalValue: string,
	checkSyntax = true,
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
		if (name === 'selectable' && text === '') return { kind: 'expression', text, parts: null };
		try {
			return { kind: 'expression', text, parts: readExpressionParts(text, checkSyntax) };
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
				const reference = readExpressionParts(text, false).segments.find(part => typeof part !== 'string');
				if (!reference) throw new SyntaxError(INVALID_COPY);
				items.push({ kind: 'copy', reference });
			} else {
				const { labelText, expressionText } = item;
				if (checkSyntax) {
					const quoted = labelText[0] === '"' || labelText[0] === "'";
					const label = readListLabel(attribute.kind, quoted ? labelText : labelText.replaceAll('@', '_'));
					if ('reason' in label) throw new SyntaxError(label.reason);
				}
				const expression = expressionText === null ? null : readExpressionParts(expressionText, checkSyntax);
				items.push({ kind: 'entry', labelText, expressionText, expression });
			}
			acceptedText.push(text);
		} catch (error) {
			report(text, error);
		}
	}
	return { kind: attribute.kind, items, text: acceptedText.join('; ') };
}

/**
 * Reads captured definitions after traversal. Inert sources get a syntax check without a receiving scope.
 * @param owners Owners captured during the current traversal, in visitation order.
 */
export function readConfigurationDefinitions(
	owners: readonly { readonly element: Element; readonly attributes: CapturedAttributes; readonly receiver: boolean }[],
): void {
	// Reuse checked definitions, including inherited ones and null results for rejected syntax.
	for (const owner of owners) {
		for (const [name, attribute] of owner.attributes) {
			if (!attribute.kind || attribute.definition !== undefined) continue;
			attribute.definition = readConfigurationDefinition(
				owner.element, name, attribute.kind, attribute.originalValue, !owner.receiver,
			);
		}
	}
}
