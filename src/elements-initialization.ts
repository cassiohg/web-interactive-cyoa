import { traverseElements, type PreparationResult } from './template-expansion';
import type { CapturedAttributes } from './configuration-data';
import { readConfigurationDefinition } from './configuration-reading';
import {
	createCopyResolutionBatch, materializeConfiguration, serializeConfiguration, type ConfigurationOwner,
} from './expression-copying';
import { resolveProvidedElementsReferences, type PreparedControl } from './provided-elements-references-validation';
import { getWicState } from './wic-state';

/**
 * Traverses a root, then validates and publishes its newly captured configurations.
 * @param root Initial document or later subtree to prepare. Document selectors see the connected document.
 * @returns Records for the elements newly initialized by this call.
 */
export function initializeElements(root: Document | DocumentFragment | Element): PreparationResult {
	const state = getWicState();
	const { result, owners } = traverseElements(root, state);
	
	readConfigurationDefinitions(owners);
	resolveConfigurationCopies(state.sources, owners);
	publishConfigurations(owners, state.keepConfigurations);
	if (!state.keepConfigurations) promoteClipboardChildren(owners);

	resolveProvidedElementsReferences(result.controls, state);
	applyProvidedElementsLocks(result.controls);
	return result;
}

/**
 * Reads captured definitions after traversal. Inert sources get a syntax check without a receiving scope.
 * @param owners Owners captured during the current traversal, in visitation order.
 */
function readConfigurationDefinitions(
	owners: readonly { readonly element: Element; readonly attributes: CapturedAttributes; readonly receiver: boolean }[],
): void {
	// Reuse checked definitions, including inherited ones and null results for rejected syntax.
	for (const owner of owners) {
		for (const [name, attribute] of owner.attributes) {
			if (!attribute.kind || attribute.definition !== undefined) continue;
			attribute.definition = readConfigurationDefinition(
				owner.element, name, attribute.kind, attribute.originalValue, !owner.receiver,
			);
		}
	}
}

/**
 * Resolves and validates configurations for the current receivers.
 * @param registry Saved owners indexed by final ID, including owners from earlier preparations.
 * @param owners Owners captured during the current traversal with reusable definitions already read.
 */
function resolveConfigurationCopies(
	registry: ReadonlyMap<string, ConfigurationOwner>,
	owners: readonly ConfigurationOwner[],
): void {
	const receivers = owners.filter(owner => owner.receiver);
	const batch = createCopyResolutionBatch(registry, receivers);
	for (const owner of receivers) {
		for (const [name, attribute] of owner.attributes) {
			if (attribute.kind) attribute.resolved = materializeConfiguration(batch.get(owner, name));
		}
	}
}

/** Applies the retention setting using the completed receiver records and accepted inert definitions. */
function publishConfigurations(owners: readonly ConfigurationOwner[], keepConfigurations: boolean): void {
	for (const owner of owners) {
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
}

/** Promotes clipboard children after resolution. The source registry retains their wrapper definitions. */
function promoteClipboardChildren(owners: readonly ConfigurationOwner[]): void {
	for (const { element } of owners) {
		if (element.localName === 'wic-clipboard') {
			element.replaceWith(...Array.from(element.childNodes));
		}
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
