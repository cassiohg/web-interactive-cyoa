import { createEffect, createMemo, createStore, flush, onCleanup, runWithOwner, untrack } from '@solidjs/signals';
import { debugName, diagnostics } from './diagnostics';
import { requestDisplayUpdate } from './display-copies';
import {
	createExpressionContext, getConstantExpressionValue, INSTANCE_STATE_NAMES, type InstanceStateName,
} from './expression-evaluation';
import {
	createContributionReaders, createExpressionReader, createExpressionValueReader, getExpressionSource,
	isValidCounterContribution, registerExpressionEffect, registerProspectiveContext,
} from './expression-readers';
import { setHidden } from './hidden';
import type { PreparedInstanceConfiguration } from './template-expansion';
import { STATIC_INSTANCE_STATES, updateCounterContribution, type WicState } from './wic-state';

type InstanceStates = Record<InstanceStateName, boolean>;

const SELECTION_CLASS_STATES = ['selectable', 'locked', 'forceSelected'] as const;
const CLASS_STATES = ['frozen', 'selected', ...SELECTION_CLASS_STATES] as const;
type ClassState = typeof CLASS_STATES[number];

/** One instance's selection operations shared by all of its exclusive groups. */
export interface ExclusiveGroupMember {
	readonly canDeselect: () => boolean;
	readonly deselect: () => void;
}

/** Gets the proposed contributions if every accepted amount is a valid constant. */
function getConstantContributions(configuration: PreparedInstanceConfiguration): Map<string, number> | undefined {
	const contributions = configuration.attributes.get('contributions')?.resolved;
	if (contributions?.kind !== 'contributions') return;
	const amounts = new Map<string, number>();
	for (const { label, expression } of contributions.items) {
		if (!expression) continue;
		const value = getConstantExpressionValue(expression);
		if (!isValidCounterContribution(value)) return;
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
		if (mutableStates?.[name]) continue;
		const active = name === 'selectable' ? eligibleForClicks && !state.selectable : state[name];
		applyInstanceStateClass(element, name, active);
	}

	// State-change logging reports the initial true selectable default for an eligible instance.
	if (!mutableStates?.selectable && state.selectable && configuration.id !== null) {
		diagnostics.stateChange(configuration.id, 'selectable', true, element);
	}
	if (mutableStates) configuration.mutableStates = undefined;
}

/** Applies the class for one instance state. */
function applyInstanceStateClass(element: Element, name: ClassState, active: boolean): void {
	element.classList.toggle(name === 'selectable' ? 'unselectable' : name, active);
}

/** Finds the highest-precedence selection class using the states that can change. */
function getSelectionClassState(
	state: Partial<Record<ClassState, boolean>>, eligibleForClicks: boolean,
): typeof SELECTION_CLASS_STATES[number] | undefined {
	if (state.forceSelected) return 'forceSelected';
	if (state.locked) return 'locked';
	if (eligibleForClicks && state.selectable === false) return 'selectable';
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

/**
 * Registers the effects for the instance's states, contributions and DOM.
 * @param configuration The prepared instance with resolved expressions and initialized state.
 * @param wic The WIC lifetime that owns the counters, expression readers, and display copies.
 * @param evaluationEnabled Whether ordinary expression evaluation is enabled.
 * @param freezeEnabled Whether freeze expression evaluation is enabled.
 * @returns The instance's freeze reader for colors, if a freeze expression was accepted.
 */
export function setupInstanceReactivity(
	configuration: PreparedInstanceConfiguration, wic: WicState,
	evaluationEnabled: () => boolean, freezeEnabled: () => boolean,
): (() => boolean) | undefined {
	const { element } = configuration;
	const eligibleForClicks = configuration.selectablePresent || configuration.contributionsPresent;
	const state = configuration.state!;

	const contributions = createContributionReaders(configuration, wic, true);
	const readSelectable = createSelectableReader(configuration, wic, contributions);
	const readLocked = createExpressionReader(configuration, 'lock', wic);
	const readForceSelected = createExpressionReader(configuration, 'force-select', wic);
	const hide = getExpressionSource(configuration, 'hide');
	const readFreeze = createExpressionReader(configuration, 'freeze', wic);
	const hasSelectionExpressions = Boolean(readSelectable || readLocked || readForceSelected || readFreeze);

	// Clicks and force-selection can select an instance. The selectable and freeze expressions can change selectable.
	const mutableStates = {
		selected: eligibleForClicks || Boolean(readForceSelected),
		selectable: eligibleForClicks && Boolean(readSelectable || readFreeze),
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

		// Resolve each state before applying precedence to selection and its classes.
		const locked = Boolean(readLocked?.());
		const forceSelected = Boolean(readForceSelected?.());
		const selectable = Boolean(readSelectable?.() ?? eligibleForClicks);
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
	const canToggleSelection = () => evaluationEnabled() && state.selectable && !state.locked && !state.forceSelected;
	if (mutableStates.selected) {
		// Picker removal can withdraw selection while WIC is paused, using the last applied protections.
		configuration.changeSelection = selected => untrack(() => {
			if (state.selected === selected) return true;
			if (selected ? !canToggleSelection() : state.frozen || state.forceSelected) return false;
			changeSelection(selected);
			return true;
		});
	}

	// Apply state transitions and clicks through the same selection path.
	if (readSelectionStates) {
		createEffect(readSelectionStates, next => {
			if (!next) return;
			const selectedBeforeForce = configuration.selectedBeforeForce;
			const canSelect = !next.locked && next.selectable === true;
			if (!next.frozen && (next.forceSelected || !canSelect || selectedBeforeForce !== undefined)) {
				// Save the applied selection once per force-selection and restore it under the usual rules on release.
				untrack(() => {
					const wasSelected = state.selected;
					configuration.selectedBeforeForce = next.forceSelected ? (selectedBeforeForce ?? wasSelected) : undefined;
					const selected = next.forceSelected || (canSelect && selectedBeforeForce === true);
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
			if (configuration.toggleSelection && canToggleSelection()) {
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
					diagnostics.stateChange(configuration.id, 'hidden', hidden, element);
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
				if (mutableStates.frozen) applyInstanceStateClass(element, 'frozen', next.frozen!);
				if (!next.frozen) {
					if (mutableStates.selected) applyInstanceStateClass(element, 'selected', next.selected!);
					const selectionClass = getSelectionClassState(next, eligibleForClicks);
					// Remove other selection classes before adding the class with precedence.
					for (const name of SELECTION_CLASS_STATES) {
						if (mutableStates[name] && name !== selectionClass) applyInstanceStateClass(element, name, false);
					}
					if (selectionClass) applyInstanceStateClass(element, selectionClass, true);
				}
				for (const name of mutableClassStates) {
					const value = next[name]!;
					if (value !== (previous?.[name] ?? false) && configuration.id !== null) {
						diagnostics.stateChange(configuration.id, name, value, element);
					}
				}
			},
			{ name: debugName(configuration, 'Apply instance state classes') },
		);
	}
	return readFrozen;
}
