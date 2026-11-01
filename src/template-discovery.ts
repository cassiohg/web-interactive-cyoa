import type { Diagnostics } from './diagnostics';

/** One initial template definition retained independently of its authored declaration. */
export interface SavedTemplate {
	/** Authored ID; the lookup key uses its browser-normalized HTML tag spelling. */
	readonly id: string;
	readonly attributes: ReadonlyMap<string, string>;
	/**
	 * Copies the saved unexpanded content without exposing the retained snapshot.
	 * @returns A fresh fragment whose nodes can be changed independently of every other copy.
	 */
	cloneContent(): DocumentFragment;
}

/**
 * Saves all initial HTML template definitions in one document-level lookup.
 * Call once before expansion and retain the result for later expansion and cloning.
 *
 * @param document Initial document whose template declarations are captured before expansion.
 * @param diagnostics Shared reporting service for declarations using WIC's reserved namespace.
 * @returns Saved definitions keyed by browser-normalized HTML tag names, excluding reserved WIC names.
 */
export function discoverTemplates(document: Document, diagnostics: Diagnostics): ReadonlyMap<string, SavedTemplate> {
	// Capture only the initial document query; native template content stays outside discovery.
	const templates = new Map<string, SavedTemplate>();
	document.querySelectorAll('template[id]').forEach(element => {
		if (element.namespaceURI !== 'http://www.w3.org/1999/xhtml') return;
		const declaration = element as HTMLTemplateElement;
		const id = declaration.id;

		// Normalize only ASCII case to match HTML tag names, preserving the authored ID for diagnostics.
		const tagName = id.replace(/[A-Z]/g, character => character.toLowerCase());

		// Keep WIC-provided element names unavailable to designer template expansion.
		if (tagName.startsWith('wic-')) {
			diagnostics.error({
				source: {
					elementId: id,
					elementTagName: declaration.localName,
					attributeName: 'id',
					attributeValue: id,
				},
				reason: 'Template IDs must not use the reserved "wic-" prefix.',
			});
			return;
		}

		// Detach saved attributes and content from the declaration, exposing only fresh content copies.
		const attributes = new Map(Array.from(declaration.attributes, attribute => [attribute.name, attribute.value]));
		const content = declaration.content.cloneNode(true) as DocumentFragment;
		templates.set(tagName, {
			id,
			attributes,
			cloneContent: () => content.cloneNode(true) as DocumentFragment,
		});
	});

	// Return the fixed definitions for later expansion and cloning without further discovery.
	return templates;
}
