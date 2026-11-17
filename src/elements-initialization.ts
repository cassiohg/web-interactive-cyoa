import { createSignal, flush, runWithOwner } from '@solidjs/signals';
import { traverseElements, type PreparationBatch } from './template-expansion';
import type { WicElementConfiguration } from './configuration-data';
import { createCopyResolutionBatch, materializeConfiguration, serializeConfiguration } from './expression-copying';
import { resolveProvidedElementsReferences, type WicElementWithTargets } from './provided-elements-references-validation';
import { setupReactivity } from './reactivity';
import { getWicState, type InstanceResetState } from './wic-state';

/**
 * Prepares the new elements in a root and settles their reactive behavior.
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
	const [evaluationEnabled, enableEvaluation] = createSignal(false);
	const [freezeEnabled, enableFreeze] = createSignal(false);
	for (const configuration of wicElementsConfigurations.values()) {
		resolveConfigurationCopies(configuration, batch);
		publishConfigurations(configuration, state.keepConfigurations);
		setupReactivity(configuration, state, evaluationEnabled, freezeEnabled);
	}

	resolveProvidedElementsReferences(wicElementsWithTargets, state);
	applyProvidedElementsLocks(wicElementsWithTargets);

	// State functions can now read every instance in the batch. Let all contributions and DOM effects land before freeze.
	runWithOwner(null, () => {
		enableEvaluation(true);
		flush();
		enableFreeze(true);
		flush();
	});
	return preparation;
}

/** Saves the initial settled instance states once, then enables delegated choice clicks. */
export function initializeClicks(document: Document, preparation: PreparationBatch): void {
	const wic = getWicState();
	if (wic.resetBaseline) return;
	const baseline = new Map<Element, InstanceResetState>();
	for (const configuration of preparation.wicElementsConfigurations.values()) {
		if (configuration.kind !== 'instance' || !configuration.state) continue;
		const { element, state } = configuration;
		const colors = new Map<string, boolean>();
		const resolved = configuration.attributes.get('colors')?.resolved;
		if (resolved?.kind === 'colors') {
			for (const { label } of resolved.items) colors.set(label, element.classList.contains(label));
		}
		baseline.set(element, { state: { ...state }, unselectable: element.classList.contains('unselectable'), colors });
	}
	wic.resetBaseline = baseline;

	// The first eligible instance receives the click even when its current state prevents a selection change.
	document.addEventListener('click', event => {
		for (const target of event.composedPath()) {
			const configuration = wic.preparedElements.get(target as Element);
			if (typeof configuration !== 'object' || configuration.kind !== 'instance' || !configuration.toggleSelection) continue;
			configuration.toggleSelection();
			break;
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
