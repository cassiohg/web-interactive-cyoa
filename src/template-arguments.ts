import { diagnostics } from './diagnostics';
import { QUOTED_STRING_PATTERN, readQuotedString } from './label-validation';

const separators = new RegExp(QUOTED_STRING_PATTERN + '|[;:]', 'gu');

function decodeField(text: string): string {
	const field = text.trim();
	return field.startsWith('"') || field.startsWith("'") ? readQuotedString(field) : field;
}

/**
 * Parses one source before any substitution can introduce separators or change names.
 * @param element Declaration or instance that supplies the attribute.
 * @param attributeName Declarations allow a name alone while assignments require a colon.
 * @returns The last valid value for each decoded name, or undefined for no valid entries.
 */
export function readTemplateArguments(
	element: Element, attributeName: 'arguments' | 'with',
): Map<string, string> | undefined {
	const attributeValue = element.getAttribute(attributeName);
	if (!attributeValue) return;
	let entries: Map<string, string> | undefined;
	let start = 0;
	let colon = -1;

	// Complete strings consume their own separators. The final semicolon also closes an unterminated entry.
	for (const match of (attributeValue + ';').matchAll(separators)) {
		if (match[0] === ':') {
			if (colon < 0) colon = match.index;
			continue;
		}
		if (match[0] !== ';') continue;
		const entry = attributeValue.slice(start, match.index).trim();
		if (entry) {
			try {
				if (colon < 0 && attributeName === 'with') throw new SyntaxError('A with entry requires a colon.');
				const name = decodeField(attributeValue.slice(start, colon < 0 ? match.index : colon));
				if (!name) throw new SyntaxError('An argument requires a nonempty name.');
				const value = colon < 0 ? '' : decodeField(attributeValue.slice(colon + 1, match.index));
				(entries ??= new Map()).set(name, value);
			} catch (error) {
				if (!(error instanceof SyntaxError)) throw error;
				diagnostics.error({
					source: element, attributeName, attributeValue, offendingPart: entry, reason: error.message,
				});
			}
		}
		start = match.index + 1;
		colon = -1;
	}
	return entries;
}

/** Values supplied to one template when it applies its defaults and expands its content. */
export interface TemplateArguments {
	readonly matcher: RegExp;
	readonly values?: ReadonlyMap<string, string>;
}

/**
 * Prepares one template's literal, case-sensitive argument matches for discovery and expansion.
 * @param strings Unique decoded names declared by the template.
 * @returns A reusable matcher.
 */
export function prepareTemplateArguments(strings: Iterable<string>): RegExp {
	// At each position the first matching alternative wins. Order the literal strings before escaping them.
	const alternatives = [...strings].sort((a, b) => b.length - a.length)
		.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
	return new RegExp(alternatives.join('|'), 'gu');
}

/**
 * Substitutes a template's arguments in one attribute value.
 * @param value Attribute text after placeholder replacement.
 * @param matcher The declaring template's prepared strings.
 * @param values Incoming values keyed by exact argument name, if any were supplied.
 * @param substitute Optional dynamic substitution for each incoming value in an expression or list.
 * @returns The value with each original match replaced once, including empty values for missing arguments.
 */
export function substituteTemplateArguments(
	value: string, matcher: RegExp, values?: ReadonlyMap<string, string>,
	substitute?: (value: string) => string,
): string {
	// The callback inserts even replacement patterns such as $& literally and never scans the inserted text.
	return value.replace(matcher, name => {
		const incoming = values?.get(name) ?? '';
		return substitute && incoming ? substitute(incoming) : incoming;
	});
}
