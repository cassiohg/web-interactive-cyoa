import { traverseElements, type PreparationBatch } from './template-expansion';
import type { WicElementConfiguration } from './configuration-data';
import { createCopyResolutionBatch, materializeConfiguration, serializeConfiguration } from './expression-copying';
import {
	activateReactivity, applyStaticInstanceDefaults, initializeInstanceState, pauseReactivity, setupReactivity,
} from './reactivity';
import { registerSummaries, resolveSummarySources, type SummaryConfiguration } from './summary';
import { getWicState, type WicState } from './wic-state';
import {
	evaluateClonerLimit, findClonerLocation, initializeClonersAndRemovers, removeElements, resolveClonerRemoverTarget,
	type ClonerConfiguration, type ClonerRemoverConfiguration,
} from './cloning';

const referenceAttributes = { cloner: 'location', 'cloner-remover': 'for', summary: 'selector' } as const;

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
	const { wicElementsConfigurations } = preparation;

	// Limit evaluation can read defaults at validation time. Static lookups already use the shared defaults.
	const receivers: WicElementConfiguration[] = [];
	for (const configuration of wicElementsConfigurations.values()) {
		if (configuration.kind === 'instance' && configuration.reactive) initializeInstanceState(configuration);
		if (configuration.receiver) receivers.push(configuration);
	}

	// Build the batch after traversal so copies can refer to elements visited later.
	const batch = createCopyResolutionBatch(state.sources, receivers, (configuration, name, result) => {
		if (name === 'limit') evaluateClonerLimit(configuration as ClonerConfiguration, result, state.expressionContext);
	});
	const removeCounterChildren = (counter: Element) => removeElements(state, counter.children);
	for (const configuration of wicElementsConfigurations.values()) {
		resolveConfigurationCopies(configuration, batch);
		publishConfigurations(configuration, state.keepConfigurations);
		setupReactivity(configuration, state, removeCounterChildren);
	}

	const { cloners, removers, summaries } = resolveProvidedElementsReferences(preparation, state);
	initializeClonersAndRemovers(state, cloners, removers);
	registerSummaries(state, summaries);
	registerPreparedClone?.(preparation);

	// Initial selectors see the expanded DOM before either static or reactive state effects change it.
	for (const configuration of wicElementsConfigurations.values()) {
		if (configuration.kind === 'instance' && !configuration.reactive) {
			applyStaticInstanceDefaults(configuration.element, state);
		}
	}

	// Existing and new instances resume together after WIC finishes preparing the new elements.
	activateReactivity();

	return preparation;
}

/** Resolves references against the same DOM and gathers the results for initialization. */
function resolveProvidedElementsReferences(preparation: PreparationBatch, state: WicState) {
	const cloners: ClonerConfiguration[] = [];
	const removers: ClonerRemoverConfiguration[] = [];
	const summaries = new Map<SummaryConfiguration, Element[]>();
	const rejectedReferences: [Element, string][] = [];

	for (const configuration of preparation.wicElementsWithTargets.values()) {
		// Cloners and removers with missing references still need to be registered and locked.
		switch (configuration.kind) {
			case 'cloner':
				cloners.push(configuration);
				configuration.locationTarget = findClonerLocation(state, configuration);
				break;
			case 'cloner-remover':
				removers.push(configuration);
				resolveClonerRemoverTarget(configuration, state.sources);
				break;
			case 'summary':
				summaries.set(configuration, resolveSummarySources(state, configuration));
				break;
		}
		if (state.keepConfigurations) {
			const name = referenceAttributes[configuration.kind];
			if (configuration.attributes.get(name)?.rejected) rejectedReferences.push([configuration.element, name]);
		}
	}

	// Existing summaries evaluate the same document, admitting only instances newly prepared by this batch.
	if (state.summaries.entries.size) {
		const newInstances = new Set<Element>();
		for (const [element, configuration] of preparation.wicElementsConfigurations) {
			if (configuration.kind === 'instance') newInstances.add(element);
		}
		if (newInstances.size) {
			for (const { configuration } of state.summaries.entries.values()) {
				const matches = resolveSummarySources(state, configuration, newInstances);
				if (matches.length) summaries.set(configuration, matches);
			}
		}
	}

	// Remove rejected attributes after every selector has queried the same document.
	for (const [element, name] of rejectedReferences) element.removeAttribute(name);
	return { cloners, removers, summaries };
}

/**
 * Saves one receiver's final configurations from the completed batch.
 * @param configuration Element configuration whose attributes receive the resolved configurations.
 * @param batch Shared copy results for the current traversal.
 */
function resolveConfigurationCopies(
	configuration: WicElementConfiguration,
	batch: ReturnType<typeof createCopyResolutionBatch>,
): void {
	if (!configuration.receiver) return;
	for (const [name, attribute] of configuration.attributes) {
		if (attribute.kind && attribute.resolved === undefined) {
			attribute.resolved = materializeConfiguration(batch.get(configuration, name));
		}
	}
}

/** Applies the retention setting using the element's resolved configurations or accepted inert definitions. */
function publishConfigurations(configuration: WicElementConfiguration, keepConfigurations: boolean): void {
	const { element, attributes, receiver } = configuration;
	for (const [name, attribute] of attributes) {
		if (attribute.kind) {
			attribute.resolvedValue = receiver
				? serializeConfiguration(attribute.resolved ?? null) : attribute.definition?.text ?? '';
		}
		if (name === 'id') continue;
		const rejected = attribute.rejected || (attribute.kind && (!attribute.definition ||
			(receiver && attribute.resolved === null && attribute.definition.kind === 'expression' &&
				attribute.definition.parts !== null)));
		if (!keepConfigurations || rejected) element.removeAttribute(name);
		else element.setAttribute(name, attribute.resolvedValue);
	}
}
