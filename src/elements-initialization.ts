import { traverseElements, type PreparationResult } from './template-expansion';
import {
	createCopyResolutionBatch, materializeConfiguration, serializeConfiguration, type ConfigurationOwner,
} from './expression-copying';
import { resolveProvidedElementsReferences, type PreparedControl } from './provided-elements-references-validation';
import { getWicState } from './wic-state';

/**
 * Traverses a root, then resolves copies and publishes its newly prepared configurations.
 * @param root Initial document or later subtree to prepare. Document selectors see the connected document.
 * @returns Records for the elements newly initialized by this call.
 */
export function initializeElements(root: Document | DocumentFragment | Element): PreparationResult {
	const state = getWicState();
	const { result, owners } = traverseElements(root, state);
	
	// Build the batch after traversal so copies can refer to later owners.
	const batch = createCopyResolutionBatch(state.sources, owners.filter(owner => owner.receiver));
	for (const owner of owners) {
		resolveConfigurationCopies(owner, batch);
		publishConfigurations(owner, state.keepConfigurations);
	}

	resolveProvidedElementsReferences(result.controls, state);
	applyProvidedElementsLocks(result.controls);
	return result;
}

/**
 * Saves one receiver's final configurations from the completed batch.
 * @param owner Owner whose captured attributes receive the resolved configurations.
 * @param batch Shared copy results for the current traversal.
 */
function resolveConfigurationCopies(
	owner: ConfigurationOwner,
	batch: ReturnType<typeof createCopyResolutionBatch>,
): void {
	if (!owner.receiver) return;
	for (const [name, attribute] of owner.attributes) {
		if (attribute.kind) attribute.resolved = materializeConfiguration(batch.get(owner, name));
	}
}

/** Applies the retention setting for one owner using its resolved configurations or accepted inert definitions. */
function publishConfigurations(owner: ConfigurationOwner, keepConfigurations: boolean): void {
	for (const [name, attribute] of owner.attributes) {
		if (attribute.kind) {
			attribute.resolvedValue = owner.receiver
				? serializeConfiguration(attribute.resolved ?? null) : attribute.definition?.text ?? '';
		}
		if (name === 'id') continue;
		const rejected = attribute.rejected || (attribute.kind && (!attribute.definition ||
			(owner.receiver && attribute.resolved === null && attribute.definition.kind === 'expression' &&
				attribute.definition.parts !== null)));
		if (!keepConfigurations || rejected) owner.element.removeAttribute(name);
		else owner.element.setAttribute(name, attribute.resolvedValue);
	}
}

/**
 * Applies initial locks to cloners and cloner-removers after reference resolution.
 * @param controls Newly prepared elements with their saved settings and resolved references.
 */
function applyProvidedElementsLocks(controls: ReadonlyMap<Element, PreparedControl>): void {
	for (const [element, control] of controls) {
		if (control.kind === 'cloner') {
			const limitReached = control.limit !== null && control.limit <= 0;
			element.classList.toggle('locked', !control.template || !control.locationTarget || limitReached);
		} else if (control.kind === 'cloner-remover' && !control.cloner) {
			element.classList.add('locked');
		}
	}
}
