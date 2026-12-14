import { discardBareAttributeValue, indexAttributeDepth } from './bare-attributes';
import { diagnostics } from './diagnostics';
import { HTML_NAMESPACE_URI } from './constants';
import { INSTANCE_ATTRIBUTES, type CapturedAttributes } from './configuration-data';
import { readConfigurationDefinition } from './configuration-reading';
import { DEFAULT_DYNAMIC_PARAMETERS } from './configuration-scopes';
import { prepareTemplateArguments } from './template-arguments';

/** One initial template definition retained independently of its authored declaration. */
export interface SavedTemplate {
	/** Authored ID; the lookup key uses its browser-normalized HTML tag spelling. */
	readonly id: string;
	/** Actual declaration retained for diagnostics and optional inspection after removal. */
	readonly element: HTMLTemplateElement;
	/** Saved template that receives replacements and arguments from this specialization. */
	readonly baseTemplate?: SavedTemplate;
	/** Bare setting supplied by this declaration or a template it inherits. */
	readonly unwrap?: true;
	/** Only this declaration's strings apply to its own defaults and content. */
	readonly argumentMatcher?: RegExp;
	/** This declaration's ID and local defaults, including authored text for deferred configurations. */
	readonly attributes: ReadonlyMap<string, string>;
	/** This declaration's detached index attribute nodes preserve names accepted by the HTML parser. */
	readonly indexAttributes?: ReadonlyMap<string, Attr>;
	/** Effective checked, rejected and deferred configurations for instance defaults and direct template copies. */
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

/** Links the specialization to its base and saves each effective configuration under the specialization's ID. */
function inheritTemplateConfigurations(template: SavedTemplate, baseTemplate: SavedTemplate): SavedTemplate {
	// Each ID needs distinct records for copy resolution. Even rejected and deferred overrides take precedence.
	for (const [name, attribute] of baseTemplate.configurations) {
		if (!template.configurations.has(name)) template.configurations.set(name, { ...attribute });
	}
	// Expansion needs each declaration's local defaults when its incoming argument values are available.
	return { ...template, baseTemplate, unwrap: template.unwrap ?? baseTemplate.unwrap };
}

/** Resolves each inheritance chain once, then discards every definition with an invalid chain. */
function resolveTemplateInheritance(
	templates: Map<string, SavedTemplate>, inherits: ReadonlyMap<SavedTemplate, string>,
): void {
	const resolved = new Map<SavedTemplate, SavedTemplate | null>();
	for (const template of templates.values()) {
		if (!inherits.has(template) || resolved.has(template)) continue;
		const chain: SavedTemplate[] = [];
		const active = new Set<SavedTemplate>();

		// Follow the exact saved IDs until the chain reaches an independent or already resolved definition.
		let current = template;
		let base: SavedTemplate | null;
		for (;;) {
			const saved = resolved.get(current);
			if (saved !== undefined) {
				base = saved;
				break;
			}
			const inherit = inherits.get(current);
			if (inherit === undefined) {
				base = current;
				break;
			}
			chain.push(current);
			active.add(current);
			const inherited = findSavedTemplate(templates, inherit);
			if (!inherited || active.has(inherited)) {
				diagnostics.error({
					source: current.element, attributeName: 'inherit', attributeValue: inherit,
					reason: inherited ? 'Template inheritance cycle.' : 'The inherit attribute names an unknown template.',
					details: inherited && { cycle: [...chain.slice(chain.indexOf(inherited)).map(({ id }) => id), inherited.id] },
				});
				base = null;
				break;
			}
			current = inherited;
		}

		// Resolve inherited settings from the base outward, or discard the whole chain when the base is invalid.
		for (let index = chain.length - 1; index >= 0; index--) {
			const specialization = chain[index]!;
			base = base && inheritTemplateConfigurations(specialization, base);
			resolved.set(specialization, base);
		}
	}

	// Leave discovery's lookup intact during resolution so every forward or dependent reference sees the same declarations.
	for (const [tag, template] of templates) {
		const saved = resolved.get(template);
		if (saved === null) templates.delete(tag);
		else if (saved) templates.set(tag, saved);
	}
}

/**
 * Saves all initial HTML template definitions in one document-level lookup.
 * Call once before expansion and retain the result for later expansion and cloning.
 *
 * @param document Initial document whose template declarations are captured before expansion.
 * @param keepConfigurations Whether saved declarations remain in the document for inspection.
 * @param parameters Saved substitution strings for template source checks.
 * @returns Usable saved definitions keyed by browser-normalized HTML tag names.
 */
export function discoverTemplates(
	document: Document,
	keepConfigurations = true,
	parameters = DEFAULT_DYNAMIC_PARAMETERS,
): ReadonlyMap<string, SavedTemplate> {
	// Capture only the initial document query; native template content stays outside discovery.
	const templates = new Map<string, SavedTemplate>();
	const inherits = new Map<SavedTemplate, string>();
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

		// Save the declaration's expansion settings separately from the attributes that can supply instance defaults.
		const inherit = declaration.getAttribute('inherit');
		const unwrap = declaration.getAttributeNode('unwrap');
		const argumentMatcher = prepareTemplateArguments(declaration.getAttribute('arguments'));
		if (unwrap) discardBareAttributeValue(unwrap);

		// Save accepted bare defaults. Index attribute nodes preserve names that the string-based DOM setter can reject.
		const attributes = new Map<string, string>();
		let indexAttributes: Map<string, Attr> | undefined;
		for (const attribute of declaration.attributes) {
			const { name } = attribute;
			if (name === 'inherit' || name === 'unwrap' || name === 'arguments') continue;
			const depth = indexAttributeDepth(name, index);
			if (depth || name === 'scope' || name === 'index') discardBareAttributeValue(attribute);
			if (depth) (indexAttributes ??= new Map()).set(name, attribute.cloneNode() as Attr);
			attributes.set(name, attribute.value);
		}
		// Keep a private content snapshot and expose only fresh copies to expansion.
		const content = declaration.content.cloneNode(true) as DocumentFragment;
		// An argument can supply entire list items or copy calls. Only the instance can read those configurations.
		const configurations: CapturedAttributes = new Map();
		for (const [name, kind] of INSTANCE_ATTRIBUTES) {
			const originalValue = attributes.get(name);
			if (!kind || originalValue === undefined) continue;
			if (argumentMatcher && originalValue.search(argumentMatcher) !== -1) {
				configurations.set(name, { kind, originalValue, resolvedValue: originalValue, deferred: true });
				continue;
			}

			// Save the checked definition for reuse and retain only accepted text on the declaration.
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
		const template: SavedTemplate = {
			id,
			element: declaration,
			unwrap: unwrap ? true : undefined,
			argumentMatcher,
			attributes,
			indexAttributes,
			configurations,
			cloneContent: () => content.cloneNode(true) as DocumentFragment,
		};
		templates.set(tagName, template);
		if (inherit?.trim()) inherits.set(template, inherit);
		if (!keepConfigurations) declaration.remove();
	});

	// Resolve inheritance after discovery so the base declaration can appear anywhere in the document.
	if (inherits.size) resolveTemplateInheritance(templates, inherits);
	return templates;
}
