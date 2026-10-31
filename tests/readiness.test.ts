import { describe, expect, test } from 'bun:test';
import { createReadiness } from '../src/readiness.ts';
import type { Readiness } from '../src/readiness.ts';

type NavigationHistory = Pick<PerformanceNavigationTiming,
	'domContentLoadedEventStart' | 'domContentLoadedEventEnd' | 'loadEventStart' | 'loadEventEnd'>;

/** Owns lifecycle callbacks independently of the host's document and window. */
class ControlledEvents {
	private readonly listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();

	addEventListener(type: string, listener: EventListenerOrEventListenerObject | null): void {
		if (!listener) return;
		const listeners = this.listeners.get(type) ?? new Set<EventListenerOrEventListenerObject>();
		listeners.add(listener);
		this.listeners.set(type, listeners);
	}

	removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null): void {
		if (listener) this.listeners.get(type)?.delete(listener);
	}

	deliver(type: string, isTrusted: boolean): void {
		// These callback inputs are a unit transport double, not native browser verification.
		// Real browser events cannot acquire trust through dispatchEvent; no native event is forged here.
		const event = { type, isTrusted } as Event;
		for (const listener of [...(this.listeners.get(type) ?? [])]) {
			if (typeof listener === 'function') listener(event);
			else listener.handleEvent(event);
		}
	}
}

/** Supplies only the event transport and navigation history used by the real readiness function. */
function createFixture(history: Partial<NavigationHistory> = {}) {
	// Each fixture owns independent targets and a fixed navigation-history snapshot.
	const documentEvents = new ControlledEvents();
	const viewEvents = Object.assign(new ControlledEvents(), {
		performance: {
			getEntriesByType: (type: string) => type === 'navigation' ? [{
				domContentLoadedEventStart: 0,
				domContentLoadedEventEnd: 0,
				loadEventStart: 0,
				loadEventEnd: 0,
				...history,
			}] : [],
		},
	});

	// Bridge incomplete DOM doubles only at the fixture boundary.
	const document = documentEvents as unknown as Document;
	const view = viewEvents as unknown as Window;
	return { document, view, documentEvents, viewEvents };
}

/** Records fulfillment so pending promises can be checked after a microtask checkpoint. */
function observeReadiness(readiness: Readiness) {
	const resolved = { domContentLoaded: false, loaded: false };
	void readiness.domContentLoaded.then(() => { resolved.domContentLoaded = true; });
	void readiness.loaded.then(() => { resolved.loaded = true; });
	return resolved;
}

describe('createReadiness', () => {
	test('starts with both waits pending and resolves DOM readiness before a later load', async () => {
		// Navigation history records neither lifecycle event as started.
		const fixture = createFixture();
		const resolved = observeReadiness(createReadiness(fixture.document, fixture.view));
		await Promise.resolve();
		expect(resolved).toEqual({ domContentLoaded: false, loaded: false });

		// DOMContentLoaded releases initial setup without waiting for the window load event.
		fixture.documentEvents.deliver('DOMContentLoaded', true);
		await Promise.resolve();
		expect(resolved).toEqual({ domContentLoaded: true, loaded: false });

		// A later trusted load independently releases its wait.
		fixture.viewEvents.deliver('load', true);
		await Promise.resolve();
		expect(resolved).toEqual({ domContentLoaded: true, loaded: true });
	});

	test('ignores synthetic lifecycle events without consuming the future trusted waits', async () => {
		const fixture = createFixture();
		const resolved = observeReadiness(createReadiness(fixture.document, fixture.view));

		// Neither synthetic event supplies native readiness or removes the future wait.
		fixture.documentEvents.deliver('DOMContentLoaded', false);
		fixture.viewEvents.deliver('load', false);
		await Promise.resolve();
		expect(resolved).toEqual({ domContentLoaded: false, loaded: false });

		// Both waits must still accept their corresponding later trusted event, in native order.
		fixture.documentEvents.deliver('DOMContentLoaded', true);
		await Promise.resolve();
		expect(resolved).toEqual({ domContentLoaded: true, loaded: false });
		fixture.viewEvents.deliver('load', true);
		await Promise.resolve();
		expect(resolved).toEqual({ domContentLoaded: true, loaded: true });
	});

	test.each([
		{ phase: 'started', domContentLoadedEventEnd: 0 },
		{ phase: 'completed', domContentLoadedEventEnd: 15 },
	])('recovers $phase DOMContentLoaded from history while load remains pending', async history => {
		// The DOM event has started, but window load has not started.
		const fixture = createFixture({
			domContentLoadedEventStart: 10,
			domContentLoadedEventEnd: history.domContentLoadedEventEnd,
		});
		const resolved = observeReadiness(createReadiness(fixture.document, fixture.view));
		await Promise.resolve();
		expect(resolved).toEqual({ domContentLoaded: true, loaded: false });

		// A future load can still fulfill the independent remaining wait.
		fixture.viewEvents.deliver('load', true);
		await Promise.resolve();
		expect(resolved).toEqual({ domContentLoaded: true, loaded: true });
	});

	test.each([
		{ phase: 'started', loadEventEnd: 0 },
		{ phase: 'completed', loadEventEnd: 25 },
	])('recovers $phase load from history without another event dispatch', async history => {
		// A positive start already identifies load dispatch, including inside an active load handler.
		const fixture = createFixture({
			domContentLoadedEventStart: 10,
			domContentLoadedEventEnd: 15,
			loadEventStart: 20,
			loadEventEnd: history.loadEventEnd,
		});
		const resolved = observeReadiness(createReadiness(fixture.document, fixture.view));
		await Promise.resolve();
		expect(resolved).toEqual({ domContentLoaded: true, loaded: true });
	});
});
