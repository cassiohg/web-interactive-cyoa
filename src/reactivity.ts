import { createEffect, createMemo, createRoot, createStore, onCleanup, runWithOwner } from '@solidjs/signals';
import type { WicElementConfiguration } from './configuration-data';
import { diagnostics } from './diagnostics';
import { createExpressionContext, evaluateExpression, type InstanceStateName } from './expression-evaluation';
import type { PreparedElementConfiguration, PreparedInstanceConfiguration } from './template-expansion';
import { updateCounterContribution, type WicState } from './wic-state';

type InstanceStates = Record<InstanceStateName, boolean>;
type ExpressionContext = WicState['expressionContext'];

/**
 * Registers one element's reactive behavior after its expressions have been resolved.
 * @param configuration Prepared instance or provided element.
 * @param state Shared counters and saved element indexes.
 * @param evaluationEnabled Whether all elements in the current initialization batch are ready.
 * @param freezeEnabled Whether the batch has settled with freeze expressions disabled.
 */
export function setupReactivity(
	configuration: PreparedElementConfiguration, state: WicState,
	evaluationEnabled: () => boolean, freezeEnabled: () => boolean,
): void {
	if (configuration.kind !== 'instance' && configuration.element.localName !== 'wic-counter') return;

	// Own each element separately so WIC can remove it without stopping the rest of the document.
	configuration.disposeReactivity = createRoot(dispose => {
		onCleanup(() => {
			configuration.disposeReactivity = undefined;
			if (configuration.kind === 'instance') {
				configuration.toggleSelection = undefined;
				configuration.state = undefined;
			}
		});
		if (configuration.kind === 'instance') {
			setupInstanceReactivity(configuration, state, evaluationEnabled, freezeEnabled);
		} else {
			setupCounterElementReactivity(configuration, state.expressionContext, evaluationEnabled);
		}
		return dispose;
	});
}

/** Creates a reader for a resolved scalar and retains its saved attribute context for runtime errors. */
function createExpressionMemo(configuration: WicElementConfiguration, name: string, context: ExpressionContext) {
	const attribute = configuration.attributes.get(name);
	if (attribute?.resolved?.kind !== 'expression') return;
	const { expression, expressionText } = attribute.resolved;
	const diagnostic = {
		source: configuration.element, attributeName: name, attributeValue: attribute.originalValue,
		offendingPart: expressionText,
	};
	return createMemo(() => evaluateExpression(expression, context, diagnostic), { lazy: true });
}

/** Uses one lazy memo for each contribution that selection and selectable can both read. */
function createContributionMemos(configuration: WicElementConfiguration, context: ExpressionContext) {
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

/** Registers the effects for the instance's states, contributions and DOM. */
function setupInstanceReactivity(
	configuration: PreparedInstanceConfiguration, wic: WicState,
	evaluationEnabled: () => boolean, freezeEnabled: () => boolean,
): void {
	const { element } = configuration;
	const selectableDefault = configuration.selectablePresent || configuration.selectedPresent;
	const [state, setState] = createStore<InstanceStates>({
		selected: false, selectable: selectableDefault, locked: false, forceSelected: false, hidden: false, frozen: false,
	});
	configuration.state = state;

	// A deselected instance's selectable expression sees what its own contributions would add.
	const contributions = createContributionMemos(configuration, wic.expressionContext);
	const selectableContext = contributions.size ? createExpressionContext(label => {
		const total = wic.readCounterTotal(label);
		return state.selected ? total : total + (contributions.get(label)?.() ?? 0);
	}, wic.lookupInstance) : wic.expressionContext;
	const readSelectable = createExpressionMemo(configuration, 'selectable', selectableContext);
	const readLocked = createExpressionMemo(configuration, 'lock', wic.expressionContext);
	const readForceSelected = createExpressionMemo(configuration, 'force-select', wic.expressionContext);
	const readHidden = createExpressionMemo(configuration, 'hide', wic.expressionContext);
	const readFreeze = createExpressionMemo(configuration, 'freeze', wic.expressionContext);
	const readFrozen = readFreeze ? () => freezeEnabled() && Boolean(readFreeze()) : () => false;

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
				() => readSelected() ? read() : undefined,
				amount => { updateCounterContribution(wic, configuration, label, amount); },
			);
		}
		onCleanup(() => runWithOwner(null, () => {
			for (const label of contributions.keys()) updateCounterContribution(wic, configuration, label);
		}));
	}

	// A click changes selection and its contributions together, using the same contribution memos.
	if (selectableDefault) {
		configuration.toggleSelection = () => {
			if (!state.selectable) return;
			const selected = !state.selected;
			for (const [label, read] of contributions) {
				updateCounterContribution(wic, configuration, label, selected ? read() : undefined);
			}
			setState(draft => { draft.selected = selected; });
		};
	}

	// Apply hidden independently of the classes that reflect selection and freezing.
	createEffect(
		() => evaluationEnabled() ? state.hidden : undefined,
		(hidden, previous) => {
			if (hidden === undefined) return;
			element.toggleAttribute('hidden', hidden);
			if (hidden !== (previous ?? false) && configuration.id !== null) {
				diagnostics.stateChange(configuration.id, 'hidden', hidden);
			}
		},
	);

	// Frozen instances hold their selection-related classes at the last applied values.
	createEffect(
		() => evaluationEnabled() ? {
			selected: state.selected, selectable: state.selectable, locked: state.locked,
			forceSelected: state.forceSelected, frozen: state.frozen,
		} : undefined,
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
): void {
	const readExpression = createExpressionMemo(configuration, 'expression', context);
	createEffect(
		() => evaluationEnabled() ? String(readExpression?.() ?? '') : undefined,
		value => {
			if (value !== undefined) configuration.element.textContent = value;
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
