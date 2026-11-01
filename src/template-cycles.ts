import type { Diagnostics } from './diagnostics';
import type { SavedTemplate } from './template-discovery';

/**
 * Creates a synchronous guard for actual template expansion, without scanning saved definitions.
 * Reuse it for nested expansion and later preparation; only the current active chain affects each invocation.
 *
 * @param diagnostics Shared reporting service for encountered cycles and their authored template IDs.
 * @returns A function taking a saved definition and a synchronous expansion callback. It returns false
 * when the definition is already active, or true after the callback completes. Nested invocations must use this same guard.
 */
export function createTemplateCycleGuard(
	diagnostics: Diagnostics,
): (template: SavedTemplate, expand: () => void) => boolean {
	// Map active definitions to their chain positions; the normal path needs no content scan or graph.
	const activeIndices = new Map<SavedTemplate, number>();
	const chain: SavedTemplate[] = [];

	return (template, expand) => {
		// Identify the detected cycle only when a definition repeats on the active expansion path.
		const cycleStart = activeIndices.get(template);
		if (cycleStart !== undefined) {
			const participants = chain.slice(cycleStart);
			diagnostics.error({
				source: { elementId: template.id, elementTagName: 'template' },
				reason: 'Template expansion cycle detected.',
				details: { templateIds: participants.map(participant => participant.id) },
			});
			return false;
		}

		// Keep the definition active through its nested expansion, retaining any work already started.
		activeIndices.set(template, chain.length);
		chain.push(template);
		try {
			expand();
			return true;
		} finally {
			// Always unwind so failed expansion cannot make later independent invocations appear recursive.
			chain.pop();
			activeIndices.delete(template);
		}
	};
}
