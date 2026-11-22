import { traverseElements, type PreparationBatch } from './template-expansion';
import type { WicElementConfiguration } from './configuration-data';
import { createCopyResolutionBatch, materializeConfiguration, serializeConfiguration } from './expression-copying';
import { resolveProvidedElementsReferences } from './provided-elements-references-validation';
import { activateReactivity, pauseReactivity, setupReactivity } from './reactivity';
import { getWicState } from './wic-state';
import { initializeClonerControls, removeElements } from './cloning';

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
	const { wicElementsConfigurations, wicElementsWithTargets } = preparation;

	// Build the batch after traversal so copies can refer to elements visited later.
	const receivers = Array.from(wicElementsConfigurations.values()).filter(configuration => configuration.receiver);
	const batch = createCopyResolutionBatch(state.sources, receivers);
	const removeCounterChildren = (counter: Element) => removeElements(state, counter.children);
	for (const configuration of wicElementsConfigurations.values()) {
		resolveConfigurationCopies(configuration, batch);
		publishConfigurations(configuration, state.keepConfigurations);
		setupReactivity(configuration, state, removeCounterChildren);
	}

	resolveProvidedElementsReferences(wicElementsWithTargets, state);
	initializeClonerControls(state, wicElementsWithTargets);
	registerPreparedClone?.(preparation);

	// Existing and new instances resume together after all new configurations and controls have been prepared.
	activateReactivity();

	return preparation;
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
		if (attribute.kind) attribute.resolved = materializeConfiguration(batch.get(configuration, name));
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
