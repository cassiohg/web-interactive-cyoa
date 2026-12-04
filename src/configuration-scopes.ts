import { diagnostics } from './diagnostics';
import { DEFAULT_SUBSTITUTION_STRINGS, type SubstitutionStrings } from './configuration-settings';

/** Shared ancestor chain with the normalized dynamic prefix prepared once when traversal establishes a scope. */
export interface ScopeContext {
	readonly parent: ScopeContext | null;
	readonly prefix: string;
	readonly depth: number;
	/** Values at the receiver's visit, ordered from outermost index scope to nearest. */
	readonly indexValues?: readonly number[];
}

export const EMPTY_SCOPE: ScopeContext = { parent: null, prefix: '', depth: 0 };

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
		scope = {
			parent, prefix: `_${id.replaceAll('-', '_')}_`, depth: parent.depth + 1,
		};
		siblings.set(id, scope);
	}
	return scope;
}

/** Records the enclosing depths addressed by index parameters in one original value. */
export function collectIndexDepths(value: string, parameters: DynamicParameters, depths: Set<number>): void {
	if (!value.includes(parameters.strings.index)) return;
	for (const [run, scopeRun] of value.matchAll(parameters.runs)) {
		if (scopeRun === undefined) depths.add(run!.length / parameters.strings.index.length);
	}
}

/** Masks unquoted parameters for source syntax checks without assigning receiver values. */
export function maskParameters(value: string, parameters: DynamicParameters): string {
	return value.replace(parameters.runs, (run, scopeRun) =>
		scopeRun === undefined ? '0' : '_'.repeat(run.length / parameters.strings.scope.length));
}

/**
 * Replaces runs using saved ancestor prefixes and indexes, leaving inserted text literal.
 * @param value Text to bind in the receiver's enclosing scopes.
 * @param scope Scope prefixes and index values saved at the receiver's visit.
 * @param element Actual configuration source for diagnostics.
 * @param attributeName Source attribute name.
 * @param originalValue Complete authored attribute value when value is only one expression part or label.
 * @param parameters Shared substitution matcher for the document.
 * @returns Substituted text, reporting an error and using the fallback for a missing scope.
 */
export function substituteParameterValue(
	value: string,
	scope: ScopeContext,
	element: Element,
	attributeName: string,
	originalValue = value,
	parameters = DEFAULT_DYNAMIC_PARAMETERS,
): string {
	return value.replace(parameters.runs, (run, scopeRun) => {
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
		return selected.prefix;
	});
}
