const PLACEHOLDER_TAG = 'place-holder';
const REPLACEMENT_TAG = 'replace-with';

/** The last replacement element supplied for each name in one instance. */
type ReplacementContent = Map<string, Element>;

/** Every template declaration indexed by its normalized instance tag name. */
type TemplateRegistry = Map<string, HTMLTemplateElement>;

// Weak membership prevents duplicate expansion without retaining removed instance elements for the module lifetime.
const expandedInstances = new WeakSet<HTMLElement>();

/**
 * Discovers every template beneath a root and expands all matching instances.
 *
 * This function implements `docs/design/templates.md#template-discovery-and-expansion`
 * and coordinates the nested behavior in `docs/design/templates.md#nested-instance-forwarding`.
 *
 * @param root - The document or subtree whose template declarations and instances form one expansion scan.
 * @returns A set of expanded instances in completion order, with nested instances before their containing instances.
 */
export function expandTemplates(root: ParentNode): Set<HTMLElement> {
	// Register every declaration before expansion so template order cannot affect nested instance discovery.
	const templates = Array.from(root.querySelectorAll<HTMLTemplateElement>('template[id]'));
	const registry: TemplateRegistry = new Map(
		templates.map((template) => [template.id.toLowerCase(), template]),
	);
	const instances = new Set<HTMLElement>();

	// Search by registered tag name, then let the recursive helper complete each matching instance only once.
	for (const tagName of registry.keys()) {
		const matchingInstances = root.querySelectorAll<HTMLElement>(tagName);

		for (const instance of matchingInstances) {
			expandInstance(instance, registry, instances, new Set());
		}
	}

	return instances;
}

/**
 * Expands one instance and every nested instance introduced by its template.
 *
 * @param instance - The element whose tag name identifies the template to clone.
 * @param registry - The complete template lookup collected before any expansion began.
 * @param instances - The shared set that records each successfully expanded instance in completion order.
 * @param ancestors - Template names already active in this recursive branch, used to stop circular nesting.
 * @returns Nothing.
 */
function expandInstance(
	instance: HTMLElement,
	registry: TemplateRegistry,
	instances: Set<HTMLElement>,
	ancestors: Set<string>,
): void {
	// A nested recursive pass and the later registry scan may encounter the same element.
	if (expandedInstances.has(instance)) return;

	// Resolve the declaration from the element's normalized HTML tag name.
	const tagName = instance.localName;
	const template = registry.get(tagName);
	if (!template) return;

	// Mark first so an element rejected as circular cannot be retried later by the outer registry scan.
	expandedInstances.add(instance);
	if (ancestors.has(tagName)) return;

	// Apply declaration defaults before replacing the instance's original children.
	applyTemplateAttributes(template, instance);

	// Capture replacement sources before the original instance content is discarded.
	const replacements = readReplacements(instance);

	// Work in a detached clone so the instance receives only fully resolved content.
	const content = template.content.cloneNode(true) as DocumentFragment;

	// Resolve all placeholders in this template scope, including those forwarded into nested replacements.
	for (const placeholder of Array.from(content.querySelectorAll<HTMLElement>(PLACEHOLDER_TAG))) {
		const name = placeholder.getAttribute('name');
		const replacement = name ? replacements.get(name) : undefined;

		// Clone supplied nodes for fan-out because one source value may populate several template destinations.
		const replacementNodes = replacement
			? Array.from(replacement.childNodes, (child) => child.cloneNode(true))
			: Array.from(placeholder.childNodes);

		placeholder.replaceWith(...replacementNodes);
	}

	// Give every nested branch its own ancestry set so sibling expansions cannot affect each other.
	const nestedAncestors = new Set(ancestors);
	nestedAncestors.add(tagName);

	// Expand nested instances after forwarding is resolved and before their enclosing instance is committed.
	for (const nestedTagName of registry.keys()) {
		const nestedInstances = Array.from(content.querySelectorAll<HTMLElement>(nestedTagName));

		for (const nestedInstance of nestedInstances) {
			expandInstance(nestedInstance, registry, instances, nestedAncestors);
		}
	}

	// Commit the completed clone and record this instance after all nested instances.
	instance.replaceChildren(content);
	instances.add(instance);
}

/**
 * Applies template attribute defaults while preserving instance-specific values.
 *
 * @param template - The declaration whose attributes provide defaults.
 * @param instance - The destination element whose existing attributes have precedence.
 * @returns Nothing.
 */
function applyTemplateAttributes(
	template: HTMLTemplateElement,
	instance: HTMLElement,
): void {
	// Classes are additive because both the reusable structure and this particular instance may need styling hooks.
	const templateClasses = Array.from(template.classList);
	instance.classList.add(...templateClasses);

	// The template ID names the declaration, while all other absent attributes act as instance defaults.
	for (const attribute of Array.from(template.attributes)) {
		if (attribute.name === 'id' || attribute.name === 'class') continue;
		if (instance.hasAttribute(attribute.name)) continue;

		instance.setAttribute(attribute.name, attribute.value);
	}
}

/**
 * Selects the named replacement values provided directly by an instance.
 *
 * @param instance - The instance whose direct children may contain replacement elements.
 * @returns One replacement per name; later same-named elements overwrite earlier ones.
 */
function readReplacements(instance: HTMLElement): ReplacementContent {
	const replacements: ReplacementContent = new Map();

	// Read only direct children so replacements forwarded to nested instances remain in their own scope.
	for (const child of Array.from(instance.children)) {
		if (child.localName !== REPLACEMENT_TAG) continue;

		const name = child.getAttribute('name');
		if (!name) continue;

		// Map assignment intentionally makes the last same-named replacement win in DOM order.
		replacements.set(name, child);
	}

	return replacements;
}
