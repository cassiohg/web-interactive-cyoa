/** Independent native lifecycle signals shared by one document's runtime. */
export interface Readiness {
	/** Resolves when HTML parsing finishes or the document is already parsed. */
	readonly parsed: Promise<void>;
	/** Resolves when window load starts, after load-blocking resources like stylesheets and eager images finish. */
	readonly loaded: Promise<void>;
}

/** Waits for a trusted lifecycle event that satisfies the readiness condition. */
function waitForEvent(target: EventTarget, eventName: string, ready?: () => boolean): Promise<void> {
	return new Promise(resolve => {
		// Remove the listener once the native event confirms readiness.
		const listener = (event: Event): void => {
			if (!event.isTrusted || (ready && !ready())) return;
			target.removeEventListener(eventName, listener);
			resolve();
		};

		target.addEventListener(eventName, listener);
	});
}

/**
 * Creates independent readiness signals for the parsed document and its load-blocking resources.
 * WIC prepares the game as soon as parsing finishes, while resources can still be loading.
 *
 * @param document Page document whose ready state indicates whether HTML parsing has finished.
 * @param view The document's window, which dispatches the native load event.
 * @returns Independent promises for completed parsing and the start of window load.
 */
export function createReadiness(document: Document, view: Window): Readiness {
	// Navigation timing also recognizes a load event still being dispatched.
	const navigation = view.performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
	const isParsed = () => document.readyState !== 'loading';

	// Check each signal and subscribe synchronously before the browser can dispatch another native event.
	return {
		parsed: isParsed()
			? Promise.resolve()
			: waitForEvent(document, 'readystatechange', isParsed),
		loaded: (navigation?.loadEventStart ?? 0) > 0
			? Promise.resolve()
			: waitForEvent(view, 'load'),
	};
}
