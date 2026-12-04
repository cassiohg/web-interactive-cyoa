import { discardBareAttributeValue, indexAttributeDepth } from './bare-attributes';
import { diagnostics } from './diagnostics';
import { HTML_NAMESPACE_URI } from './constants';
import { INSTANCE_ATTRIBUTES, type CapturedAttributes } from './configuration-data';
import { readConfigurationDefinition } from './configuration-reading';
import { DEFAULT_DYNAMIC_PARAMETERS } from './configuration-scopes';

/** One initial template definition retained independently of its authored declaration. */
export interface SavedTemplate {
	/** Authored ID; the lookup key uses its browser-normalized HTML tag spelling. */
	readonly id: string;
	/** Actual declaration retained for diagnostics and optional inspection after removal. */
	readonly element: HTMLTemplateElement;
	/** Ordinary defaults and accepted reusable configuration text, excluding rejected expression defaults. */
	readonly attributes: ReadonlyMap<string, string>;
	/** Detached attribute nodes for inherited index attributes with names accepted by the HTML parser. */
	readonly indexAttributes?: ReadonlyMap<string, Attr>;
	/** Original configuration context and accepted definitions, also used for direct template copy targets. */
	readonly configurations: CapturedAttributes;
	/**
	 * Copies the saved unexpanded content without exposing the retained snapshot.
	 * @returns A fresh fragment whose nodes can be changed independently of every other copy.
	 */
	cloneContent(): DocumentFragment;
}

function normalizeTemplateTag(id: string): string {
	return id.replace(/[A-Z]/g, character => character.toLowerCase());
}

/**
 * Finds a template by its authored ID.
 * @param templates Definitions indexed by normalized tag name.
 * @param id Exact saved declaration ID to look up.
 * @returns The matching saved definition when present.
 */
export function findSavedTemplate(templates: ReadonlyMap<string, SavedTemplate>, id: string): SavedTemplate | undefined {
	const template = templates.get(normalizeTemplateTag(id));
	return template?.id === id ? template : undefined;
}

/**
 * Saves all initial HTML template definitions in one document-level lookup.
 * Call once before expansion and retain the result for later expansion and cloning.
 *
 * @param document Initial document whose template declarations are captured before expansion.
 * @param keepConfigurations Whether saved declarations remain in the document for inspection.
 * @param parameters Saved substitution strings for template source checks.
 * @returns Saved definitions keyed by browser-normalized HTML tag names, excluding reserved WIC names.
 */
export function discoverTemplates(
	document: Document,
	keepConfigurations = true,
	parameters = DEFAULT_DYNAMIC_PARAMETERS,
): ReadonlyMap<string, SavedTemplate> {
	// Capture only the initial document query; native template content stays outside discovery.
	const templates = new Map<string, SavedTemplate>();
	const index = parameters.strings.index;
	document.querySelectorAll('template[id]').forEach(element => {
		if (element.namespaceURI !== HTML_NAMESPACE_URI) return;
		const declaration = element as HTMLTemplateElement;
		const id = declaration.id;

		// Normalize only ASCII case to match HTML tag names, preserving the authored ID for diagnostics.
		const tagName = normalizeTemplateTag(id);

		// Keep WIC-provided element names unavailable to designer template expansion.
		if (tagName.startsWith('wic-')) {
			diagnostics.error({
				source: declaration,
				attributeName: 'id',
				attributeValue: id,
				reason: 'Template IDs must not use the reserved "wic-" prefix.',
			});
			return;
		}

		// Save accepted bare defaults. Index attribute nodes preserve names that the string-based DOM setter can reject.
		const attributes = new Map<string, string>();
		let indexAttributes: Map<string, Attr> | undefined;
		for (const attribute of declaration.attributes) {
			const { name } = attribute;
			const depth = indexAttributeDepth(name, index);
			if (depth || name === 'scope' || name === 'index') discardBareAttributeValue(attribute);
			if (depth) (indexAttributes ??= new Map()).set(name, attribute.cloneNode() as Attr);
			attributes.set(name, attribute.value);
		}
		// Keep a private content snapshot and expose only fresh copies to expansion.
		const content = declaration.content.cloneNode(true) as DocumentFragment;
		// Check configurations before defaults reach instances, retaining source context independently of accepted text.
		const configurations: CapturedAttributes = new Map();
		for (const [name, kind] of INSTANCE_ATTRIBUTES) {
			const originalValue = attributes.get(name);
			if (!kind || originalValue === undefined) continue;
			const definition = readConfigurationDefinition(declaration, name, kind, originalValue, true, parameters);
			configurations.set(name, { kind, originalValue, resolvedValue: definition?.text ?? '', definition });
			if (definition) {
				attributes.set(name, definition.text);
				if (keepConfigurations) declaration.setAttribute(name, definition.text);
			} else {
				attributes.delete(name);
				if (keepConfigurations) declaration.removeAttribute(name);
			}
		}
		templates.set(tagName, {
			id,
			element: declaration,
			attributes,
			indexAttributes,
			configurations,
			cloneContent: () => content.cloneNode(true) as DocumentFragment,
		});
		if (!keepConfigurations) declaration.remove();
	});

	// Return the fixed definitions for later expansion and cloning without further discovery.
	return templates;
}
