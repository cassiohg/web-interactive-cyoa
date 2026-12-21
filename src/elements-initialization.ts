import { traverseElements, type PreparationBatch } from './template-expansion';
import type { WicElementConfiguration } from './configuration-data';
import { observeDisplayCopies } from './display-copies';
import { resolveConfigurationCopies } from './expression-copying';
import { serializeConfiguration } from './configuration-reading';
import { initializeIncrementsAndDecrements, type DecrementConfiguration, type IncrementConfiguration } from './increments';
import { applyConstantInstanceStates, initializeInstanceState } from './reactivity-instance';
import { activateReactivity, pauseReactivity, setupReactivity } from './reactivity';
import { preparePickerSources, registerPickers, resolvePickerSources, type PickerConfiguration } from './picker';
import { initializeRollsAndRerolls, type RerollConfiguration, type RollConfiguration } from './rolls';
import { initializePairedShows, type ShowConfiguration } from './shows';
import { registerSummaries, resolveSummarySources, type SummaryConfiguration } from './summary';
import { getWicState, type WicState } from './wic-state';
import {
	findClonerLocation, initializeClonersAndRemovers,
	type ClonerConfiguration, type ClonerRemoverConfiguration,
} from './cloning';
import { getOptionalAttribute, querySavedSelector, resolveForTarget, resolveShowTarget } from './wic-elements-with-targets';

const referenceAttributes = {
	cloner: 'location', 'cloner-remover': 'for', decrement: 'for', reroll: 'for',
	summary: 'selector', picker: 'selector', reset: 'selector', show: 'for',
} as const;

/**
 * Prepares the new elements in a root and settles their reactive behavior.
 * @param root Initial document or later subtree to prepare. Document selectors see the connected document.
 * @param registerPreparedClone Registers a new clone's records before the first reactive DOM updates.
 * @returns Records for the elements newly initialized by this call.
 */
export function initializeElements(
	root: Document | DocumentFragment | Element,
	registerPreparedClone?: (preparation: PreparationBatch) => void,
): PreparationBatch {
	const state = getWicState();
	pauseReactivity();

	const preparation = traverseElements(root, state);
	const preparations = preparePickerSources(state, preparation);

	// Prepare instance defaults and collect receivers and controls before resolving configurations.
	const receivers: WicElementConfiguration[] = [];
	const increments: IncrementConfiguration[] = [];
	const rolls: RollConfiguration[] = [];
	const shows: ShowConfiguration[] = [];
	const newInstances = state.summaries.entries.size || state.pickers.entries.size ? new Set<Element>() : undefined;
	for (const { wicElementsConfigurations } of preparations) {
		for (const configuration of wicElementsConfigurations.values()) {
			if (configuration.kind === 'instance') {
				if (configuration.reactive) initializeInstanceState(configuration);
				newInstances?.add(configuration.element);
			} else if (configuration.kind === 'increment') {
				increments.push(configuration);
			} else if (configuration.kind === 'roll') {
				rolls.push(configuration);
			} else if (configuration.kind === 'show') {
				shows.push(configuration);
			}
			if (configuration.receiver) receivers.push(configuration);
		}
	}

	// Build the batch after traversal so copies can refer to elements visited later.
	resolveConfigurationCopies(state.sources, receivers, state.parameters);
	for (const { wicElementsConfigurations } of preparations) {
		for (const configuration of wicElementsConfigurations.values()) {
			publishConfigurations(configuration, state.keepConfigurations);
			setupReactivity(configuration, state);
		}
	}

	const { cloners, removers, decrements, rerolls, summaries, pickers } =
		resolveProvidedElementsReferences(preparations, state, newInstances);
	initializeClonersAndRemovers(state, cloners, removers);
	initializeIncrementsAndDecrements(state, increments, decrements);
	initializeRollsAndRerolls(state, rolls, rerolls);
	initializePairedShows(state, shows);
	registerSummaries(state, summaries);
	registerPickers(state, pickers);
	if (summaries.size || pickers.size || shows.some(show => show.animate)) {
		observeDisplayCopies(state, root.nodeType === 9 ? root as Document : root.ownerDocument!);
	}
	registerPreparedClone?.(preparation);

	// Initial selectors see the expanded DOM before constant states or reactive effects change it.
	for (const { wicElementsConfigurations } of preparations) {
		for (const configuration of wicElementsConfigurations.values()) {
			if (configuration.kind === 'instance') applyConstantInstanceStates(configuration, state);
		}
	}

	// Existing and new instances resume together after WIC finishes preparing the new elements.
	activateReactivity();
	for (const show of shows) show.initializing = false;

	return preparation;
}

/** Resolves references against the same DOM and gathers the results for initialization. */
function resolveProvidedElementsReferences(
	preparations: readonly PreparationBatch[], state: WicState, newInstances: ReadonlySet<Element> | undefined,
) {
	const cloners: ClonerConfiguration[] = [];
	const removers: ClonerRemoverConfiguration[] = [];
	const decrements: DecrementConfiguration[] = [];
	const rerolls: RerollConfiguration[] = [];
	const summaries = new Map<SummaryConfiguration, Element[]>();
	const pickers = new Map<PickerConfiguration, Element[]>();
	const rejectedReferences: [Element, string][] = [];

	for (const { wicElementsWithTargets } of preparations) {
		for (const configuration of wicElementsWithTargets.values()) {
			// Cloners and paired controls are initialized even when their references are missing.
			switch (configuration.kind) {
				case 'show':
					configuration.target = resolveShowTarget(
						configuration.element, configuration.attributes.get('for')!, state.sources,
					);
					break;
				case 'cloner':
					cloners.push(configuration);
					configuration.locationTarget = findClonerLocation(state, configuration);
					break;
				case 'cloner-remover':
					removers.push(configuration);
					configuration.cloner = resolveForTarget(
						configuration.element, configuration.attributes.get('for'), state.sources, 'wic-cloner',
					);
					break;
				case 'decrement':
					decrements.push(configuration);
					configuration.increment = resolveForTarget(
						configuration.element, getOptionalAttribute(configuration.attributes, 'for'), state.sources,
						'wic-increment',
					);
					break;
				case 'reroll':
					rerolls.push(configuration);
					configuration.roll = resolveForTarget(
						configuration.element, configuration.attributes.get('for'), state.sources, 'wic-roll',
					);
					break;
				case 'summary':
					summaries.set(configuration, resolveSummarySources(state, configuration));
					break;
				case 'picker':
					pickers.set(configuration, resolvePickerSources(state, configuration));
					break;
				case 'reset': {
					// WIC checks syntax now, but the current matches matter only when the player clicks reset.
					const { element, attributes } = configuration;
					const selector = getOptionalAttribute(attributes, 'selector');
					if (selector) querySavedSelector(element, 'selector', selector, value => element.matches(value));
					break;
				}
			}
			if (state.keepConfigurations) {
				const name = referenceAttributes[configuration.kind];
				if (configuration.attributes.get(name)?.rejected) rejectedReferences.push([configuration.element, name]);
			}
		}
	}

	// Existing receivers admit new instances against the same published document and detached sources.
	if (newInstances?.size) {
		for (const { configuration } of state.summaries.entries.values()) {
			const matches = resolveSummarySources(state, configuration, newInstances);
			if (matches.length) summaries.set(configuration, matches);
		}
		for (const { configuration } of state.pickers.entries.values()) {
			const matches = resolvePickerSources(state, configuration, newInstances);
			if (matches.length) pickers.set(configuration, matches);
		}
	}

	// Remove rejected attributes after every selector has queried the same document.
	for (const [element, name] of rejectedReferences) element.removeAttribute(name);
	return { cloners, removers, decrements, rerolls, summaries, pickers };
}

/** Publish accepted receiver configurations while keeping saved clipboard strings intact. */
function publishConfigurations(configuration: WicElementConfiguration, keepConfigurations: boolean): void {
	const { element, attributes } = configuration;
	for (const [name, attribute] of attributes) {
		if (name === 'id') continue;
		if (attribute.kind) attribute.resolvedValue = serializeConfiguration(attribute.resolved ?? null);
		if (!keepConfigurations || attribute.rejected) element.removeAttribute(name);
		else if (attribute.kind) element.setAttribute(name, attribute.resolvedValue);
	}
}
