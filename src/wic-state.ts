import { createStore, type StoreSetter } from '@solidjs/signals';
import type { WicElementConfiguration } from './configuration-data';
import { DEFAULT_DYNAMIC_PARAMETERS, EMPTY_SCOPE, type DynamicParameters, type IndexScope } from './configuration-scopes';
import type { Clone, Cloner, ClonerConfiguration } from './cloning';
import { MAX_COUNTER_CONTRIBUTION } from './constants';
import { diagnostics } from './diagnostics';
import { createDisplayCopiesState, type DisplayCopiesState } from './display-copies';
import { createExpressionContext, type InstanceStateName } from './expression-evaluation';
import { createExpressionReaders, isValidCounterContribution } from './expression-readers';
import type { HiddenStyles } from './hidden';
import type { Increment, IncrementConfiguration } from './increments';
import type { ExclusiveGroupMember } from './reactivity-instance';
import type { PickerState } from './picker';
import type { SavedTemplate } from './template-discovery';
import type { PreparedElementConfiguration } from './template-expansion';
import type { ReactivityControls } from './reactivity';
import type { RerollConfiguration, Roll, RollConfiguration } from './rolls';
import type { ShowAnimationState } from './show-animations';
import type { PairedShows } from './shows';
import type { SummaryState } from './summary';
import { createTallyStore } from './tallies';
import { TEMPLATE_NESTING_LIMIT } from './template-nesting';

type CounterTotals = Partial<Record<string, number>>;
type CounterContributions = Map<Element | RollCounterContribution, number>;

// A rounded total can conceal part of an active contribution. The marker expires with the counter's last entry.
const totalsWithRounding = new WeakSet<CounterContributions>();

/** Identifies a contribution or list owned by a wic-roll, even when its source is a removed wic-reroll. */
export interface RollCounterContribution {
	readonly configuration: RollConfiguration | RerollConfiguration;
	readonly owner: Element;
	readonly attributeName: 'counter' | 'contributions';
}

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
	readonly showTargets: Map<Element, PairedShows>;
	readonly showAnimations: ShowAnimationState;
	/** Cloners and increments whose caps must be checked after reactive updates settle. */
	readonly pendingLimitChecks: Set<ClonerConfiguration | IncrementConfiguration>;
	limitCheckScheduled: boolean;
	readonly hiddenStyles: HiddenStyles;
	readonly summaries: SummaryState;
	readonly pickers: PickerState;
	readonly displayCopies: DisplayCopiesState;
	readonly setCounters: StoreSetter<CounterTotals>;
	readonly setTallies: ReturnType<typeof createTallyStore>['setTallies'];
	readonly contributions: Map<string, CounterContributions>;
	readonly exclusiveGroups: Map<string, Map<ExclusiveGroupMember, (() => boolean) | null>>;
	readonly expressionContext: Record<string, unknown>;
	readonly expressionReaders: ReturnType<typeof createExpressionReaders>;
	readonly lookupStates: Parameters<typeof createExpressionContext>[1];
	readonly readCounterTotal: (label: string) => number;
	readonly readTallyCount: (label: string, value: number) => number;
	clicksInitialized: boolean;
	clicksEnabled: boolean;
	rollAnimation?: {
		timer: ReturnType<typeof setInterval>;
		numbers: Map<Roll, number>;
		finish: (() => void)[];
	};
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
	if (state?.rollAnimation) clearInterval(state.rollAnimation.timer);
	for (const observer of state?.displayCopies.observers.values() ?? []) observer.disconnect();
	// Register saved definitions so copies can find them even after their declarations are removed.
	const sources = new Map<string, WicElementConfiguration>();
	for (const template of templates.values()) {
		sources.set(template.id, {
			element: template.element, id: template.id, attributes: template.configurations, scope: EMPTY_SCOPE,
			receiver: false,
		});
		if (!keepConfigurations) template.element.remove();
	}

	// Keep the counter and tally totals and expression context for the initial document and later subtrees.
	const preparedElements = new WeakMap<Element, PreparedElementConfiguration | 'other'>();
	const lookupStates: WicState['lookupStates'] = id => {
		const configuration = sources.get(id) as PreparedElementConfiguration | undefined;
		if (configuration?.kind === 'instance' && !configuration.reactive) return STATIC_INSTANCE_STATES;
		if (configuration) return configuration.state ?? NO_ELEMENT_STATES;
	};
	const [counters, setCounters] = createStore<CounterTotals>({}, { name: 'counters' });
	const readCounterTotal = (label: string) => counters[counterKey(label)] ?? 0;
	const { setTallies, readTallyCount } = createTallyStore();
	state = {
		templates, keepConfigurations, templateNestingLimit, parameters, sources,
		preparedElements, preparedScopeIds: new WeakMap(), preparedIndexScopes: new WeakMap(),
		cloners: new Map(), clones: new Map(), increments: new Map(), rolls: new Map(), hiddenStyles: new WeakMap(),
		showTargets: new Map(), showAnimations: new WeakMap(),
		pendingLimitChecks: new Set(), limitCheckScheduled: false,
		summaries: {
			entries: new Map(), mirrorRoots: new WeakSet(),
			excluded: new WeakSet(), pending: new Set(),
		},
		pickers: { entries: new Map(), shared: new Map(), assignments: new Map(), options: new WeakMap(), open: null },
		displayCopies: createDisplayCopiesState(),
		setCounters, setTallies, contributions: new Map(), exclusiveGroups: new Map(),
		clicksInitialized: false, clicksEnabled: false,
		expressionContext: createExpressionContext(readCounterTotal, lookupStates, readTallyCount),
		lookupStates, readCounterTotal, readTallyCount,
		expressionReaders: createExpressionReaders(),
	};
}

/** Replacing or withdrawing an amount must leave a sum of the active amounts, even after a rounded addition. */
function updatedCounterTotal(
	entries: CounterContributions, current: number, previous: number | undefined, amount: number | undefined,
): number {
	// An overflowed total persists until global reset. Otherwise, only safe integer changes can always use a difference.
	if (!Number.isFinite(current)) return current;
	if (amount !== undefined && !Number.isSafeInteger(amount)) totalsWithRounding.add(entries);
	if (previous !== undefined && totalsWithRounding.has(entries)) {
		let total = 0;
		for (const value of entries.values()) total += value;
		return total;
	}

	// A new contribution comes last in the same order used above, so adding it never requires a second traversal.
	const total = current + ((amount ?? 0) - (previous ?? 0));
	if (!Number.isSafeInteger(total)) totalsWithRounding.add(entries);
	return total;
}

/**
 * Replaces one contribution and stages the affected counter total.
 * @param wic Shared counters and active contributions for this WIC lifetime.
 * @param source The saved configuration or identity of a wic-roll contribution, supplying diagnostic context and key.
 * @param label Resolved label of the counter receiving the contribution.
 * @param amount Current contribution. Omit to withdraw it.
 */
export function updateCounterContribution(
	wic: WicState, source: WicElementConfiguration | RollCounterContribution, label: string, amount?: number,
): void {
	const configuration = 'configuration' in source ? source.configuration : source;
	const { element } = configuration;
	const contribution = 'configuration' in source ? source : element;
	let entries = wic.contributions.get(label);
	const previous = entries?.get(contribution);
	if (amount === previous) return;
	if (!entries) wic.contributions.set(label, entries = new Map());
	if (amount === undefined) entries.delete(contribution);
	else entries.set(contribution, amount);
	if (!entries.size) wic.contributions.delete(label);
	logCounterContributionChange(configuration, label, amount);

	// The draft includes earlier writes in this batch, including other contributions to the same label.
	const key = counterKey(label);
	wic.setCounters(draft => {
		const total = updatedCounterTotal(entries, draft[key] ?? 0, previous, amount);
		if (!Number.isFinite(total) && draft[key] !== total) {
			const attributeName = 'attributeName' in source ? source.attributeName : 'contributions';
			diagnostics.error({
				source: element, attributeName,
				attributeValue: configuration.attributes.get(attributeName)?.originalValue ?? null,
				reason: `Counter "${label}" overflowed.`, details: { label, total },
			});
		}
		draft[key] = total;
	});
}

/**
 * Applies a counted list's per-click amount, checking the product before writing it.
 * @param wic Shared counters and active contributions for this WIC lifetime.
 * @param source The saved configuration or identity owned by a wic-roll for the contribution list.
 * @param label Resolved counter label.
 * @param count Current signed increment count, count of considered results, or count of considered skips.
 * @param amountPerClick Current validated amount per click; unused when the count is zero.
 */
export function updateCountedCounterContribution(
	wic: WicState, source: WicElementConfiguration | RollCounterContribution, label: string,
	count: number, amountPerClick: number,
): void {
	let amount = count === 0 ? undefined : count * amountPerClick;
	if (amount !== undefined && !isValidCounterContribution(amount)) {
		const configuration = 'configuration' in source ? source.configuration : source;
		diagnostics.error({
			source: configuration.element, attributeName: 'contributions',
			attributeValue: configuration.attributes.get('contributions')!.originalValue, offendingPart: label,
			reason: `Expected a finite counter contribution with magnitude at most ${MAX_COUNTER_CONTRIBUTION}.`,
			details: { label, count, value: amount },
		});
		amount = 0;
	}
	updateCounterContribution(wic, source, label, amount);
}

/**
 * Reports a provided element's changed counter contribution, including a global reset withdrawal.
 * @param configuration The saved configuration of the source of the contribution.
 * @param label The counter receiving the contribution.
 * @param amount Current contribution. Omit to report a withdrawal.
 */
export function logCounterContributionChange(configuration: WicElementConfiguration, label: string, amount?: number): void {
	if ('kind' in configuration && (configuration.kind === 'increment' || configuration.kind === 'roll' ||
		configuration.kind === 'reroll')) {
		diagnostics.providedStateChange(configuration, 'contribution', amount, label);
	}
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
