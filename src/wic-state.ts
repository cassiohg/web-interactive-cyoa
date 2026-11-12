import type { ConfigurationOwner } from './expression-copying';
import { EMPTY_SCOPE, type ScopeCache } from './configuration-scopes';
import type { PreparedControl } from './provided-elements-references-validation';
import type { SavedTemplate } from './template-discovery';
import { TEMPLATE_NESTING_LIMIT } from './template-nesting';

/** State shared by the initial document and later subtree initialization. */
export interface WicState {
	readonly templates: ReadonlyMap<string, SavedTemplate>;
	readonly keepConfigurations: boolean;
	readonly templateNestingLimit: number;
	readonly sources: Map<string, ConfigurationOwner>;
	/** Tracks visited elements, distinguishes instances, and saves controls even when they have no ID. */
	readonly preparedElements: WeakMap<Element, 'instance' | 'other' | PreparedControl>;
	readonly preparedScopeIds: WeakMap<Element, string>;
	readonly scopeCache: ScopeCache;
}

let state: WicState | undefined;

/**
 * Initializes the state for one WIC lifetime and registers the saved templates as copy sources.
 * @param templates Discovered definitions keyed by browser-normalized HTML tag names.
 * @param keepConfigurations Whether to retain accepted configuration in the HTML.
 * @param templateNestingLimit Maximum active template invocations during traversal.
 */
export function initializeWicState(
	templates: ReadonlyMap<string, SavedTemplate>,
	keepConfigurations: boolean,
	templateNestingLimit = TEMPLATE_NESTING_LIMIT,
): void {
	// Register saved definitions so copies can find them even after their declarations are removed.
	const sources = new Map<string, ConfigurationOwner>();
	for (const template of templates.values()) {
		sources.set(template.id, {
			element: template.element, id: template.id, attributes: template.configurations, scope: EMPTY_SCOPE,
			copyable: true, receiver: false,
		});
		if (!keepConfigurations) template.element.remove();
	}

	// Start with empty traversal bookkeeping for this lifetime.
	state = {
		templates, keepConfigurations, templateNestingLimit, sources,
		preparedElements: new WeakMap(), preparedScopeIds: new WeakMap(), scopeCache: new WeakMap(),
	};
}

/** Returns the state initialized for the current WIC lifetime. */
export function getWicState(): WicState {
	if (!state) throw new Error('WIC state must be initialized before preparing elements.');
	return state;
}
