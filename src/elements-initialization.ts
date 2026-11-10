import { traverseElements, type PreparationResult } from './template-expansion';
import { readConfigurationDefinitions } from './configuration-definitions';
import { publishConfigurations, resolveConfigurationCopies, type ConfigurationOwner } from './configuration-copying';
import { getWicState } from './wic-state';

/**
 * Traverses a root, then validates and publishes its newly captured configurations.
 * @param root Initial document or later subtree to prepare.
 * @returns Records for the elements newly initialized by this call.
 */
export function initializeElements(root: Document | DocumentFragment | Element): PreparationResult {
	const state = getWicState();
	const { result, owners } = traverseElements(root, state);
	readConfigurationDefinitions(owners);
	resolveConfigurationCopies(state.sources, owners);
	publishConfigurations(owners, state.keepConfigurations);
	if (!state.keepConfigurations) promoteClipboardChildren(owners);
	return result;
}

/** Promotes clipboard children after resolution. The source registry retains their wrapper definitions. */
function promoteClipboardChildren(owners: readonly ConfigurationOwner[]): void {
	for (const { element } of owners) {
		if (element.localName === 'wic-clipboard') {
			element.replaceWith(...Array.from(element.childNodes));
		}
	}
}
