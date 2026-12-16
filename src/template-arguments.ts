/** Values supplied to one template when it applies its defaults and expands its content. */
export interface TemplateArguments {
	readonly matcher: RegExp;
	readonly values?: ReadonlyMap<string, string>;
}

/**
 * Prepares one template's literal, case-sensitive argument matches for discovery and expansion.
 * @param declaration The template's arguments attribute, or null when absent.
 * @returns A reusable matcher, or undefined when the template declares no strings.
 */
export function prepareTemplateArguments(declaration: string | null): RegExp | undefined {
	if (!declaration) return;
	const strings = new Set<string>();
	for (const entry of declaration.split(';')) {
		const name = entry.trim();
		if (name) strings.add(name);
	}
	if (!strings.size) return;

	// At each position the first matching alternative wins. Order the literal strings before escaping them.
	const alternatives = [...strings].sort((a, b) => b.length - a.length)
		.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
	return new RegExp(alternatives.join('|'), 'gu');
}

/**
 * Substitutes a template's arguments in one attribute value.
 * @param value Attribute text after placeholder replacement.
 * @param matcher The declaring template's prepared strings.
 * @param values Incoming values keyed by lowercased argument name, if any were supplied.
 * @param substitute Optional dynamic substitution for each incoming value in an expression or list.
 * @returns The value with each original match replaced once, including empty values for missing arguments.
 */
export function substituteTemplateArguments(
	value: string, matcher: RegExp, values?: ReadonlyMap<string, string>,
	substitute?: (value: string) => string,
): string {
	// The callback inserts even replacement patterns such as $& literally and never scans the inserted text.
	return value.replace(matcher, name => {
		const incoming = values?.get(name.toLowerCase()) ?? '';
		return substitute && incoming ? substitute(incoming) : incoming;
	});
}
