/** Independent native lifecycle signals shared by one document's runtime. */
export interface Readiness {
	/** Resolves once the document's DOMContentLoaded dispatch has started. */
	readonly domContentLoaded: Promise<void>;
	/** Resolves once the window's load dispatch has started. */
	readonly loaded: Promise<void>;
}

/** Waits for a future trusted lifecycle event and removes its listener on completion. */
function waitForEvent(target: EventTarget, eventName: string): Promise<void> {
	return new Promise(resolve => {
		// Ignore synthetic dispatches and remove the listener when the native event arrives.
		const listener = (event: Event): void => {
			if (!event.isTrusted) return;
			target.removeEventListener(eventName, listener);
			resolve();
		};

		// Listen until the required native lifecycle event arrives.
		target.addEventListener(eventName, listener);
	});
}

/**
 * Creates separate readiness signals without making DOM readiness wait for window load.
 * Create when the bundle executes and retain the result for the document's runtime.
 *
 * @param document Page document whose DOMContentLoaded event gates initial setup.
 * @param view The document's window, whose load event gates later summary initialization.
 * @returns Independent promises that also resolve when their native event has already started.
 */
export function createReadiness(document: Document, view: Window): Readiness {
	// Navigation event starts identify dispatch even inside an existing handler, before its end is recorded.
	const navigation = view.performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;

	// Keep signals independent; native events cannot interrupt each history check and synchronous subscription.
	return {
		domContentLoaded: (navigation?.domContentLoadedEventStart ?? 0) > 0
			? Promise.resolve()
			: waitForEvent(document, 'DOMContentLoaded'),
		loaded: (navigation?.loadEventStart ?? 0) > 0
			? Promise.resolve()
			: waitForEvent(view, 'load'),
	};
}
