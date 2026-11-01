import type { createTemplateNestingGuard } from './template-nesting';
import type { SavedTemplate } from './template-discovery';

/** One expanded instance and the configuration presence retained for its lifetime. */
export interface InstanceRecord {
	readonly element: Element;
	readonly template: SavedTemplate;
	/** Captured after template defaults, before later validation or attribute removal. */
	readonly selectablePresent: boolean;
	/** Captured after template defaults, before later validation or attribute removal. */
	readonly selectedPresent: boolean;
}

/**
 * Applies one saved template's defaults and resolved content to an instance.
 * Nested expansion belongs to the caller, which enforces the nesting limit throughout the nested operation.
 *
 * @param element Instance whose direct replacements supply content for this expansion.
 * @param template Saved definition already matched to this instance by its caller.
 * @param allocateId Shared runtime allocator that preserves authored IDs and assigns missing ones.
 * @returns The expanded element, its saved definition, and its post-default configuration presence.
 */
export function expandInstance(
	element: Element,
	template: SavedTemplate,
	allocateId: (element: Element) => string,
): InstanceRecord {
	// Retain direct sources before replacing content; later same-name sources take precedence.
	const replacements = new Map<string, Element>();
	Array.from(element.children).forEach(child => {
		if (child.localName !== 'replacement') return;
		const name = child.getAttribute('for');
		if (name !== null) replacements.set(name, child);
	});

	// Inherit all defaults except the declaration ID, preserving even empty instance overrides.
	template.attributes.forEach((value, name) => {
		if (name !== 'id' && !element.hasAttribute(name)) element.setAttribute(name, value);
	});
	allocateId(element);

	// Save presence independently of later expression validation and configuration cleanup.
	const record: InstanceRecord = {
		element,
		template,
		selectablePresent: element.hasAttribute('selectable'),
		selectedPresent: element.hasAttribute('selected'),
	};

	// Capture only original placeholders, including forwarding layers but excluding native template content.
	const content = template.cloneContent();
	const placeholders = content.querySelectorAll('placeholder[for]');
	placeholders.forEach(placeholder => {
		// An earlier replacement may have discarded this placeholder along with its enclosing default.
		if (!content.contains(placeholder)) return;
		const replacement = replacements.get(placeholder.getAttribute('for')!);

		if (replacement) {
			// Give each destination independent copies; supplied placeholders are outside the captured set.
			placeholder.replaceWith(...Array.from(replacement.childNodes, child => child.cloneNode(true)));
		} else {
			// Promote the original default children so their surviving placeholders remain in this pass.
			placeholder.replaceWith(...Array.from(placeholder.childNodes));
		}
	});

	// Replace only this instance's content, preserving nested replacement wrappers for their later callers.
	element.replaceChildren(content);
	return record;
}

/**
 * Expands instances in an initial document or an explicitly supplied unprepared subtree.
 * Callers retain the saved definitions and shared services; this operation visits only the supplied root and descendants.
 *
 * @param root Initial document, new subtree root, or fragment whose instances are ready for expansion.
 * @param templates Previously discovered definitions keyed by browser-normalized HTML tag names.
 * @param allocateId Shared runtime allocator reused by every expansion.
 * @param guard Shared nesting guard that counts occurrences through their complete nested expansion.
 * @returns Records for started expansions in parent-before-child order, excluding invocations above the nesting limit.
 */
export function expandInstances(
	root: Document | DocumentFragment | Element,
	templates: ReadonlyMap<string, SavedTemplate>,
	allocateId: (element: Element) => string,
	guard: ReturnType<typeof createTemplateNestingGuard>,
): InstanceRecord[] {
	// Keep this operation's records separate from any instances prepared by earlier operations.
	const instances: InstanceRecord[] = [];

	// Read children only after their parent's expansion has produced the content that will survive.
	function visitChildren(parent: ParentNode): void {
		Array.from(parent.children).forEach(visit);
	}

	function visit(element: Element): void {
		// Native declarations and their contents remain inert, even when copied into the live subtree.
		const isHtml = element.namespaceURI === 'http://www.w3.org/1999/xhtml';
		if (isHtml && element.localName === 'template') return;
		const template = isHtml ? templates.get(element.localName) : undefined;

		// Ordinary containers contribute no instance record but can contain eligible descendants.
		if (!template) return visitChildren(element);

		// Refuse excess occurrences before preparation; accepted instance IDs exist before descendants are visited.
		guard(template, element, () => {
			instances.push(expandInstance(element, template, allocateId));
			visitChildren(element);
		});
	}

	// Include an element root itself, while documents and fragments supply only their child elements.
	if ('localName' in root) visit(root);
	else visitChildren(root);
	return instances;
}
