import { diagnostics } from './diagnostics';

/** Shared ancestor chain with the normalized dynamic prefix prepared once when traversal establishes a scope. */
export interface ScopeContext {
	readonly parent: ScopeContext | null;
	readonly prefix: string;
	readonly depth: number;
	/** Quotes or escapes in any ancestor prefix can change an expression's token boundaries. */
	readonly syntaxSensitive: boolean;
}

export const EMPTY_SCOPE: ScopeContext = { parent: null, prefix: '', depth: 0, syntaxSensitive: false };

/** Child contexts indexed by their parent and resolved scope ID. */
export type ScopeCache = WeakMap<ScopeContext, Map<string, ScopeContext>>;

/**
 * Looks up or creates the child context for a resolved scope ID.
 * @param children Cache shared by calls that need to reuse equivalent contexts.
 * @param parent Context for the enclosing scope.
 * @param id Resolved ID of the scope to append.
 * @returns Interned child context.
 */
export function extendScope(children: ScopeCache, parent: ScopeContext, id: string): ScopeContext {
	let siblings = children.get(parent);
	if (!siblings) children.set(parent, siblings = new Map());
	let scope = siblings.get(id);
	if (!scope) {
		scope = {
			parent, prefix: `${id.replaceAll('-', '_')}__`, depth: parent.depth + 1,
			syntaxSensitive: parent.syntaxSensitive || /['"\\]/.test(id),
		};
		siblings.set(id, scope);
	}
	return scope;
}

/**
 * Creates a private scope cache for a caller that builds its own scope chains.
 * @returns A function extending an existing ancestor chain with one resolved scope ID.
 */
export function createScopeFactory(): (parent: ScopeContext, id: string) => ScopeContext {
	const children: ScopeCache = new WeakMap();
	return (parent, id) => extendScope(children, parent, id);
}

/**
 * Replaces original @ runs using saved ancestor prefixes; inserted text is never substituted again.
 * @param value Text to bind in the receiver's enclosing scopes.
 * @param scope Nearest enclosing scope, excluding the receiver itself.
 * @param element Actual configuration source for diagnostics.
 * @param attributeName Source attribute name.
 * @param originalValue Complete authored attribute value when value is only one expression part or label.
 * @returns Substituted text, using __ and reporting an error when the requested scope is missing.
 */
export function substituteScopeValue(
	value: string,
	scope: ScopeContext,
	element: Element,
	attributeName: string,
	originalValue = value,
): string {
	return value.replace(/@+/g, run => {
		let selected = scope;
		for (let depth = 1; depth < run.length && selected.parent; depth++) selected = selected.parent;
		if (run.length > scope.depth) {
			diagnostics.error({
				source: element, attributeName, attributeValue: originalValue, offendingPart: run,
				reason: 'Dynamic parameter scope depth exceeds the available ancestor scopes.',
				details: { requestedDepth: run.length, availableDepth: scope.depth },
			});
			return '__';
		}
		return selected.prefix;
	});
}
