import { createRoot } from 'solid-js';
import { expandTemplates } from './templates';

let disposeRuntime: (() => void) | undefined;

/**
 * Starts a new WIC runtime for one document or subtree.
 *
 * This function implements the lifecycle described in
 * `docs/design.md#initialization-and-runtime-ownership`.
 *
 * @param root - The document or subtree containing the template declarations and instances to expand.
 * @returns Nothing.
 */
export function initialize(root: ParentNode = document): void {
	// Dispose the previous Solid owner so repeated initialization cannot retain reactive work from an older scan.
	disposeRuntime?.();

	// Give this initialization one owner that current expansion and future reactive behavior can share.
	createRoot((dispose) => {
		disposeRuntime = dispose;
		expandTemplates(root);
	});
}

/**
 * Starts WIC against the complete document after the document-readiness gate opens.
 *
 * @returns Nothing.
 */
function start(): void {
	initialize(document);
}

// Wait for designer-authored markup to finish parsing, but do not delay startup when the script loads later.
if (document.readyState === 'loading') {
	document.addEventListener('DOMContentLoaded', start, { once: true });
} else {
	start();
}
