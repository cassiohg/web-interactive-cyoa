import { initializeElements } from '../../src/elements-initialization.ts';
import type { SavedTemplate } from '../../src/template-discovery.ts';
import { createPreparation } from '../../src/template-expansion.ts';
import type { createTemplateNestingGuard } from '../../src/template-nesting.ts';

/** Runs element initialization with the same traversal and guard across test batches. */
export function createTestPreparation(
	templates: ReadonlyMap<string, SavedTemplate>,
	guard: ReturnType<typeof createTemplateNestingGuard>,
	keepConfigurations: boolean,
) {
	const traverse = createPreparation(templates, guard, keepConfigurations);
	return (root: Document | DocumentFragment | Element) => initializeElements(root, traverse, keepConfigurations);
}
