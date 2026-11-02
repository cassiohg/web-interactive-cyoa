import type { Diagnostics } from './diagnostics';
import type { SavedTemplate } from './template-discovery';

/** Maximum active template invocations on an expansion path, shared by all saved definitions. */
export const TEMPLATE_NESTING_LIMIT = 100;

/**
 * Creates a synchronous guard enforcing a shared template nesting limit on an expansion path.
 * Reuse it for nested expansion and later preparation; completed subtrees consume no allowance.
 *
 * @param diagnostics Shared reporting service for nesting-limit errors and refused saved template IDs.
 * @param limit Positive integer maximum active template invocations; defaults to TEMPLATE_NESTING_LIMIT.
 * @returns A function taking a saved definition, its instance element and a synchronous expansion callback.
 * It returns false without starting an occurrence above the limit, or true after an accepted callback completes.
 * Nested invocations must share this guard; callbacks prepare instance IDs before visiting descendants.
 */
export function createTemplateNestingGuard(
	diagnostics: Diagnostics,
	limit: number = TEMPLATE_NESTING_LIMIT,
): (template: SavedTemplate, element: Element, expand: () => void) => boolean {
	// Every active invocation consumes one slot, regardless of its saved template.
	let activeCount = 0;
	let activeElement: Element | undefined;

	return (template, element, expand) => {
		// Attribute refusal to the last permitted active occurrence, leaving the refused element entirely untouched.
		if (activeElement && activeCount >= limit) {
			diagnostics.error({
				source: { elementId: activeElement.id, elementTagName: activeElement.localName },
				reason: 'Template nesting limit exceeded.',
				details: { templateId: template.id, limit },
			});
			return false;
		}

		// Keep the preceding instance context until this invocation and its descendants finish.
		const previousElement = activeElement;
		activeCount += 1;
		activeElement = element;
		try {
			expand();
			return true;
		} finally {
			// Release this occurrence and restore its parent context after either success or failure.
			activeCount -= 1;
			activeElement = previousElement;
		}
	};
}
