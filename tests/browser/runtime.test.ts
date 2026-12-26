import type { Page, JSHandle } from 'playwright';
import { expect, test } from 'bun:test';
import { browserFixture, compare, monitor } from '../fixtures/browser';
import type { IncomingMessage, ServerResponse } from 'node:http';

const serverRequests = new Set<string>();

// These head scripts embed the same bytes that the server delivers to external scripts.
const suite = browserFixture(serveFixture);
const { bundle } = suite;
const headScripts: Record<string, string> = {
	'inline-head': `<script data-wic-loaded>\n${bundle}\n</script>`,
	'external-head': '<script src="/wic.min.js"></script>',
	'render-blocking-head': '<script async blocking="render" src="/wic.min.js"></script>',
};
declare global {
	interface Window { fixtureInstance: Element; fixtureFirstChild: Node; }
}

const cases = ['parser', 'deferred', ...Object.keys(headScripts), 'during-dcl', 'after-dcl', 'after-load'];
const closingMarkup = '\n\t</body>\n</html>';
const authoredDebug = [
	{ element: 'first', keep: ' t ' },
	{ element: 'later', keep: 'false' },
];
const initializedDebug = [{ element: 'first', keep: 't' }];
const editedDebug = [
	{ element: 'first', keep: 'false' },
	{ element: 'added', keep: 'true' },
];
const indexToken = '👩‍💻';

// Insert the unchanged artifact synchronously inside native DCL without exposing WIC internals.
function installDuringDcl(source: string) {
	document.addEventListener('DOMContentLoaded', () => {
		const script = document.createElement('script');
		script.textContent = source;
		document.head.append(script);
	}, { once: true });
}

function observeHeadStartup() {
	document.addEventListener('load', event => {
		if ((event.target as HTMLElement).getAttribute?.('src') === '/wic.min.js') (event.target as HTMLElement).dataset.wicLoaded = 'true';
	}, true);
	const observer = new MutationObserver(() => {
		if (document.querySelector('#runtime-instance button strong')?.textContent !== 'Authored title'
			|| document.getElementById('runtime-total')?.textContent !== '5:0') return;
		performance.mark('wic-fixture-initialized');
		observer.disconnect();
	});
	observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true });
}

function fixture(name: string) {
	const headScript = headScripts[name];
	const headMarkup = headScript ? `
		<script>(${observeHeadStartup.toString()})();</script>
		${headScript}
		<link rel="stylesheet" href="/style-gate.css?case=${name}" />
		<script defer src="/script-gate.js?case=${name}"></script>` : '';
	let scripts = '';
	if (name === 'parser' || name === 'deferred') {
		const defer = name === 'deferred' ? ' defer' : '';
		const references = defer ? `		<script>
			window.fixtureInstance = document.getElementById('runtime-instance');
			window.fixtureFirstChild = window.fixtureInstance.firstElementChild;
		</script>\n` : '';
		// The load marker belongs to the fixture. The following blocked script keeps native DCL pending.
		scripts = `${references}		<script${defer} src="/wic.min.js" onload="document.body.dataset.wicLoaded='true'"></script>
		<script${defer} src="/script-gate.js?case=${name}"></script>`;
	} else if (name === 'during-dcl') {
		const code = JSON.stringify(bundle.toString()).replace(/</g, '\\u003c');
		scripts = `		<script>(${installDuringDcl.toString()})(${code});</script>`;
	}
	return `<!doctype html>
<html lang="en"${headScript ? ' style="color: black; display: block !important"' : ''}>
	<head>
		<meta charset="utf-8" />
		<link rel="icon" href="data:," />
		<title>WIC initialization: ${name}</title>${headMarkup}
	</head>
	<body>
		<wic-debug data-fixture="first" keep-configurations=" t "></wic-debug>
		<wic-debug data-fixture="later" keep-configurations="false"></wic-debug>
		<wic-settings $="${indexToken}"></wic-settings>
		<wic-settings $="🪙"></wic-settings>
		<template id="runtime-choice" ${indexToken}>
			<button type="button" id="pick${indexToken}" wic-dynamic="id"><placeholder for="title">Pick</placeholder></button>
		</template>
		<div index>
			<runtime-choice id="runtime-instance" selectable contributions="gold += 3; picks += 1">
				<replacement for="title"><strong>Authored title</strong></replacement>
			</runtime-choice>
			<runtime-choice id="runtime-forced" force-select="true" contributions="gold += 5"></runtime-choice>
		</div>
		<wic-show id="runtime-total" expression="gold + ':' + picks"></wic-show>
		<wic-reset><button type="button" id="runtime-reset">Reset</button></wic-reset>
		<wic-roll id="runtime-roll" counter="rolled" min="1" max="6"><button type="button">Roll</button></wic-roll>
		<wic-reroll id="runtime-reroll" for="runtime-roll" contributions="retries += 1">
			<button type="button">Re-roll</button>
		</wic-reroll>
		<wic-show id="runtime-roll-total" expression="rolled + ':' + retries"></wic-show>
${scripts}
		<img src="/image-gate.png?case=${name}" alt="" />${closingMarkup}`;
}

const image = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
	'base64',
);
const gateResources: Record<string, { path: string; type: string; body: string | Buffer }> = {
	script: { path: '/script-gate.js', type: 'application/javascript', body: '/* fixture parser/defer gate */' },
	style: { path: '/style-gate.css', type: 'text/css', body: 'html { background: white; }' },
	image: { path: '/image-gate.png', type: 'image/png', body: image },
};
interface Gate { open: boolean; responses: ServerResponse[] }
const gates = new Map<string, Record<string, Gate>>();
const sendGate = (response: ServerResponse, kind: string) => {
	if (kind === 'html') {
		response.end(closingMarkup);
		return;
	}
	const { type, body } = gateResources[kind]!;
	response.writeHead(200, {
		'Content-Type': type,
		'Cache-Control': 'no-store',
	});
	response.end(body);
};
const release = (name: string, kind: string) => {
	const gate = gates.get(name)![kind]!;
	gate.open = true;
	for (const response of gate.responses) if (!response.destroyed) sendGate(response, kind);
	gate.responses.length = 0;
};

// Fixture gates control native event ordering while the harness observes document state.
function serveFixture(request: IncomingMessage, response: ServerResponse) {
	const url = new URL(request.url!, 'http://fixture');

	serverRequests.add(url.pathname + url.search);
	const kind = Object.keys(gateResources).find(kind => gateResources[kind]!.path === url.pathname);
	if (kind) {
		const gate = gates.get(url.searchParams.get('case')!)?.[kind];
		if (gate?.open) sendGate(response, kind);
		else if (gate) gate.responses.push(response);
		else { response.writeHead(404); response.end(); }
		return;
	}
	const name = cases.find(name => url.pathname === `/${name}.html`);
	const body = name ? fixture(name) : url.pathname === '/wic.min.js' ? bundle : null;
	response.writeHead(body === null ? 404 : 200, {
		'Content-Type': name ? 'text/html; charset=utf-8' : 'application/javascript; charset=utf-8',
		'Cache-Control': 'no-store',
	});
	if (headScripts[name!]) {
		// Leave the response open after streaming the authored body so visibility can be checked before parsing finishes.
		response.write(body!.slice(0, -closingMarkup.length));
		gates.get(name!)!.html!.responses.push(response);
	} else {
		response.end(body ?? 'Not found');
	}
}

async function snapshot(page: Page, references: JSHandle | null = null) {
	return page.evaluate(references => {
		const instance = document.getElementById('runtime-instance');
		const child = instance!.firstElementChild;
		const later = document.getElementById('later-choice');
		return {
			debug: [...document.querySelectorAll('wic-debug')].map(element => ({
				element: element.getAttribute('data-fixture'),
				keep: element.getAttribute('keep-configurations'),
			})),
			settings: [...document.querySelectorAll('wic-settings')].map(element => element.getAttribute('$')),
			template: {
				tag: child!.localName, id: child!.getAttribute('id'), title: child!.textContent.trim(),
				sameInstance: references ? instance === references.instance : null,
				sameFirstChild: references ? child === references.firstChild : null,
			},
			forcedButtonId: document.querySelector('#runtime-forced button')?.id ?? null,
			later: later ? { tag: later.firstElementChild!.localName, title: later.textContent.trim() } : null,
		};
	}, references);
}

async function snapshotStartup(page: Page) {
	return page.evaluate(() => {
		const root = document.documentElement;
		const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
		const stylesheet = document.querySelector('link[rel="stylesheet"]');
		return {
			readyState: document.readyState,
			nativeDclStarted: navigation!.domContentLoadedEventStart > 0,
			nativeLoadStarted: navigation!.loadEventStart > 0,
			hidden: root.hasAttribute('hidden'),
			display: root.style.getPropertyValue('display'),
			displayPriority: root.style.getPropertyPriority('display'),
			color: root.style.color,
			computedDisplay: getComputedStyle(root).display,
			stylesheetPending: stylesheet !== null && (stylesheet as HTMLLinkElement).sheet === null,
			total: document.getElementById('runtime-total')!.textContent,
			firstContentfulPaint: performance.getEntriesByName('first-contentful-paint', 'paint')[0]?.startTime ?? null,
		};
	});
}

async function snapshotSelection(page: Page) {
	return page.evaluate(() => ({
		total: document.getElementById('runtime-total')!.textContent,
		selected: document.getElementById('runtime-instance')!.classList.contains('selected'),
	}));
}

async function observePublications(page: Page) {
	return page.evaluateHandle(() => {
		const values: (string | null)[] = [];
		const observer = new MutationObserver(records => {
			// Record every published text node, including writes delivered together in one callback.
			for (const record of records) {
				for (const node of record.addedNodes) values.push(node.textContent);
			}
		});
		observer.observe(document.getElementById('runtime-total')!, { childList: true });
		return { observer, values };
	});
}

for (const name of cases) {
	test(name, async () => {
		const page = await suite.browser.newPage({ serviceWorkers: 'block' });
		// Each loading mode has a different set of observation points before initialization.
		const result: {
			beforeParseCompletion?: Awaited<ReturnType<typeof snapshot>>;
			afterSyntheticEvents?: Awaited<ReturnType<typeof snapshot>>;
			beforeLateEntry?: Awaited<ReturnType<typeof snapshot>>;
			whileParsing?: Awaited<ReturnType<typeof snapshotStartup>>;
			stylesheetRequestHeld?: boolean;
			totalsBeforeDcl?: (string | null)[];
			paint?: { initialized: number | null; firstContentful: number };
			nativeRoll?: string | null;
			nativeReroll?: string | null;
			rollAfterReset?: string | null;
		} = {};
		const { origin } = suite;
		const errors = await monitor(page, origin, true);
		gates.set(name, {
			html: { open: false, responses: [] },
			script: { open: false, responses: [] },
			style: { open: false, responses: [] },
			image: { open: name === 'after-load', responses: [] },
		});
		try {
			const parser = name === 'parser';
			const deferred = name === 'deferred';
			const renderBlocking = Boolean(headScripts[name]);
			const stillParsing = parser || renderBlocking;
			const beforeNativeDcl = deferred || renderBlocking;
			const afterLoad = name === 'after-load';
			let authoredReferences;
			await page.goto(`${origin}/${name}.html`, {
				waitUntil: parser || beforeNativeDcl ? 'commit' : afterLoad ? 'load' : 'domcontentloaded',
			});
			if (stillParsing) {
				// WIC has executed while the next parser script or the end of the HTML is held.
				await page.waitForFunction(renderBlocking => renderBlocking
					? document.querySelector('script[data-wic-loaded]') && document.getElementById('runtime-total')
					: document.body?.dataset.wicLoaded === 'true', renderBlocking);
				authoredReferences = await page.evaluateHandle(() => {
					const instance = document.getElementById('runtime-instance');
					return { instance, firstChild: instance!.firstElementChild };
				});
				result.beforeParseCompletion = await snapshot(page, authoredReferences!);
				result.whileParsing = await snapshotStartup(page);
				await page.evaluate(async () => {
					document.dispatchEvent(new Event('readystatechange'));
					document.dispatchEvent(new Event('DOMContentLoaded', { bubbles: true }));
					window.dispatchEvent(new Event('load'));
					await Promise.resolve();
				});
				result.afterSyntheticEvents = await snapshot(page, authoredReferences!);
				release(name, renderBlocking ? 'html' : 'script');
				if (parser) await page.waitForLoadState('domcontentloaded');
			} else if (deferred) {
				await page.waitForFunction(() => document.body?.dataset.wicLoaded === 'true');
				authoredReferences = await page.evaluateHandle(() => ({
					instance: window.fixtureInstance, firstChild: window.fixtureFirstChild,
				}));
			} else if (name !== 'during-dcl') {
				// This document's real DCL has already happened; adding WIC must not wait for it again.
				authoredReferences = await page.evaluateHandle(() => {
					const instance = document.getElementById('runtime-instance');
					return { instance, firstChild: instance!.firstElementChild };
				});
				result.beforeLateEntry = await snapshot(page, authoredReferences!);
				await page.addScriptTag({ url: `${origin}/wic.min.js` });
			}

			// Wait for the prepared template and initial reactive display while the image keeps native load pending.
			await page.waitForFunction(() => {
				return document.querySelector('#runtime-instance button strong')?.textContent === 'Authored title'
					&& document.getElementById('runtime-total')!.textContent === '5:0';
			});
			const initialized = await snapshot(page, authoredReferences!);
			const startup = await snapshotStartup(page);
			const processedWithLoadHeld = !afterLoad && !gates.get(name!)!.image!.open && !startup.nativeLoadStarted;
			const choice = page.locator('#runtime-instance button');
			const total = page.locator('#runtime-total');
			if (renderBlocking) {
				result.stylesheetRequestHeld = serverRequests.has(`${gateResources.style!.path}?case=${name}`)
					&& !gates.get(name!)!.style!.open;
				// Dispatch clicks before native DCL while the stylesheet and deferred script are still held.
				result.totalsBeforeDcl = [await total.textContent()];
				for (const expected of ['8:1', '5:0']) {
					await choice.evaluate(button => (button as HTMLElement).click());
					await page.waitForFunction(value => document.getElementById('runtime-total')!.textContent === value,
						expected, { polling: 20 });
					result.totalsBeforeDcl.push(await total.textContent());
				}
				release(name, 'style');
				await page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint', 'paint').length > 0);
				result.paint = await page.evaluate(() => ({
					initialized: performance.getEntriesByName('wic-fixture-initialized', 'mark')[0]?.startTime ?? null,
					firstContentful: performance.getEntriesByName('first-contentful-paint', 'paint')[0]!.startTime,
				}));
			}
			const preparedReferences = await page.evaluateHandle(() => {
				const instance = document.getElementById('runtime-instance');
				return { instance, firstChild: instance!.firstElementChild };
			});

			// Later authored changes must survive the pending native events and a subsequent task checkpoint.
			await page.evaluate(() => {
				document.querySelector('wic-debug')!.setAttribute('keep-configurations', 'false');
				const added = document.createElement('wic-debug');
				added.setAttribute('data-fixture', 'added');
				added.setAttribute('keep-configurations', 'true');
				document.body.append(added);
				// The title edit exposes re-expansion; the ordinary insertion must remain authored.
				document.querySelector('#runtime-instance button')!.textContent = 'Edited title';
				const later = document.createElement('runtime-choice');
				later.id = 'later-choice';
				later.innerHTML = '<replacement for="title"><strong>Later authored title</strong></replacement>';
				document.body.append(later);
			});
			if (beforeNativeDcl) release(name, 'script');
			release(name, 'image');
			await page.waitForLoadState('load');
			await page.evaluate(() => new Promise<void>(resolve => {
				const channel = new MessageChannel();
				channel.port1.onmessage = () => {
					channel.port1.close();
					channel.port2.close();
					resolve();
				};
				channel.port2.postMessage(null);
			}));
			const afterEditsAndLoad = await snapshot(page, preparedReferences!);

			// A trusted pointer click exercises the delegated handler and Chrome's native DOM publication.
			const publicationHandle = await observePublications(page);
			await choice.click();
			await page.waitForFunction(() => document.getElementById('runtime-total')!.textContent === '8:1');
			const afterClick = await snapshotSelection(page);
			const publications = await publicationHandle.evaluate(({ observer, values }) => {
				observer.disconnect();
				return values;
			});
			await publicationHandle.dispose();

			// One loading mode also exercises the real browser crypto API through a wic-roll and its paired wic-reroll.
			if (parser) {
				await page.locator('#runtime-roll button').click();
				await page.waitForFunction(() => /^[1-6]:0$/.test(document.getElementById('runtime-roll-total')!.textContent));
				result.nativeRoll = await page.locator('#runtime-roll-total').textContent();
				await page.locator('#runtime-reroll button').click();
				await page.waitForFunction(() => /^[1-6]:1$/.test(document.getElementById('runtime-roll-total')!.textContent));
				result.nativeReroll = await page.locator('#runtime-roll-total').textContent();
			}

			await page.locator('#runtime-reset').click();
			await page.waitForFunction(() => document.getElementById('runtime-total')!.textContent === '5:0');
			const afterReset = await snapshotSelection(page);
			if (parser) result.rollAfterReset = await page.locator('#runtime-roll-total').textContent();
			await choice.click();
			await page.waitForFunction(() => document.getElementById('runtime-total')!.textContent === '8:1');
			const afterResetAndClick = await snapshotSelection(page);

			// The same small fixture exposes early, completed and repeated initialization in every loading mode.
			const verifyAuthored = (value: Awaited<ReturnType<typeof snapshot>>, label: string) => {
				compare(label + '.debug', value.debug, authoredDebug);
				compare(label + '.settings', value.settings, [indexToken, '🪙']);
				compare(label + '.template', value.template, {
					tag: 'replacement', id: null, title: 'Authored title', sameInstance: true, sameFirstChild: true,
				});
				expect(value.forcedButtonId, label).toBeNull();
				expect(value.later, label).toBeNull();
			};
			const selected = { total: '8:1', selected: true };
			if (stillParsing) {
				compare('whileParsing.readyState', result.whileParsing!.readyState, 'loading');
				verifyAuthored(result.beforeParseCompletion!, "unchangedWhileParsing");
				verifyAuthored(result.afterSyntheticEvents!, "syntheticEventsDoNotInitialize");
			}
			if (beforeNativeDcl) {
				compare('startup.readyState', startup.readyState, 'interactive');
				expect(startup.nativeDclStarted, 'initializedBeforeNativeDcl').toBeFalsy();
				compare('startup.total', startup.total, '5:0');
			}
			if (parser) {
				expect(result.whileParsing!.hidden, 'ordinaryStartupLeavesPageVisible').toBeFalsy();
				expect(result.whileParsing!.computedDisplay, 'ordinaryStartupLeavesPageVisible').not.toBe('none');
			}
			if (deferred) {
				expect(startup.hidden, 'ordinaryStartupLeavesPageVisible').toBeFalsy();
				expect(startup.computedDisplay, 'ordinaryStartupLeavesPageVisible').not.toBe('none');
			}
			if (renderBlocking) {
				expect(result.whileParsing!.hidden, 'renderBlockingHeadHidesWhileParsing').toBeTruthy();
				compare('whileParsing.display', result.whileParsing!.display, 'none');
				compare('whileParsing.displayPriority', result.whileParsing!.displayPriority, 'important');
				compare('whileParsing.computedDisplay', result.whileParsing!.computedDisplay, 'none');
				compare('whileParsing.firstContentfulPaint', result.whileParsing!.firstContentfulPaint, null);
				expect(startup.hidden, 'renderBlockingHeadRestoresAuthoredRoot').toBeFalsy();
				compare('startup.display', startup.display, 'block');
				compare('startup.displayPriority', startup.displayPriority, 'important');
				compare('startup.computedDisplay', startup.computedDisplay, 'block');
				compare('startup.color', startup.color, 'black');
			}
			if (renderBlocking) {
				expect(result.stylesheetRequestHeld, 'initializesAndWiresClicksWithStylesheetPending').toBeTruthy();
				expect(startup.stylesheetPending, 'initializesAndWiresClicksWithStylesheetPending').toBeTruthy();
				compare('initializesAndWiresClicksWithStylesheetPending', result.totalsBeforeDcl, ['5:0', '8:1', '5:0']);
				expect(result.paint!.initialized, 'firstContentfulPaintFollowsInitialization').not.toBe(null);
				expect(result.paint!.firstContentful, 'firstContentfulPaintFollowsInitialization').toBeGreaterThanOrEqual(result.paint!.initialized!);
			}
			if (result.beforeLateEntry) {
				verifyAuthored(result.beforeLateEntry, "lateFixtureStillAuthored");
			}
			compare('initialDebugProcessed', initialized.debug, initializedDebug);
			compare('substitutionSettingsReadBeforeExpansion', initialized.settings, [indexToken]);
			compare('initialized.forcedButtonId', initialized.forcedButtonId, 'pick1');
			compare('initialTemplateExpanded', initialized.template, {
				tag: 'button', id: 'pick0', title: 'Authored title',
				sameInstance: authoredReferences ? true : null, sameFirstChild: authoredReferences ? false : null,
			});
			compare('startup.total', startup.total, '5:0');
			expect(afterLoad || processedWithLoadHeld, 'doesNotWaitForWindowLoad').toBeTruthy();
			compare('noSecondPassAfterEditsAndLoad', afterEditsAndLoad.debug, editedDebug);
			compare('noSecondPassAfterEditsAndLoad', afterEditsAndLoad.settings, [indexToken]);
			compare('noSecondTemplatePassAfterEditsAndLoad', afterEditsAndLoad.template, {
				tag: 'button', id: 'pick0', title: 'Edited title', sameInstance: true, sameFirstChild: true,
			});
			compare('noSecondTemplatePassAfterEditsAndLoad', afterEditsAndLoad.later, {
				tag: 'replacement', title: 'Later authored title',
			});
			compare('nativeClickPublishesDisplay', afterClick, selected);
			expect(publications.length, 'nativeClickPublishesDisplay').toBeGreaterThan(0);
			for (const value of publications) expect(value, "nativeClickPublishesDisplay").toBe(selected.total);
			if (parser) {
				expect(result.nativeRoll ?? '', 'nativeBrowserRollIsInRange').toMatch(/^[1-6]:0$/);
				expect(result.nativeReroll ?? '', 'nativeBrowserRerollIsInRange').toMatch(/^[1-6]:1$/);
			}
			compare('resetRestoresInitialState', afterReset, { total: '5:0', selected: false });
			if (parser) {
				compare('rollAfterReset', result.rollAfterReset, '0:0');
			}
			compare('clicksResumeAfterReset', afterResetAndClick, selected);
			expect(errors[0]).toBeUndefined();
		} finally {
			for (const kind of Object.keys(gates.get(name)!)) release(name, kind);
			await page.close();
			gates.delete(name);
		}

	}, 60000);
}
