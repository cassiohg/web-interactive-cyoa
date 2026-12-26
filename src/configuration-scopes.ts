import { FUNCTION_ARITIES, type ConfigurationKind } from './configuration-data';
import { diagnostics } from './diagnostics';
import { DEFAULT_SUBSTITUTION_STRINGS, type SubstitutionStrings } from './settings';

/** Shared ancestor chain with the exact and normalized IDs prepared once when traversal establishes a scope. */
export interface ScopeContext {
	readonly parent: ScopeContext | null;
	readonly id: string;
	readonly normalized: string;
	readonly depth: number;
	/** Values at the receiver's visit, ordered from outermost index scope to nearest. */
	readonly indexValues?: readonly number[];
}

export const EMPTY_SCOPE: ScopeContext = { parent: null, id: '', normalized: '', depth: 0 };

/** Next index stored for the lifetime of the element establishing the scope. */
export interface IndexScope {
	next: number;
}

/** Literal substitution strings and a shared matcher for their consecutive runs. */
export interface DynamicParameters {
	readonly strings: SubstitutionStrings;
	/** The first group is present for scope parameter runs. */
	readonly runs: RegExp;
}

/** Compiles the document's substitution strings once for preparation and copy resolution. */
export function createDynamicParameters(strings: SubstitutionStrings): DynamicParameters {
	const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const runs = new RegExp(`((?:${escape(strings.scope)})+)|(?:${escape(strings.index)})+`, 'gu');
	return { strings, runs };
}

export const DEFAULT_DYNAMIC_PARAMETERS = createDynamicParameters(DEFAULT_SUBSTITUTION_STRINGS);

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
		let normalized = id.replace(/[^$\u200c\u200d\p{ID_Continue}]/gu, '_');
		if (/^\p{Nd}/u.test(normalized) || normalized === 'true' || normalized === 'false' || FUNCTION_ARITIES[normalized]) {
			normalized = '_' + normalized;
		}
		scope = { parent, id, normalized, depth: parent.depth + 1 };
		siblings.set(id, scope);
	}
	return scope;
}

/**
 * Replaces runs using saved ancestor IDs and indexes, leaving inserted text literal.
 * @param value Text to bind in the receiver's enclosing scopes.
 * @param scope Scope IDs and index values saved at the receiver's visit.
 * @param element Actual configuration source for diagnostics.
 * @param attributeName Source attribute name.
 * @param originalValue Complete authored attribute value when value is only one expression part or label.
 * @param parameters Shared substitution matcher for the document.
 * @param kind Receiving expression or list format, when applicable.
 * @param position Quoting and expression state shared across failed copies in one list.
 * @returns Substituted text, reporting an error and using the fallback for a missing scope.
 */
export function substituteParameterValue(
	value: string,
	scope: ScopeContext,
	element: Element,
	attributeName: string,
	originalValue = value,
	parameters = DEFAULT_DYNAMIC_PARAMETERS,
	kind?: ConfigurationKind | 'counter',
	position?: { quote: string; escaped: boolean; expression: boolean },
): string {
	const sharedPosition = position;
	let scanned = 0;
	let result = '';
	let start = 0;

	// Only the original text supplies runs. Earlier output supplies syntax for the next scope occurrence.
	for (const match of value.matchAll(parameters.runs)) {
		result += value.slice(start, match.index);
		start = match.index + match[0].length;
		result += replacement(match[0], match[1]);
	}
	result += value.slice(start);
	if (sharedPosition) scan(sharedPosition);
	return result;

	function replacement(run: string, scopeRun?: string): string {
		const indexParameter = scopeRun === undefined;
		const requestedDepth = run.length / (indexParameter ? parameters.strings.index : parameters.strings.scope).length;
		const availableDepth = indexParameter ? scope.indexValues?.length ?? 0 : scope.depth;
		if (requestedDepth > availableDepth) {
			diagnostics.error({
				source: element, attributeName, attributeValue: originalValue, offendingPart: run,
				reason: indexParameter
					? 'Dynamic parameter index depth exceeds the available ancestor index scopes.'
					: 'Dynamic parameter scope depth exceeds the available ancestor scopes.',
				details: { requestedDepth, availableDepth },
			});
			return indexParameter ? '0' : '__';
		}
		if (indexParameter) return String(scope.indexValues![availableDepth - requestedDepth]);
		let selected = scope;
		for (let depth = 1; depth < requestedDepth; depth++) selected = selected.parent!;
		if (!kind || kind === 'link') return selected.id;
		if (kind === 'counter' || kind === 'contributions' || kind === 'tallies') return selected.normalized;
		position ??= { quote: '', escaped: false, expression: kind === 'expression' };
		scan(position);
		return position.expression && !position.quote ? selected.normalized : selected.id;
	}

	// A failed copy interrupts matches, while quotes can still determine which later semicolon ends its item.
	function scan(state: NonNullable<typeof position>): void {
		for (; scanned < result.length; scanned++) {
			const character = result[scanned];
			if (state.quote) {
				if (state.escaped) state.escaped = false;
				else if (character === '\\') state.escaped = true;
				else if (character === state.quote) state.quote = '';
			} else if (character === '"' || character === "'") state.quote = character;
			else if (character === ':') state.expression = true;
			else if (character === ';' && kind !== 'expression') state.expression = false;
		}
	}
}
