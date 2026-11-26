import {
	createEffect, createMemo, createRoot, createSignal, createStore, flush, onCleanup, runWithOwner,
} from '@solidjs/signals';
import type { WicElementConfiguration } from './configuration-data';
import { diagnostics } from './diagnostics';
import { createExpressionContext, evaluateExpression, type InstanceStateName } from './expression-evaluation';
import { synchronizeSummaries } from './summary';
import type { PreparedElementConfiguration, PreparedInstanceConfiguration } from './template-expansion';
import { getWicState, updateCounterContribution, type WicState } from './wic-state';

type InstanceStates = Record<InstanceStateName, boolean>;
type ExpressionContext = WicState['expressionContext'];

/** Shared activation signals retained for one WIC lifetime. */
export interface ReactivityControls {
	readonly evaluationEnabled: () => boolean;
	readonly freezeEnabled: () => boolean;
	readonly enableEvaluation: (enabled: boolean) => void;
	readonly enableFreeze: (enabled: boolean) => void;
}

/** Creates the shared signals on first use so later initialization calls use the same controls. */
function getReactivityControls(state: WicState): ReactivityControls {
	if (!state.reactivity) {
		const [evaluationEnabled, enableEvaluation] = createSignal(false);
		const [freezeEnabled, enableFreeze] = createSignal(false);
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

/** Settles expressions and DOM effects, then freeze evaluation, before enabling WIC clicks. */
export function activateReactivity(): void {
	const wic = getWicState();
	const { enableEvaluation, enableFreeze } = getReactivityControls(wic);
	runWithOwner(null, () => {
		enableEvaluation(true);
		flush();
		enableFreeze(true);
		flush();
	});
	synchronizeSummaries(wic);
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
	if (configuration.kind !== 'instance' && configuration.element.localName !== 'wic-counter') return;
	const { evaluationEnabled, freezeEnabled } = getReactivityControls(state);

	// Own each element separately so WIC can remove it without stopping the rest of the document.
	configuration.disposeReactivity = createRoot(dispose => {
		onCleanup(() => {
			configuration.disposeReactivity = undefined;
			if (configuration.kind === 'instance') {
				configuration.toggleSelection = undefined;
				configuration.state = undefined;
				configuration.setState = undefined;
			}
		});
		if (configuration.kind === 'instance') {
			setupInstanceReactivity(configuration, state, evaluationEnabled, freezeEnabled);
		} else {
			setupCounterElementReactivity(configuration, state.expressionContext, evaluationEnabled, removeCounterChildren);
		}
		return dispose;
	});
}

/** Creates a reader for a resolved scalar and retains its saved attribute context for runtime errors. */
function createExpressionMemo(
	configuration: WicElementConfiguration, name: string, context: ExpressionContext, evaluationEnabled: () => boolean,
) {
	const attribute = configuration.attributes.get(name);
	if (attribute?.resolved?.kind !== 'expression') return;
	const { expression, expressionText } = attribute.resolved;
	const diagnostic = {
		source: configuration.element, attributeName: name, attributeValue: attribute.originalValue,
		offendingPart: expressionText,
	};
	return createMemo(
		() => evaluationEnabled() ? evaluateExpression(expression, context, diagnostic) : undefined, { lazy: true },
	);
}

/** Uses one lazy memo for each contribution that selection and selectable can both read. */
function createContributionMemos(
	configuration: WicElementConfiguration, context: ExpressionContext, evaluationEnabled: () => boolean,
) {
	const attribute = configuration.attributes.get('selected');
	const contributions = new Map<string, () => number>();
	if (attribute?.resolved?.kind !== 'contributions') return contributions;

	for (const { label, expression, expressionText } of attribute.resolved.items) {
		if (!expression) continue;
		const diagnostic = {
			source: configuration.element, attributeName: 'selected', attributeValue: attribute.originalValue,
			offendingPart: `${label} += ${expressionText}`, details: { label },
		};
		contributions.set(label, createMemo(() => {
			if (!evaluationEnabled()) return 0;
			const value = evaluateExpression(expression, context, diagnostic);
			if (typeof value === 'number' && Number.isFinite(value)) return value;
			if (value !== undefined) {
				diagnostics.error({
					...diagnostic, reason: 'Expected a finite counter contribution.', details: { label, value },
				});
			}
			return 0;
		}, { lazy: true }));
	}
	return contributions;
}

/**
 * Creates the state defaults shared by initial setup and reset.
 * @param configuration Instance whose saved attribute presence determines its selectable default.
 * @returns All instance states before saved expressions are evaluated.
 */
export function createInstanceDefaultState(configuration: PreparedInstanceConfiguration): InstanceStates {
	return {
		selected: false, selectable: configuration.selectablePresent || configuration.selectedPresent,
		locked: false, forceSelected: false, hidden: false, frozen: false,
	};
}

/**
 * Makes an instance's default state available to expressions before reactive setup.
 * @param configuration The newly prepared instance with its saved attribute presence.
 */
export function initializeInstanceState(configuration: PreparedInstanceConfiguration): void {
	const [state, setState] = createStore(createInstanceDefaultState(configuration));
	configuration.state = state;
	configuration.setState = setState;
}

/** Registers the effects for the instance's states, contributions and DOM. */
function setupInstanceReactivity(
	configuration: PreparedInstanceConfiguration, wic: WicState,
	evaluationEnabled: () => boolean, freezeEnabled: () => boolean,
): void {
	const { element } = configuration;
	const selectableDefault = configuration.selectablePresent || configuration.selectedPresent;
	const state = configuration.state!;
	const setState = configuration.setState!;

	// A deselected instance's selectable expression sees what its own contributions would add.
	const contributions = createContributionMemos(configuration, wic.expressionContext, evaluationEnabled);
	const selectableContext = contributions.size ? createExpressionContext(label => {
		const total = wic.readCounterTotal(label);
		return state.selected ? total : total + (contributions.get(label)?.() ?? 0);
	}, wic.lookupInstance) : wic.expressionContext;
	const readSelectable = createExpressionMemo(configuration, 'selectable', selectableContext, evaluationEnabled);
	const readLocked = createExpressionMemo(configuration, 'lock', wic.expressionContext, evaluationEnabled);
	const readForceSelected = createExpressionMemo(configuration, 'force-select', wic.expressionContext, evaluationEnabled);
	const readHidden = createExpressionMemo(configuration, 'hide', wic.expressionContext, evaluationEnabled);
	const readFreeze = createExpressionMemo(configuration, 'freeze', wic.expressionContext, evaluationEnabled);
	// Disabling freeze evaluation holds an existing frozen state. New or reset instances start unfrozen.
	const readFrozen = () => {
		if (!readFreeze) return false;
		return freezeEnabled() ? Boolean(readFreeze()) : state.frozen;
	};

	// Hidden state follows its own expression, including while selection and classes are frozen.
	createEffect(
		() => evaluationEnabled() ? Boolean(readHidden?.()) : undefined,
		hidden => {
			if (hidden !== undefined) setState(draft => { draft.hidden = hidden; });
		},
	);

	// Compute the selection transition once so its effect and the contribution effects use the same next selection.
	const readSelection = createMemo(() => {
		if (!evaluationEnabled()) return;
		const frozen = readFrozen();
		if (frozen) return { frozen, selectable: false, selected: state.selected };

		// Force-selection overrides deselection. Lock and force-select still report their own values.
		const locked = Boolean(readLocked?.());
		const forceSelected = Boolean(readForceSelected?.());
		const configuredSelectable = Boolean(readSelectable?.() ?? selectableDefault);
		const selectable = !locked && !forceSelected && configuredSelectable;
		const selected = forceSelected || (selectable && state.selected);
		return { frozen, locked, forceSelected, selectable, selected };
	});
	createEffect(readSelection, next => {
		if (next) setState(draft => { Object.assign(draft, next); });
	});

	if (contributions.size) {
		// Only a selection change or a change to this label's amount can rerun its contribution effect.
		const readSelected = createMemo(() => readSelection()?.selected ?? false);
		for (const [label, read] of contributions) {
			createEffect(
				() => {
					if (!evaluationEnabled()) return;
					return readSelected() ? read() : null;
				},
				amount => {
					// A paused effect keeps its previous amount. An active deselection withdraws it.
					if (amount !== undefined) updateCounterContribution(wic, configuration, label, amount ?? undefined);
				},
			);
		}
		onCleanup(() => runWithOwner(null, () => {
			for (const label of contributions.keys()) updateCounterContribution(wic, configuration, label);
		}));
	}

	// A click changes selection and its contributions together, using the same contribution memos.
	if (selectableDefault) {
		configuration.toggleSelection = () => {
			if (!evaluationEnabled() || !state.selectable) return;
			const selected = !state.selected;
			for (const [label, read] of contributions) {
				updateCounterContribution(wic, configuration, label, selected ? read() : undefined);
			}
			setState(draft => { draft.selected = selected; });
		};
	}

	// Apply hidden independently of the classes that reflect selection and freezing.
	createEffect<boolean | undefined>(
		previous => evaluationEnabled() ? state.hidden : previous,
		(hidden, previous) => {
			if (hidden === undefined) return;
			element.toggleAttribute('hidden', hidden);
			if (hidden !== (previous ?? false) && configuration.id !== null) {
				diagnostics.stateChange(configuration.id, 'hidden', hidden);
			}
		},
	);

	// Frozen instances hold their selection-related classes at the last applied values.
	createEffect<Omit<InstanceStates, 'hidden'> | undefined>(
		previous => evaluationEnabled() ? {
			selected: state.selected, selectable: state.selectable, locked: state.locked,
			forceSelected: state.forceSelected, frozen: state.frozen,
		} : previous,
		(next, previous) => {
			if (!next) return;
			element.classList.toggle('frozen', next.frozen);
			if (!next.frozen) {
				element.classList.toggle('selected', next.selected);
				element.classList.toggle('unselectable', !next.selectable);
				element.classList.toggle('locked', next.locked);
				element.classList.toggle('forceSelected', next.forceSelected);
			}
			for (const name of ['selected', 'selectable', 'locked', 'forceSelected', 'frozen'] as const) {
				if (next[name] !== (previous?.[name] ?? false) && configuration.id !== null) {
					diagnostics.stateChange(configuration.id, name, next[name]);
				}
			}
		},
	);
	// Check freeze in the same computation pass as colors, before the store's frozen field is committed.
	setupColors(configuration, wic.expressionContext, evaluationEnabled, readFrozen);
}

/** Registers counter text and colors using the shared expression context. */
function setupCounterElementReactivity(
	configuration: WicElementConfiguration, context: ExpressionContext, evaluationEnabled: () => boolean,
	removeCounterChildren: (counter: Element) => void,
): void {
	const { element } = configuration;
	const readExpression = createExpressionMemo(configuration, 'expression', context, evaluationEnabled);
	createEffect(
		() => evaluationEnabled() ? String(readExpression?.() ?? '') : undefined,
		value => {
			if (value === undefined) return;
			// Runtime insertions can add prepared elements after expansion cleared the authored children.
			if (element.firstElementChild) removeCounterChildren(element);
			element.textContent = value;
		},
	);
	setupColors(configuration, context, evaluationEnabled);
}

/** Applies valid HTML class tokens from the resolved colors list while the element can update them. */
function setupColors(
	configuration: WicElementConfiguration, context: ExpressionContext,
	evaluationEnabled: () => boolean, isFrozen?: () => boolean,
): void {
	const attribute = configuration.attributes.get('colors');
	if (attribute?.resolved?.kind !== 'colors') return;

	for (const { label, expression, expressionText } of attribute.resolved.items) {
		// A color represents one class name. Empty and whitespace-containing names cannot be HTML class tokens.
		if (!expression || !label || /[\t\n\f\r ]/.test(label)) continue;
		const diagnostic = {
			source: configuration.element, attributeName: 'colors', attributeValue: attribute.originalValue,
			offendingPart: `${label}: ${expressionText}`,
		};
		createEffect(
			() => evaluationEnabled() && !isFrozen?.() ? Boolean(evaluateExpression(expression, context, diagnostic)) : undefined,
			apply => {
				if (apply !== undefined) configuration.element.classList.toggle(label, apply);
			},
		);
	}
}
