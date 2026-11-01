import type { Diagnostics } from './diagnostics';
import type { SavedTemplate } from './template-discovery';

/** Maximum active occurrences of one saved template on an expansion path. */
export const TEMPLATE_NESTING_LIMIT = 30;

/**
 * Creates a synchronous guard enforcing a per-template nesting limit on an expansion path.
 * Reuse it for nested expansion and later preparation; completed subtrees consume no allowance.
 *
 * @param diagnostics Shared reporting service for nesting-limit errors and refused saved template IDs.
 * @param limit Positive integer maximum active occurrences per template; defaults to TEMPLATE_NESTING_LIMIT.
 * @returns A function taking a saved definition, its instance element and a synchronous expansion callback.
 * It returns false without starting an occurrence above the limit, or true after an accepted callback completes.
 * Nested invocations must share this guard; callbacks prepare instance IDs before visiting descendants.
 */
export function createTemplateNestingGuard(
	diagnostics: Diagnostics,
	limit: number = TEMPLATE_NESTING_LIMIT,
): (template: SavedTemplate, element: Element, expand: () => void) => boolean {
	// Reuse one mutable count/context record while each template remains active.
	const active = new Map<SavedTemplate, { count: number; element: Element }>();

	return (template, element, expand) => {
		// Attribute refusal to the last permitted active occurrence, leaving the refused element entirely untouched.
		let entry = active.get(template);
		if (entry && entry.count >= limit) {
			diagnostics.error({
				source: { elementId: entry.element.id, elementTagName: entry.element.localName },
				reason: 'Template nesting limit exceeded.',
				details: { templateId: template.id, limit },
			});
			return false;
		}

		// Allocate only for a newly active template, then save the parent context without another record.
		if (!entry) {
			entry = { count: 0, element };
			active.set(template, entry);
		}
		const previousElement = entry.element;
		entry.count += 1;
		entry.element = element;
		try {
			expand();
			return true;
		} finally {
			// Release this occurrence and restore its parent context after either success or failure.
			entry.count -= 1;
			entry.element = previousElement;
			if (entry.count === 0) active.delete(template);
		}
	};
}
