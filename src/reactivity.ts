import {
	createEffect, createMemo, createRoot, createSignal, createStore, flush, onCleanup, runWithOwner, untrack,
} from '@solidjs/signals';
import { applyClonerFrozen, applyClonerLimit, enforceClonerLimit, type ClonerConfiguration } from './cloning';
import type { WicElementConfiguration } from './configuration-data';
import { diagnostics } from './diagnostics';
import { requestDisplayUpdate, synchronizeDisplayCopies } from './display-copies';
import {
	createExpressionContext, getConstantExpressionValue, INSTANCE_STATE_NAMES, type ExpressionValue, type InstanceStateName,
} from './expression-evaluation';
import { readsSavedState } from './expression-parsing';
import {
	createExpressionValueReader, registerExpressionEffect, registerProspectiveContext, type ExpressionSource,
} from './expression-readers';
import { setHidden } from './hidden';
import {
	applyIncrementColor, applyIncrementFrozen, applyIncrementLimit, applyIncrementLocks, enforceIncrementLimit,
	type IncrementConfiguration,
} from './increments';
import { setPickerFrozen } from './picker';
import type { PreparedElementConfiguration, PreparedInstanceConfiguration } from './template-expansion';
import { getWicState, STATIC_INSTANCE_STATES, updateCounterContribution, type WicState } from './wic-state';

type InstanceStates = Record<InstanceStateName, boolean>;

const CLASS_STATES = ['frozen', 'selected', 'selectable', 'locked', 'forceSelected'] as const;
type ClassState = typeof CLASS_STATES[number];

/** Shared activation signals retained for one WIC lifetime. */
export interface ReactivityControls {
	readonly evaluationEnabled: () => boolean;
	readonly freezeEnabled: () => boolean;
	readonly enableEvaluation: (enabled: boolean) => void;
	readonly enableFreeze: (enabled: boolean) => void;
}

/** The readable lock state and its publisher for a named provided element. */
export interface LockState {
	state?: { readonly locked: boolean };
	setLocked?: (locked: boolean) => void;
}

/** Makes a provided element's initial lock readable by saved ID. */
export function initializeLockedState(configuration: WicElementConfiguration & LockState, locked: boolean): void {
	if (configuration.id === null) return;
	const [readLocked, setLocked] = createSignal(locked, { name: `locked (#${configuration.id})` });
	configuration.state = { get locked() { return readLocked(); } };
	configuration.setLocked = setLocked;
}

/** Publishes a provided element's lock to expressions and to its DOM class. */
export function applyLockedState(configuration: WicElementConfiguration & LockState, locked: boolean): void {
	configuration.setLocked?.(locked);
	configuration.element.classList.toggle('locked', locked);
}

/** One instance's selection operations shared by all of its exclusive groups. */
export interface ExclusiveGroupMember {
	readonly canDeselect: () => boolean;
	readonly deselect: () => void;
}

/** Creates the shared signals on first use so later initialization calls use the same controls. */
function getReactivityControls(state: WicState): ReactivityControls {
	if (!state.reactivity) {
		const [evaluationEnabled, enableEvaluation] = createSignal(false, { name: 'evaluationEnabled' });
		const [freezeEnabled, enableFreeze] = createSignal(false, { name: 'freezeEnabled' });
		state.reactivity = { evaluationEnabled, enableEvaluation, freezeEnabled, enableFreeze };
	}
	return state.reactivity;
}

/** Disables WIC clicks, expression and freeze evaluation, then drains the disabled phase. */
export function pauseReactivity(): void {
	const wic = getWicState();
	wic.clicksEnabled = false;
	const { enableEvaluation, enableFreeze } = getReactivityControls(wic);
	runWithOwner(null, () => {
		enableEvaluation(false);
		enableFreeze(false);
		flush();
	});
}

/**
 * Queues a cap check for the current document after Solid applies its pending updates.
 * @param state The shared document state that owns pending checks.
 * @param configuration The cloner or increment whose count may exceed its cap.
 */
export function queueLimitCheck(state: WicState, configuration: ClonerConfiguration | IncrementConfiguration): void {
	state.pendingLimitChecks.add(configuration);
	if (state.limitCheckScheduled) return;
	state.limitCheckScheduled = true;
	queueMicrotask(() => {
		try {
			if (getWicState() === state && state.pendingLimitChecks.size) settleReactivity(state);
		} finally {
			state.limitCheckScheduled = false;
		}
	});
}

/**
 * Settles reactive updates and any pending limit reductions before restoring click handling.
 * @param state The WIC lifetime whose updates are settling.
 */
export function settleReactivity(state: WicState): void {
	// Reactive DOM changes can invoke authored callbacks. Hold WIC clicks until updates and reductions settle.
	const { clicksEnabled } = state;
	state.clicksEnabled = false;
	try {
		flush();
		if (untrack(() => state.reactivity?.evaluationEnabled())) {
			// A batch can change either kind of cap. Flush before considering the next queued check.
			for (const configuration of state.pendingLimitChecks) {
				state.pendingLimitChecks.delete(configuration);
				const changed = configuration.kind === 'cloner'
					? enforceClonerLimit(state, configuration) : enforceIncrementLimit(state, configuration);
				if (changed) flush();
			}
		}
	} finally {
		state.clicksEnabled = clicksEnabled;
		if (clicksEnabled && (state.displayCopies.pending || state.summaries.pending.size)) requestDisplayUpdate(state);
	}
}

/** Settles expressions and DOM effects, then freeze evaluation, before enabling WIC clicks. */
export function activateReactivity(): void {
	const wic = getWicState();
	const { enableEvaluation, enableFreeze } = getReactivityControls(wic);
	runWithOwner(null, () => {
		enableEvaluation(true);
		settleReactivity(wic);
		enableFreeze(true);
		settleReactivity(wic);
	});
	synchronizeDisplayCopies(wic);
	wic.clicksEnabled = true;
}

/**
 * Registers one element's reactive behavior after its expressions have been resolved.
 * @param configuration Prepared instance or provided element.
 * @param state Shared counters and saved element indexes.
 * @param removeCounterChildren Cleans up the counter's children before its display replaces them.
 */
export function setupReactivity(
	configuration: PreparedElementConfiguration, state: WicState, removeCounterChildren: (counter: Element) => void,
): void {
	const reactiveCloner = configuration.kind === 'cloner' && (
		configuration.attributes.get('limit')?.resolved?.kind === 'expression' ||
		configuration.attributes.get('freeze')?.resolved?.kind === 'expression');
	const reactive = configuration.kind === 'instance' ? configuration.reactive :
		reactiveCloner || configuration.kind === 'increment' || configuration.kind === 'picker' ||
		configuration.element.localName === 'wic-counter';
	if (!reactive) return;
	const { evaluationEnabled, freezeEnabled } = getReactivityControls(state);

	// Own each element separately so WIC can remove it without stopping the rest of the document.
	configuration.disposeReactivity = createRoot(dispose => {
		onCleanup(() => {
			configuration.disposeReactivity = undefined;
			if (configuration.kind === 'instance') {
				configuration.toggleSelection = undefined;
				configuration.changeSelection = undefined;
				configuration.state = undefined;
				configuration.mutableStates = undefined;
				configuration.setState = undefined;
			} else if (configuration.kind === 'cloner' || configuration.kind === 'increment') {
				configuration.frozenSignal = undefined;
			}
		});
		if (configuration.kind === 'instance') {
			setupInstanceReactivity(configuration, state, evaluationEnabled, freezeEnabled);
		} else if (configuration.kind === 'cloner') {
			setupClonerReactivity(configuration, state, evaluationEnabled, freezeEnabled);
		} else if (configuration.kind === 'increment') {
			setupIncrementReactivity(configuration, state, evaluationEnabled, freezeEnabled);
		} else if (configuration.kind === 'picker') {
			const readFreeze = createExpressionReader(configuration, 'freeze', state);
			createEffect(() => freezeEnabled() ? Boolean(readFreeze?.()) : undefined, frozen => {
				if (frozen !== undefined) setPickerFrozen(state, configuration, frozen);
			}, { name: debugName(configuration, 'Apply picker freeze') });
		} else {
			setupCounterElementReactivity(configuration, state, evaluationEnabled, removeCounterChildren);
		}
		return dispose;
	});
}

/** Registers the cloner's accepted limit and freeze expressions while evaluation is paused. */
function setupClonerReactivity(
	configuration: ClonerConfiguration, state: WicState,
	evaluationEnabled: () => boolean, freezeEnabled: () => boolean,
): void {
	const { element } = configuration;
	const readLimit = createExpressionReader(configuration, 'limit', state);
	const readFreeze = createExpressionReader(configuration, 'freeze', state);

	// The applied freeze value only needs a signal when it controls the evaluation of a limit.
	if (readFreeze && readLimit) {
		configuration.frozenSignal = createSignal(false, { name: debugName(configuration, 'frozen') });
	}
	if (readFreeze) {
		createEffect(() => freezeEnabled() ? Boolean(readFreeze()) : undefined, frozen => {
			if (frozen === undefined) return;
			const cloner = state.cloners.get(element);
			if (cloner) applyClonerFrozen(state, cloner, frozen);
		}, { name: debugName(configuration, 'Apply cloner freeze') });
	}

	// A paused, frozen, or invalid expression leaves the previous cap in effect.
	if (readLimit) {
		createEffect(() => evaluationEnabled() && !configuration.frozenSignal?.[0]() ? readLimit() : undefined, limit => {
			if (limit === undefined) return;
			const cloner = state.cloners.get(element);
			if (!cloner || cloner.frozen) return;
			if (validLimit(configuration, limit)) applyClonerLimit(state, cloner, limit);
		}, { name: debugName(configuration, 'Apply cloner limit') });
	}
}

/** Checks the cap without coercion and reports an invalid result at its saved attribute. */
function validLimit(configuration: ClonerConfiguration | IncrementConfiguration, limit: ExpressionValue): limit is number {
	if (typeof limit === 'number' && Number.isInteger(limit)) return true;
	const { element } = configuration;
	const { originalValue, resolvedValue } = configuration.attributes.get('limit')!;
	diagnostics.error({ source: element, attributeName: 'limit', attributeValue: originalValue,
		offendingPart: resolvedValue, reason: `The ${element.localName} limit expression must return an integer.`,
		details: { value: limit } });
	return false;
}

/** Registers increment expressions in the same readers as instances and cloners. */
function setupIncrementReactivity(
	configuration: IncrementConfiguration, state: WicState,
	evaluationEnabled: () => boolean, freezeEnabled: () => boolean,
): void {
	const { element } = configuration;
	const readFreeze = createExpressionReader(configuration, 'freeze', state);
	const readLimit = createExpressionReader(configuration, 'limit', state);
	const readLock = createExpressionReader(configuration, 'lock', state);
	let isFrozen: (() => boolean) | undefined;

	// The expression prevents pending updates when freeze begins. The applied state holds them until thawing finishes.
	if (readFreeze) {
		const frozenSignal = createSignal(false, { name: debugName(configuration, 'frozen') });
		configuration.frozenSignal = frozenSignal;
		isFrozen = () => frozenSignal[0]() || (freezeEnabled() && Boolean(readFreeze()));
		createEffect(() => freezeEnabled() ? Boolean(readFreeze()) : undefined, frozen => {
			const increment = state.increments.get(element);
			if (increment && frozen !== undefined) applyIncrementFrozen(state, increment, frozen);
		}, { name: debugName(configuration, 'Apply increment freeze') });
	}
	if (readLimit) {
		createEffect(() => evaluationEnabled() && !isFrozen?.() ? readLimit() : undefined, limit => {
			const increment = state.increments.get(element);
			if (!increment || increment.frozen || limit === undefined) return;
			if (validLimit(configuration, limit)) applyIncrementLimit(state, increment, limit);
		}, { name: debugName(configuration, 'Apply increment limit') });
	}

	// Count changes update both lock states. Freeze keeps the last states applied to the paired elements.
	createEffect(() => {
		if (!evaluationEnabled() || isFrozen?.()) return;
		const increment = state.increments.get(element);
		if (increment) return { count: increment.readCount(), lockedByExpression: Boolean(readLock?.()) };
	}, lock => {
		const increment = state.increments.get(element);
		if (increment && lock) applyIncrementLocks(increment, lock.count, lock.lockedByExpression);
	}, { name: debugName(configuration, 'Apply increment locks') });

	// Share each per-click reader, then stage all amounts for this count in the same counter update phase.
	const contributions = [...createContributionReaders(configuration, state)];
	if (contributions.length) {
		createEffect(() => {
			if (!evaluationEnabled()) return;
			const count = state.increments.get(element)?.readCount();
			if (count === undefined) return;
			return count === 0 ? null : contributions.map(([, read]) => count * read());
		}, amounts => {
			if (amounts === undefined || state.increments.get(element)?.configuration !== configuration) return;
			for (const [index, [label]] of contributions.entries()) {
				updateCounterContribution(state, configuration, label, amounts?.[index]);
			}
		}, { name: debugName(configuration, 'Apply increment contributions') });
		onCleanup(() => runWithOwner(null, () => {
			for (const [label] of contributions) updateCounterContribution(state, configuration, label);
		}));
	}

	setupColors(configuration, state, evaluationEnabled, isFrozen, (label, active) => {
		const increment = state.increments.get(element);
		if (increment) applyIncrementColor(increment, label, active);
	});
}

/** Identifies the operation and its receiver in Solid diagnostics. */
function debugName(configuration: WicElementConfiguration, operation: string): string {
	const receiver = configuration.id ? `#${configuration.id}` : `<${configuration.element.localName}>`;
	return `${operation} (${receiver})`;
}

/** Gets a resolved scalar and the saved details for reporting errors. */
function getExpressionSource(configuration: WicElementConfiguration, name: string): ExpressionSource | undefined {
	const attribute = configuration.attributes.get(name);
	if (attribute?.resolved?.kind !== 'expression') return;
	const { expression, expressionText } = attribute.resolved;
	const diagnostic = {
		source: configuration.element, attributeName: name, attributeValue: attribute.originalValue,
		offendingPart: expressionText,
	};
	return { expression, expressionText, diagnostic };
}

/** Reads a resolved scalar using the current game state. */
function createExpressionReader(configuration: WicElementConfiguration, name: string, wic: WicState) {
	const source = getExpressionSource(configuration, name);
	return source && createExpressionValueReader(
		wic, source, wic.expressionContext, debugName(configuration, `Evaluate ${name} attribute`),
	);
}

/** Shares each contribution reader between selection and prospective counter totals. */
function createContributionReaders(configuration: WicElementConfiguration, wic: WicState) {
	const attribute = configuration.attributes.get('contributions');
	const contributions = new Map<string, () => number>();
	if (attribute?.resolved?.kind !== 'contributions') return contributions;

	for (const { label, expression, expressionText } of attribute.resolved.items) {
		if (!expression || expressionText === null) continue;
		const constant = getConstantExpressionValue(expression);
		if (typeof constant === 'number' && Number.isFinite(constant)) {
			contributions.set(label, () => constant);
			continue;
		}
		const diagnostic = {
			source: configuration.element, attributeName: 'contributions', attributeValue: attribute.originalValue,
			offendingPart: `${label} += ${expressionText}`, details: { label },
		};
		const read = createExpressionValueReader(
			wic, { expression, expressionText, diagnostic }, wic.expressionContext,
			debugName(configuration, `Evaluate contribution to ${label}`), { contributionLabel: label },
		);
		contributions.set(label, () => {
			const value = read();
			return typeof value === 'number' ? value : 0;
		});
	}
	return contributions;
}

/** Gets the proposed contributions if every accepted amount is a finite constant. */
function getConstantContributions(configuration: WicElementConfiguration): Map<string, number> | undefined {
	const contributions = configuration.attributes.get('contributions')?.resolved;
	if (contributions?.kind !== 'contributions') return;
	const amounts = new Map<string, number>();
	for (const { label, expression } of contributions.items) {
		if (!expression) continue;
		const value = getConstantExpressionValue(expression);
		if (typeof value !== 'number' || !Number.isFinite(value)) return;
		amounts.set(label, value);
	}
	return amounts;
}

/** Reads selectable against current totals or the instance's prospective contributions. */
function createSelectableReader(
	configuration: PreparedInstanceConfiguration, wic: WicState, contributions: ReadonlyMap<string, () => number>,
) {
	const source = getExpressionSource(configuration, 'selectable');
	if (!source) return;
	const name = debugName(configuration, 'Evaluate selectable attribute');
	if (!contributions.size || getConstantExpressionValue(source.expression) !== undefined) {
		return createExpressionValueReader(wic, source, wic.expressionContext, name);
	}

	const state = configuration.state!;
	if (readsSavedState(source.expression)) {
		// Keep the original read timing for expressions that may look up a removed target.
		const context = createExpressionContext(label => {
			const total = wic.readCounterTotal(label);
			return state.selected ? total : total + (contributions.get(label)?.() ?? 0);
		}, wic.lookupStates);
		return createExpressionValueReader(wic, source, context, name);
	}

	const amounts = getConstantContributions(configuration);
	const prospectiveContext = amounts ? registerProspectiveContext(wic, amounts) : createExpressionContext(
		label => wic.readCounterTotal(label) + (contributions.get(label)?.() ?? 0), wic.lookupStates,
	);
	const readCurrent = createExpressionValueReader(wic, source, wic.expressionContext, name, { inline: true });
	const readProspective = createExpressionValueReader(
		wic, source, prospectiveContext, name, amounts ? undefined : { local: true },
	);
	return () => state.selected ? readCurrent() : readProspective();
}

/**
 * Creates the state defaults shared by initial setup and reset.
 * @param configuration Instance whose saved attribute presence determines its selectable default.
 * @returns All instance states before saved expressions are evaluated.
 */
export function createInstanceDefaultState(configuration: PreparedInstanceConfiguration): InstanceStates {
	return { ...STATIC_INSTANCE_STATES, selectable: configuration.selectablePresent || configuration.contributionsPresent };
}

/**
 * Makes a reactive instance's defaults available before its reactive behavior starts.
 * @param configuration The newly prepared instance with its saved attribute presence.
 */
export function initializeInstanceState(configuration: PreparedInstanceConfiguration): void {
	configuration.state = createInstanceDefaultState(configuration);
}

/** Adds tracked reads and writes for the states that can change after configuration resolution. */
function createInstanceStateSetter(
	configuration: PreparedInstanceConfiguration, state: Readonly<InstanceStates>, mutable: InstanceStates,
): PreparedInstanceConfiguration['setState'] {
	const names = INSTANCE_STATE_NAMES.filter(name => mutable[name]);
	if (!names.length) return;

	const defaults: Partial<InstanceStates> = {};
	for (const name of names) defaults[name] = state[name];
	const [values, setValues] = createStore(defaults, {
		name: debugName(configuration, 'state'),
	});
	// All expressions use the same record. Constant states keep their default values.
	for (const name of names) {
		Object.defineProperty(state, name, { enumerable: true, get: () => values[name]! });
	}

	return next => {
		setValues(draft => {
			for (const name of names) {
				const value = next[name];
				if (value !== undefined) draft[name] = value;
			}
		});
	};
}

/**
 * Applies the constant states of a new instance after the initial selectors have run.
 * @param configuration The prepared instance with its saved click eligibility and state.
 * @param wic Shared WIC state for applying visibility.
 */
export function applyConstantInstanceStates(configuration: PreparedInstanceConfiguration, wic: WicState): void {
	const { element, mutableStates } = configuration;
	const state = configuration.state ?? STATIC_INSTANCE_STATES;
	const eligibleForClicks = configuration.selectablePresent || configuration.contributionsPresent;
	if (!mutableStates?.hidden) setHidden(element, state.hidden, wic.hiddenStyles);
	for (const name of CLASS_STATES) {
		if (!mutableStates?.[name]) applyInstanceStateClass(element, name, state[name], eligibleForClicks);
	}

	// State-change logging reports the initial true selectable default for an eligible instance.
	if (!mutableStates?.selectable && state.selectable && configuration.id !== null) {
		diagnostics.stateChange(configuration.id, 'selectable', true);
	}
	if (mutableStates) configuration.mutableStates = undefined;
}

/** Applies the class for one instance state. */
function applyInstanceStateClass(
	element: Element, name: ClassState, value: boolean, eligibleForClicks: boolean,
): void {
	if (name === 'selectable') element.classList.toggle('unselectable', eligibleForClicks && !value);
	else element.classList.toggle(name, value);
}

/** Registers groups for this reactive root and returns the deselection step of a new selection. */
function setupExclusiveGroups(
	configuration: PreparedInstanceConfiguration, wic: WicState, evaluationEnabled: () => boolean,
	canDeselect: () => boolean, deselect: () => void,
): (() => void) | undefined {
	const attribute = configuration.attributes.get('exclusive');
	if (attribute?.resolved?.kind !== 'groups' || !attribute.resolved.items.length) return;
	const { items } = attribute.resolved;
	const { exclusiveGroups, expressionContext } = wic;
	const member = { canDeselect, deselect };

	// Register each resolved label once. A missing condition makes participation unconditional.
	for (const { label, labelText, expression, expressionText } of items) {
		let members = exclusiveGroups.get(label);
		if (!members) exclusiveGroups.set(label, members = new Map());
		if (!expression || expressionText === null) {
			members.set(member, null);
			continue;
		}
		const diagnostic = {
			source: configuration.element, attributeName: 'exclusive', attributeValue: attribute.originalValue,
			offendingPart: `${labelText}: ${expressionText}`, details: { label },
		};
		const read = createExpressionValueReader(
			wic, { expression, expressionText, diagnostic }, expressionContext,
			debugName(configuration, `Evaluate exclusive group condition for ${label}`),
		);
		members.set(member, () => evaluationEnabled() && Boolean(read()));
	}
	onCleanup(() => {
		for (const { label } of items) {
			const members = exclusiveGroups.get(label)!;
			members.delete(member);
			if (!members.size) exclusiveGroups.delete(label);
		}
	});

	return () => {
		// Read both sides' conditions and collect every peer before changing selection or counters.
		const peers = new Set<ExclusiveGroupMember>();
		for (const { label } of items) {
			const members = exclusiveGroups.get(label)!;
			if (members.get(member)?.() === false) continue;
			for (const [peer, participates] of members) {
				if (peer === member || peers.has(peer) || !peer.canDeselect() || participates?.() === false) continue;
				peers.add(peer);
			}
		}
		for (const peer of peers) peer.deselect();
	};
}

/** Registers the effects for the instance's states, contributions and DOM. */
function setupInstanceReactivity(
	configuration: PreparedInstanceConfiguration, wic: WicState,
	evaluationEnabled: () => boolean, freezeEnabled: () => boolean,
): void {
	const { element } = configuration;
	const eligibleForClicks = configuration.selectablePresent || configuration.contributionsPresent;
	const state = configuration.state!;

	const contributions = createContributionReaders(configuration, wic);
	const readSelectable = createSelectableReader(configuration, wic, contributions);
	const readLocked = createExpressionReader(configuration, 'lock', wic);
	const readForceSelected = createExpressionReader(configuration, 'force-select', wic);
	const hide = getExpressionSource(configuration, 'hide');
	const readFreeze = createExpressionReader(configuration, 'freeze', wic);
	const hasSelectionExpressions = Boolean(readSelectable || readLocked || readForceSelected || readFreeze);

	// Clicks and force-selection can select an instance. The selectable, lock and freeze expressions can change selectable.
	const mutableStates = {
		selected: eligibleForClicks || Boolean(readForceSelected),
		selectable: eligibleForClicks && Boolean(readSelectable || readLocked || readFreeze),
		locked: Boolean(readLocked),
		forceSelected: Boolean(readForceSelected),
		hidden: Boolean(hide),
		frozen: Boolean(readFreeze),
	};
	const setState = createInstanceStateSetter(configuration, state, mutableStates);
	configuration.mutableStates = mutableStates;
	configuration.setState = setState;
	Object.freeze(state);

	// Disabling freeze evaluation holds an existing frozen state. New or reset instances start unfrozen.
	const readFrozen = readFreeze ? () => freezeEnabled() ? Boolean(readFreeze()) : state.frozen : undefined;

	// Hidden state follows its own expression, including while selection and classes are frozen.
	if (hide) {
		registerExpressionEffect(
			wic, wic.expressionReaders.hidden, hide, evaluationEnabled, Boolean,
			hidden => setState?.({ hidden }), debugName(configuration, 'Update hidden state'),
		);
	}

	// Resolve the states that control selection. Freezing keeps the applied lock and force-selection states.
	const readSelectionStates = hasSelectionExpressions ? createMemo(() => {
		if (!evaluationEnabled()) return;
		const frozen = readFrozen?.() ?? false;
		if (frozen) return { frozen, selectable: false };

		// Force-selection overrides deselection. Lock and force-select still report their own values.
		const locked = Boolean(readLocked?.());
		const forceSelected = Boolean(readForceSelected?.());
		const configuredSelectable = Boolean(readSelectable?.() ?? eligibleForClicks);
		const selectable = forceSelected ? undefined : !locked && configuredSelectable;
		return { frozen, locked, forceSelected, selectable };
	}, { name: debugName(configuration, 'Resolve selection states') }) : undefined;

	// Stage each selection change with its counter changes. Group deselection uses the same writes.
	const setSelected = (selected: boolean) => {
		for (const [label, read] of contributions) {
			updateCounterContribution(wic, configuration, label, selected ? read() : undefined);
		}
		setState?.({ selected });
		if (wic.pickers.entries.size) requestDisplayUpdate(wic);
	};
	const deselectExclusivePeers = setupExclusiveGroups(configuration, wic, evaluationEnabled, () => {
		if (!state.selected) return false;
		if (!readSelectionStates) return evaluationEnabled();
		const next = readSelectionStates();
		return Boolean(next && !next.frozen && !next.forceSelected);
	}, () => setSelected(false));
	const changeSelection = (selected: boolean) => {
		if (selected) deselectExclusivePeers?.();
		setSelected(selected);
	};
	if (mutableStates.selected) {
		// Picker removal can withdraw selection while WIC is paused, using the last applied protections.
		configuration.changeSelection = selected => untrack(() => {
			if (state.selected === selected) return true;
			if (selected ? !evaluationEnabled() || !state.selectable : state.frozen || state.forceSelected) return false;
			changeSelection(selected);
			return true;
		});
	}

	// Apply state transitions and clicks through the same selection path.
	if (readSelectionStates) {
		createEffect(readSelectionStates, next => {
			if (!next) return;
			const selectedBeforeForce = configuration.selectedBeforeForce;
			if (!next.frozen && (next.forceSelected || next.selectable === false || selectedBeforeForce !== undefined)) {
				// Save the applied selection once per force-selection and restore it under the usual rules on release.
				untrack(() => {
					const wasSelected = state.selected;
					configuration.selectedBeforeForce = next.forceSelected ? (selectedBeforeForce ?? wasSelected) : undefined;
					const selected = next.forceSelected || (next.selectable === true && selectedBeforeForce === true);
					if (wasSelected !== selected) changeSelection(selected);
				});
			}
			setState?.(next);
		}, { name: debugName(configuration, 'Apply selection states') });
	}
	if (eligibleForClicks) {
		configuration.toggleSelection = () => {
			// A second scripted click can arrive before Solid has applied the previous selection.
			if (deselectExclusivePeers && evaluationEnabled()) flush();
			// Settling can dispose this instance, for example when a counter replaces its contents.
			if (configuration.toggleSelection && evaluationEnabled() && state.selectable && !state.forceSelected) {
				changeSelection(!state.selected);
			}
		};
	}

	if (contributions.size) {
		// Keep each active contribution current while selection holds, including while frozen.
		for (const [label, read] of contributions) {
			createEffect(
				() => evaluationEnabled() && state.selected ? read() : undefined,
				amount => {
					// A queued amount update can run after another instance withdraws this contribution.
					if (amount !== undefined && wic.contributions.get(label)?.has(element)) {
						updateCounterContribution(wic, configuration, label, amount);
					}
				},
				{ name: debugName(configuration, `Update active contribution to ${label}`) },
			);
		}
		onCleanup(() => runWithOwner(null, () => {
			for (const label of contributions.keys()) updateCounterContribution(wic, configuration, label);
		}));
	}

	// Apply hidden independently of the classes that reflect selection and freezing.
	if (hide) {
		createEffect<boolean | undefined>(
			previous => evaluationEnabled() ? state.hidden : previous,
			(hidden, previous) => {
				if (hidden === undefined) return;
				setHidden(element, hidden, wic.hiddenStyles);
				if (hidden !== (previous ?? false) && configuration.id !== null) {
					diagnostics.stateChange(configuration.id, 'hidden', hidden);
				}
			},
			{ name: debugName(configuration, 'Apply instance visibility') },
		);
	}

	// Frozen instances hold their selection-related classes at the last applied values.
	const mutableClassStates = CLASS_STATES.filter(name => mutableStates[name]);
	if (mutableClassStates.length) {
		createEffect<Partial<Record<ClassState, boolean>> | undefined>(
			previous => {
				if (!evaluationEnabled()) return previous;
				const next: Partial<Record<ClassState, boolean>> = {};
				for (const name of mutableClassStates) next[name] = state[name];
				return next;
			},
			(next, previous) => {
				if (!next) return;
				for (const name of mutableClassStates) {
					if (name === 'frozen' || !next.frozen) applyInstanceStateClass(element, name, next[name]!, eligibleForClicks);
				}
				for (const name of mutableClassStates) {
					const value = next[name]!;
					if (value !== (previous?.[name] ?? false) && configuration.id !== null) {
						diagnostics.stateChange(configuration.id, name, value);
					}
				}
			},
			{ name: debugName(configuration, 'Apply instance state classes') },
		);
	}
	// Check freeze in the same computation pass as colors, before the store's frozen field is committed.
	setupColors(configuration, wic, evaluationEnabled, readFrozen);
}

/** Registers counter text and colors using the shared expression context. */
function setupCounterElementReactivity(
	configuration: WicElementConfiguration, wic: WicState, evaluationEnabled: () => boolean,
	removeCounterChildren: (counter: Element) => void,
): void {
	const { element } = configuration;
	registerExpressionEffect(
		wic, wic.expressionReaders.counterText, getExpressionSource(configuration, 'expression'),
		evaluationEnabled, value => String(value ?? ''),
		value => {
			// Runtime insertions can add prepared elements after expansion cleared the authored children.
			if (element.firstElementChild) removeCounterChildren(element);
			element.textContent = value;
		},
		debugName(configuration, 'Update counter text'),
	);
	setupColors(configuration, wic, evaluationEnabled);
}

/** Applies valid HTML class tokens from the resolved colors list while the element can update them. */
function setupColors(
	configuration: WicElementConfiguration, wic: WicState,
	evaluationEnabled: () => boolean, isFrozen?: () => boolean,
	applyColor?: (label: string, active: boolean) => void,
): void {
	const attribute = configuration.attributes.get('colors');
	if (attribute?.resolved?.kind !== 'colors') return;

	for (const { label, expression, expressionText } of attribute.resolved.items) {
		// A color represents one class name. Empty and whitespace-containing names cannot be HTML class tokens.
		if (!expression || expressionText === null || !label || /[\t\n\f\r ]/.test(label)) continue;
		const diagnostic = {
			source: configuration.element, attributeName: 'colors', attributeValue: attribute.originalValue,
			offendingPart: `${label}: ${expressionText}`,
		};
		const source = { expression, expressionText, diagnostic };
		const apply = (active: boolean) => {
			if (applyColor) applyColor(label, active);
			else configuration.element.classList.toggle(label, active);
		};
		const name = debugName(configuration, `Apply color class ${label}`);
		if (!isFrozen) {
			registerExpressionEffect(wic, wic.expressionReaders.colors, source, evaluationEnabled, Boolean, apply, name);
			continue;
		}
		const read = createExpressionValueReader(wic, source, wic.expressionContext, name, { inline: true });
		createEffect(
			() => evaluationEnabled() && !isFrozen() ? Boolean(read()) : undefined,
			active => {
				if (active !== undefined) apply(active);
			},
			{ name },
		);
	}
}
