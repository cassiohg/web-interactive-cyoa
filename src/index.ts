import { createRoot } from '@solidjs/signals';
import { runtime } from './runtime';
import { discoverTemplates } from './template-discovery';
import { createPreparation } from './template-expansion';
import { createTemplateNestingGuard } from './template-nesting';

// Startup waits for the shared runtime so native DOM readiness and initial debug processing finish first.
runtime.then(context => {
	// Startup creates its reactive owner inside this continuation.
	// Asynchronous work does not inherit an earlier owner, so synchronous initialization runs inside this root.
	createRoot(() => {
		// Discovery saves the initial declarations before preparation expands instances or changes their configuration.
		const templates = discoverTemplates(context.document, context.diagnostics, context.debugSettings.keepConfigurations);

		// Startup creates one guarded preparation operation using the shared services and saved keepConfigurations setting.
		const guard = createTemplateNestingGuard(context.diagnostics);
		const prepare = createPreparation(
			templates, context.allocateId, guard, context.diagnostics, context.debugSettings.keepConfigurations,
		);

		// The existing parent-first traversal expands the document and resolves each scope before visiting its descendants.
		prepare(context.document);
	});
});
