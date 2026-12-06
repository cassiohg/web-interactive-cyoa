import { describe, expect, test } from 'bun:test';
import { createReadiness } from '../src/readiness.ts';
import type { Readiness } from '../src/readiness.ts';

type NavigationHistory = Pick<PerformanceNavigationTiming, 'loadEventStart' | 'loadEventEnd'>;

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

/** Supplies the ready state, event transport, and load history used by the real readiness function. */
function createFixture(readyState: DocumentReadyState = 'loading', history: Partial<NavigationHistory> = {}) {
	const documentEvents = Object.assign(new ControlledEvents(), { readyState });
	const viewEvents = Object.assign(new ControlledEvents(), {
		performance: {
			getEntriesByType: (type: string) => type === 'navigation' ? [{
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
	const resolved = { parsed: false, loaded: false };
	void readiness.parsed.then(() => { resolved.parsed = true; });
	void readiness.loaded.then(() => { resolved.loaded = true; });
	return resolved;
}

describe('createReadiness', () => {
	test('releases the parsing wait at interactive while window load is pending', async () => {
		const fixture = createFixture();
		const resolved = observeReadiness(createReadiness(fixture.document, fixture.view));
		await Promise.resolve();
		expect(resolved).toEqual({ parsed: false, loaded: false });

		fixture.documentEvents.readyState = 'interactive';
		fixture.documentEvents.deliver('readystatechange', true);
		await Promise.resolve();
		expect(resolved).toEqual({ parsed: true, loaded: false });

		fixture.viewEvents.deliver('load', true);
		await Promise.resolve();
		expect(resolved).toEqual({ parsed: true, loaded: true });
	});

	test('ignores synthetic lifecycle events without consuming the future trusted waits', async () => {
		const fixture = createFixture();
		const resolved = observeReadiness(createReadiness(fixture.document, fixture.view));

		// A readiness event during parsing leaves the wait pending even when trusted.
		fixture.documentEvents.deliver('readystatechange', true);
		await Promise.resolve();
		expect(resolved.parsed).toBe(false);

		fixture.documentEvents.readyState = 'interactive';
		fixture.documentEvents.deliver('readystatechange', false);
		fixture.viewEvents.deliver('load', false);
		await Promise.resolve();
		expect(resolved).toEqual({ parsed: false, loaded: false });

		fixture.documentEvents.deliver('readystatechange', true);
		await Promise.resolve();
		expect(resolved).toEqual({ parsed: true, loaded: false });
		fixture.viewEvents.deliver('load', true);
		await Promise.resolve();
		expect(resolved).toEqual({ parsed: true, loaded: true });
	});

	test.each(['interactive', 'complete'] as const)(
		'recognizes an already parsed %s document while load remains pending',
		async readyState => {
			const fixture = createFixture(readyState);
			const resolved = observeReadiness(createReadiness(fixture.document, fixture.view));
			await Promise.resolve();
			expect(resolved).toEqual({ parsed: true, loaded: false });

			fixture.viewEvents.deliver('load', true);
			await Promise.resolve();
			expect(resolved).toEqual({ parsed: true, loaded: true });
		},
	);

	test.each([
		{ phase: 'started', loadEventEnd: 0 },
		{ phase: 'completed', loadEventEnd: 25 },
	])('recovers $phase load from history without another event dispatch', async history => {
		// A positive start already identifies load dispatch, including inside an active load handler.
		const fixture = createFixture('complete', {
			loadEventStart: 20,
			loadEventEnd: history.loadEventEnd,
		});
		const resolved = observeReadiness(createReadiness(fixture.document, fixture.view));
		await Promise.resolve();
		expect(resolved).toEqual({ parsed: true, loaded: true });
	});
});
