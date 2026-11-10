import type { SavedTemplate } from './template-discovery';
import { createPreparation, type PreparationResult } from './template-expansion';
import { createTemplateNestingGuard } from './template-nesting';
import { validateConfigurationDefinitions } from './configuration-definitions';
import { resolveConfigurationCopies, type ConfigurationOwner } from './configuration-copying';

/**
 * Traverses a root, then validates and publishes its newly captured configurations.
 * @param root Initial document or later subtree to prepare.
 * @param templatesOrTraversal Saved template definitions or an existing traversal that retains earlier state.
 * @param keepConfigurations Whether to retain accepted configuration in the HTML. Use the traversal's setting when reusing it.
 * @returns Records for the elements newly initialized by this call.
 */
export function initializeElements(
	root: Document | DocumentFragment | Element,
	templatesOrTraversal: ReadonlyMap<string, SavedTemplate> | ReturnType<typeof createPreparation>,
	keepConfigurations: boolean,
): PreparationResult {
	const traverse = typeof templatesOrTraversal === 'function'
		? templatesOrTraversal
		: createPreparation(templatesOrTraversal, createTemplateNestingGuard(), keepConfigurations);
	const { result, owners, sources } = traverse(root);
	validateConfigurationDefinitions(owners);
	resolveConfigurationCopies(sources, owners, keepConfigurations);
	if (!keepConfigurations) promoteClipboardChildren(owners);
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
