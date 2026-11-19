import { traverseElements, type PreparationBatch } from './template-expansion';
import type { WicElementConfiguration } from './configuration-data';
import { createCopyResolutionBatch, materializeConfiguration, serializeConfiguration } from './expression-copying';
import { resolveProvidedElementsReferences, type WicElementWithTargets } from './provided-elements-references-validation';
import { activateReactivity, pauseReactivity, setupReactivity } from './reactivity';
import { getWicState } from './wic-state';
import { reset } from './reset';

/**
 * Prepares the new elements in a root and settles their reactive behavior.
 * @param root Initial document or later subtree to prepare. Document selectors see the connected document.
 * @returns Records for the elements newly initialized by this call.
 */
export function initializeElements(root: Document | DocumentFragment | Element): PreparationBatch {
	const state = getWicState();
	pauseReactivity();
	const preparation = traverseElements(root, state);
	const { wicElementsConfigurations, wicElementsWithTargets } = preparation;

	// Build the batch after traversal so copies can refer to elements visited later.
	const receivers = Array.from(wicElementsConfigurations.values()).filter(configuration => configuration.receiver);
	const batch = createCopyResolutionBatch(state.sources, receivers);
	for (const configuration of wicElementsConfigurations.values()) {
		resolveConfigurationCopies(configuration, batch);
		publishConfigurations(configuration, state.keepConfigurations);
		setupReactivity(configuration, state);
	}

	resolveProvidedElementsReferences(wicElementsWithTargets, state);
	applyProvidedElementsLocks(wicElementsWithTargets);

	// Existing and new instances resume together after all new configurations and controls have been prepared.
	activateReactivity();

	return preparation;
}

/**
 * Installs delegated WIC click handling once for the current game.
 * @param document Document containing the prepared instances and controls.
 */
export function initializeClicks(document: Document): void {
	const wic = getWicState();
	if (wic.clicksInitialized) return;
	wic.clicksInitialized = true;

	// The first eligible instance or reset receives the click, including when a choice cannot change selection.
	document.addEventListener('click', event => {
		if (!wic.clicksEnabled) return;
		for (const target of event.composedPath()) {
			const configuration = wic.preparedElements.get(target as Element);
			if (typeof configuration !== 'object') continue;
			if (configuration.kind === 'instance' && configuration.toggleSelection) {
				configuration.toggleSelection();
				break;
			}
			if (configuration.kind === 'provided' && configuration.element.localName === 'wic-reset') {
				reset();
				break;
			}
		}
	}, true);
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
