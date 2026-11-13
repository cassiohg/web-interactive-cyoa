import { traverseElements, type PreparationBatch } from './template-expansion';
import type { WicElementConfiguration } from './configuration-data';
import { createCopyResolutionBatch, materializeConfiguration, serializeConfiguration } from './expression-copying';
import { resolveProvidedElementsReferences, type WicElementWithTargets } from './provided-elements-references-validation';
import { getWicState } from './wic-state';

/**
 * Traverses a root, then resolves copies and publishes its newly prepared configurations.
 * @param root Initial document or later subtree to prepare. Document selectors see the connected document.
 * @returns Records for the elements newly initialized by this call.
 */
export function initializeElements(root: Document | DocumentFragment | Element): PreparationBatch {
	const state = getWicState();
	const preparation = traverseElements(root, state);
	const { wicElementsConfigurations, wicElementsWithTargets } = preparation;

	// Build the batch after traversal so copies can refer to elements visited later.
	const receivers = Array.from(wicElementsConfigurations.values()).filter(configuration => configuration.receiver);
	const batch = createCopyResolutionBatch(state.sources, receivers);
	for (const configuration of wicElementsConfigurations.values()) {
		resolveConfigurationCopies(configuration, batch);
		publishConfigurations(configuration, state.keepConfigurations);
	}

	resolveProvidedElementsReferences(wicElementsWithTargets, state);
	applyProvidedElementsLocks(wicElementsWithTargets);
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

/**
 * Applies initial locks to cloners and cloner-removers after reference resolution.
 * @param wicElementsWithTargets Newly prepared elements with their saved settings and resolved references.
 */
function applyProvidedElementsLocks(wicElementsWithTargets: ReadonlyMap<Element, WicElementWithTargets>): void {
	for (const configuration of wicElementsWithTargets.values()) {
		if (configuration.kind === 'cloner') {
			const { element, limit, template, locationTarget } = configuration;
			const limitReached = limit !== null && limit <= 0;
			element.classList.toggle('locked', !template || !locationTarget || limitReached);
		} else if (configuration.kind === 'cloner-remover' && !configuration.cloner) {
			configuration.element.classList.add('locked');
		}
	}
}
