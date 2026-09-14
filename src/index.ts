import { createRoot } from 'solid-js';
import { initializeLogic, readLogicAttribute, type LogicResult } from './logic';
import { handleSelectionClick } from './selection';
import { expandTemplates } from './templates';

export { initializeLogic } from './logic';
export { parseQueryValue } from './queries';
export type { BooleanOperator, ComparisonOperator, LabelComparison, QueryExpression } from './queries';

/**
 * Starts WIC once after the document-readiness gate opens.
 * Implements `docs/design.md#initialization-and-runtime-ownership`.
 *
 * @returns Nothing.
 */
function start(): void {
	// One page-lifetime owner contains the initial template expansion and logic setup.
	createRoot(() => {
		const instances = expandTemplates(document);

		// Validate shared declarations once before checking references, since expansion returns children before parents.
		const commonLogic = new Map<HTMLElement, LogicResult>();
		for (const instance of instances) {
			const common = readLogicAttribute(instance, 'data-common');
			commonLogic.set(instance, common);
			if (common instanceof Error) console.error(common, instance);
		}

		// Reuse the completed instance list; commonLogic membership also identifies valid WIC inheritance sources.
		for (const instance of instances) {
			const logic = initializeLogic(instance, commonLogic);
			if (logic instanceof Error) console.error(logic, instance);
		}

		// Resolve the nearest selectable element when a click occurs, without registering per-instance listeners.
		document.addEventListener('click', handleSelectionClick);
	});
}

// Wait for designer-authored markup to finish parsing, but do not delay startup when the script loads later.
if (document.readyState === 'loading') {
	document.addEventListener('DOMContentLoaded', start, { once: true });
} else {
	start();
}
