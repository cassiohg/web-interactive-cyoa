import { createStore, type StoreSetter } from '@solidjs/signals';
import type { WicElementConfiguration } from './configuration-data';
import { DEFAULT_DYNAMIC_PARAMETERS, EMPTY_SCOPE, type DynamicParameters, type IndexScope } from './configuration-scopes';
import type { Clone, Cloner, ClonerConfiguration } from './cloning';
import { diagnostics } from './diagnostics';
import type { DisplayCopiesState } from './display-copies';
import { createExpressionContext, type InstanceStateName } from './expression-evaluation';
import { createExpressionReaders } from './expression-readers';
import type { HiddenStyles } from './hidden';
import type { Increment, IncrementConfiguration } from './increments';
import type { ExclusiveGroupMember } from './reactivity-instance';
import type { PickerState } from './picker';
import type { SavedTemplate } from './template-discovery';
import type { PreparedElementConfiguration } from './template-expansion';
import type { ReactivityControls } from './reactivity';
import type { Roll } from './rolls';
import type { SummaryState } from './summary';
import { TEMPLATE_NESTING_LIMIT } from './template-nesting';

type CounterTotals = Partial<Record<string, number>>;

/** Shared default values for static instances and the base defaults for reactive instances. */
export const STATIC_INSTANCE_STATES = Object.freeze({
	selected: false, selectable: false, locked: false, forceSelected: false, hidden: false, frozen: false,
} satisfies Record<InstanceStateName, boolean>);
const NO_ELEMENT_STATES = Object.freeze({});

/** State shared by the initial document and later subtree initialization. */
export interface WicState {
	readonly templates: ReadonlyMap<string, SavedTemplate>;
	readonly keepConfigurations: boolean;
	readonly templateNestingLimit: number;
	readonly parameters: DynamicParameters;
	readonly sources: Map<string, WicElementConfiguration>;
	/** Tracks visited elements and keeps their configurations even when they have no ID. */
	readonly preparedElements: WeakMap<Element, PreparedElementConfiguration | 'other'>;
	readonly preparedScopeIds: WeakMap<Element, string>;
	readonly preparedIndexScopes: WeakMap<Element, IndexScope>;
	readonly cloners: Map<Element, Cloner>;
	readonly clones: Map<Element, Clone>;
	readonly increments: Map<Element, Increment>;
	readonly rolls: Map<Element, Roll>;
	/** Cloners and increments whose caps must be checked after reactive updates settle. */
	readonly pendingLimitChecks: Set<ClonerConfiguration | IncrementConfiguration>;
	limitCheckScheduled: boolean;
	readonly hiddenStyles: HiddenStyles;
	readonly summaries: SummaryState;
	readonly pickers: PickerState;
	readonly displayCopies: DisplayCopiesState;
	readonly setCounters: StoreSetter<CounterTotals>;
	readonly contributions: Map<string, Map<Element, number>>;
	readonly exclusiveGroups: Map<string, Map<ExclusiveGroupMember, (() => boolean) | null>>;
	readonly expressionContext: Record<string, unknown>;
	readonly expressionReaders: ReturnType<typeof createExpressionReaders>;
	readonly lookupStates: Parameters<typeof createExpressionContext>[1];
	readonly readCounterTotal: (label: string) => number;
	clicksInitialized: boolean;
	clicksEnabled: boolean;
	reactivity?: ReactivityControls;
}

let state: WicState | undefined;

/**
 * Initializes the state for one WIC lifetime and registers the saved templates as copy sources.
 * @param templates Discovered definitions keyed by browser-normalized HTML tag names.
 * @param keepConfigurations Whether to retain accepted configuration in the HTML.
 * @param templateNestingLimit Maximum active template invocations during traversal.
 * @param parameters Saved substitution strings for this WIC lifetime.
 */
export function initializeWicState(
	templates: ReadonlyMap<string, SavedTemplate>,
	keepConfigurations: boolean,
	templateNestingLimit = TEMPLATE_NESTING_LIMIT,
	parameters = DEFAULT_DYNAMIC_PARAMETERS,
): void {
	for (const observer of state?.displayCopies.observers.values() ?? []) observer.disconnect();
	// Register saved definitions so copies can find them even after their declarations are removed.
	const sources = new Map<string, WicElementConfiguration>();
	for (const template of templates.values()) {
		sources.set(template.id, {
			element: template.element, id: template.id, attributes: template.configurations, scope: EMPTY_SCOPE,
			copyable: true, receiver: false,
		});
		if (!keepConfigurations) template.element.remove();
	}

	// Keep the counter totals and expression context for the initial document and later subtrees.
	const preparedElements = new WeakMap<Element, PreparedElementConfiguration | 'other'>();
	const lookupStates: WicState['lookupStates'] = id => {
		const configuration = sources.get(id) as PreparedElementConfiguration | undefined;
		if (configuration?.kind === 'instance' && !configuration.reactive) return STATIC_INSTANCE_STATES;
		if (configuration) return configuration.state ?? NO_ELEMENT_STATES;
	};
	const [counters, setCounters] = createStore<CounterTotals>({}, { name: 'counters' });
	const readCounterTotal = (label: string) => counters[counterKey(label)] ?? 0;
	state = {
		templates, keepConfigurations, templateNestingLimit, parameters, sources,
		preparedElements, preparedScopeIds: new WeakMap(), preparedIndexScopes: new WeakMap(),
		cloners: new Map(), clones: new Map(), increments: new Map(), rolls: new Map(), hiddenStyles: new WeakMap(),
		pendingLimitChecks: new Set(), limitCheckScheduled: false,
		summaries: {
			entries: new Map(), mirrorRoots: new WeakSet(),
			excluded: new WeakSet(), pending: new Set(),
		},
		pickers: { entries: new Map(), shared: new Map(), assignments: new Map(), options: new WeakMap(), open: null },
		displayCopies: {
			roots: new WeakSet(), observers: new Map(), records: [], admitted: new Map(), blocked: new Map(),
			pending: false, scheduled: false, synchronizing: false,
		},
		setCounters, contributions: new Map(), exclusiveGroups: new Map(),
		clicksInitialized: false, clicksEnabled: false,
		expressionContext: createExpressionContext(readCounterTotal, lookupStates), lookupStates, readCounterTotal,
		expressionReaders: createExpressionReaders(),
	};
}

/**
 * Replaces one element's contribution and stages the affected counter total.
 * @param wic Shared counters and active contributions for this WIC lifetime.
 * @param configuration The element whose saved configuration supplies diagnostic context.
 * @param label Resolved label of the counter receiving the contribution.
 * @param amount Current contribution. Omit to withdraw it.
 */
export function updateCounterContribution(
	wic: WicState, configuration: WicElementConfiguration, label: string, amount?: number,
): void {
	const { element } = configuration;
	let entries = wic.contributions.get(label);
	const previous = entries?.get(element);
	if (amount === previous) return;
	if (!entries) wic.contributions.set(label, entries = new Map());
	if (amount === undefined) entries.delete(element);
	else entries.set(element, amount);
	if (!entries.size) wic.contributions.delete(label);
	if ('kind' in configuration && (configuration.kind === 'increment' || configuration.kind === 'roll')) {
		diagnostics.providedStateChange(configuration, 'contribution', amount, label);
	}

	// Apply only this contribution's change to the latest total, including earlier writes in the same batch.
	const difference = (amount ?? 0) - (previous ?? 0);
	const key = counterKey(label);
	wic.setCounters(draft => {
		const total = (draft[key] ?? 0) + difference;
		if (!Number.isFinite(total) && draft[key] !== total) {
			diagnostics.error({
				source: element, attributeName: 'contributions',
				attributeValue: configuration.attributes.get('contributions')?.originalValue ?? null,
				reason: `Counter "${label}" overflowed.`, details: { label, total },
			});
		}
		draft[key] = total;
	});
}

/** Keeps designer labels such as __proto__ away from special store property names. */
function counterKey(label: string): string {
	return `:${label}`;
}

/** Returns the state initialized for the current WIC lifetime. */
export function getWicState(): WicState {
	if (!state) throw new Error('WIC state must be initialized before preparing elements.');
	return state;
}
