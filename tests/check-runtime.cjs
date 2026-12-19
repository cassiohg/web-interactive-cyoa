const { chromium } = require('playwright');
const { CHROME_VERSION, ensureChrome } = require('./setup-chrome.cjs');
const { createServer } = require('node:http');
const { mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');

// Check the distributed script itself; keep generated fixtures and reports outside the checkout.
const repo = resolve(__dirname, '..');
const root = mkdtempSync(join(tmpdir(), 'wic-check-runtime-'));
const bundlePath = join(repo, 'dist/wic.min.js');
const bundle = readFileSync(bundlePath);
const hash = value => createHash('sha256').update(value).digest('hex');
const expectedHash = hash(bundle);
const headScripts = {
	'inline-head': `<script data-wic-loaded>\n${bundle}\n</script>`,
	'external-head': '<script src="/wic.min.js"></script>',
	'render-blocking-head': '<script async blocking="render" src="/wic.min.js"></script>',
};
const cases = ['parser', 'deferred', ...Object.keys(headScripts), 'during-dcl', 'after-dcl', 'after-load'];
const closingMarkup = '\n\t</body>\n</html>';
const authored = [
	{ element: 'first', keep: ' t ', state: ' 1 ' },
	{ element: 'later', keep: 'false', state: 'false' },
];
const initialized = [{ element: 'first', keep: 't', state: '1' }];
const edited = [
	{ element: 'first', keep: 'false', state: 'false' },
	{ element: 'added', keep: null, state: 'true' },
];
const authoredContent = [
	{ tag: 'replacement', attributes: { for: 'title' }, children: [
		{ tag: 'strong', attributes: {}, children: ['Authored title'] },
	] },
	{ tag: 'b', attributes: { 'data-fixture': 'authored-only' }, children: ['Authored only'] },
];
const expandedContent = [
	{ tag: 'h2', attributes: {}, children: [{ tag: 'strong', attributes: {}, children: ['Authored title'] }] },
	{ tag: 'p', attributes: {}, children: ['Default detail'] },
	{ tag: 'span', attributes: { id: '_runtime_instance_label', 'wic-dynamic': 'id' }, children: ['Scoped label'] },
];
const editedContent = [
	{ tag: 'h2', attributes: {}, children: ['Edited title'] },
	...expandedContent.slice(1),
];
const indexToken = '👩‍💻';
const indexedMarkup = `
		<template id="indexed-choice" ${indexToken}="template-marker" hide="10${indexToken} < 1">
			<span id="label${indexToken}" index="${indexToken}" wic-dynamic="id; index">
				<span id="nested${indexToken}" wic-dynamic="id"></span>
			</span>
		</template>
		<div index=" 009 " id="numbered">
			<indexed-choice id="choice${indexToken}"></indexed-choice>
			<indexed-choice id="choice${indexToken}" ${indexToken}="old-marker"></indexed-choice>
		</div>`;

// Insert the unchanged artifact synchronously inside native DCL without exposing WIC internals.
function installDuringDcl(source) {
	document.addEventListener('DOMContentLoaded', () => {
		const script = document.createElement('script');
		script.textContent = source;
		document.head.append(script);
	}, { once: true });
}

function observeHeadStartup() {
	document.addEventListener('load', event => {
		if (event.target.getAttribute?.('src') === '/wic.min.js') event.target.dataset.wicLoaded = 'true';
	}, true);
	const observer = new MutationObserver(() => {
		if (document.querySelector('#runtime-instance h2 strong')?.textContent !== 'Authored title'
			|| document.getElementById('reset-total')?.textContent !== '5') return;
		performance.mark('wic-fixture-initialized');
		observer.disconnect();
	});
	observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true });
}

function fixture(name) {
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
			const fixtureInstance = document.getElementById('runtime-instance');
			const fixtureFirstChild = fixtureInstance.firstElementChild;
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
		<wic-debug data-fixture="first" keep-configurations=" t " state-change=" 1 "></wic-debug>
		<wic-debug data-fixture="later" keep-configurations="false" state-change="false"></wic-debug>
		<wic-settings @="§" $="${indexToken}"></wic-settings>
		<wic-settings @="¤" $="🪙"></wic-settings>
		<template id="runtime-choice" data-default="template" data-own="template">
			<h2><placeholder for="title">Default title</placeholder></h2>
			<p><placeholder for="detail">Default detail</placeholder></p>
			<span id="§label" wic-dynamic="id">Scoped label</span>
		</template>
		<runtime-choice id="runtime-instance" scope data-own="instance">
			<replacement for="title"><strong>Authored title</strong></replacement>
			<b data-fixture="authored-only">Authored only</b>
		</runtime-choice>
${indexedMarkup}
		<template id="reset-choice"><span class="reset-pick">Pick</span><placeholder for="body"></placeholder></template>
		<reset-choice id="reset-forced" force-select="true" contributions="gold += 5" freeze="true"
			colors="warm: gold >= 5"></reset-choice>
		<reset-choice id="reset-player" selectable contributions="gold += 3" exclusive="equipment">
			<replacement for="body"><wic-reset><span id="reset-target">Reset</span></wic-reset></replacement>
		</reset-choice>
		<reset-choice id="reset-alternate" selectable contributions="gold += 7" exclusive="equipment"></reset-choice>
		<wic-show id="reset-total" expression="gold" colors="rich: gold > 5"></wic-show>
		<wic-decrement id="runtime-decrement" for="runtime-increment"><button type="button">Remove</button></wic-decrement>
		<wic-increment id="runtime-increment" max="2" contributions="quantity += 1">
			<button type="button">Add</button>
		</wic-increment>
		<wic-show id="runtime-quantity" expression="quantity"></wic-show>
		<wic-roll id="runtime-roll" counter="rolled" min="1" max="6" limit="{runtime-increment:max} + 1 + extraRolls"
			reroll-limit="1 + extraRerolls">
			<button type="button">Roll</button>
		</wic-roll>
		<wic-reroll id="runtime-reroll" for="runtime-roll" result="rolled"><button type="button">Reroll</button></wic-reroll>
		<reset-choice id="lower-roll-cap" selectable contributions="extraRolls += -1"></reset-choice>
		<reset-choice id="raise-roll-cap" selectable contributions="extraRolls += 3"></reset-choice>
		<reset-choice id="lower-reroll-cap" selectable contributions="extraRerolls += -1"></reset-choice>
		<wic-show id="runtime-roll-total" expression="rolled + ':' + locked('runtime-roll')"></wic-show>
		<wic-show id="runtime-reroll-state" expression="locked('runtime-reroll')"></wic-show>
${scripts}
		<img src="/image-gate.png?case=${name}" alt="" />${closingMarkup}`;
}

const image = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
	'base64',
);
const gateResources = {
	script: { path: '/script-gate.js', type: 'application/javascript', body: '/* fixture parser/defer gate */' },
	style: { path: '/style-gate.css', type: 'text/css', body: 'html { background: white; }' },
	image: { path: '/image-gate.png', type: 'image/png', body: image },
};
const gates = new Map();
const sendGate = (response, kind) => {
	if (kind === 'html') {
		response.end(closingMarkup);
		return;
	}
	const { type, body } = gateResources[kind];
	response.writeHead(200, {
		'Content-Type': type,
		'Cache-Control': 'no-store',
	});
	response.end(body);
};
const release = (name, kind) => {
	const gate = gates.get(name)[kind];
	gate.open = true;
	for (const response of gate.responses) if (!response.destroyed) sendGate(response, kind);
	gate.responses.length = 0;
};

// Only fixture gates control event ordering; the assertions inspect debug settings and actual template expansion.
const serverRequests = [];
const server = createServer((request, response) => {
	const url = new URL(request.url, 'http://fixture');
	serverRequests.push(url.pathname + url.search);
	const kind = Object.keys(gateResources).find(kind => gateResources[kind].path === url.pathname);
	if (kind) {
		const gate = gates.get(url.searchParams.get('case'))?.[kind];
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
	if (headScripts[name]) {
		// Leave the response open after streaming the authored body so visibility can be checked before parsing finishes.
		response.write(body.slice(0, -closingMarkup.length));
		gates.get(name).html.responses.push(response);
	} else {
		response.end(body ?? 'Not found');
	}
});

const launchArgs = [
	'--headless=new', '--remote-debugging-pipe', '--no-startup-window',
	`--user-data-dir=${join(root, 'profile')}`,
	'--enable-automation', '--no-first-run', '--no-default-browser-check',
	'--disable-background-networking', '--disable-component-update', '--disable-default-apps',
	'--disable-extensions', '--disable-sync', '--disable-dev-shm-usage',
];
const report = {
	outputDirectory: root, bundlePath, bundleBytes: bundle.length, bundleHash: expectedHash,
	launchArgs, cases: [], cleanupErrors: [],
	playwright: require('playwright/package.json').version,
};
let browser;

async function snapshot(page, references = null) {
	return page.evaluate(references => {
		// The snapshot records authored DOM structure without formatting-only text nodes.
		const content = parent => [...parent.childNodes].flatMap(node => {
			if (node.nodeType === Node.TEXT_NODE) return node.textContent.trim() ? [node.textContent.trim()] : [];
			return [{
				tag: node.localName,
				attributes: Object.fromEntries([...node.attributes].map(attribute => [attribute.name, attribute.value])),
				children: content(node),
			}];
		});
		const instance = document.getElementById('runtime-instance');
		const later = document.getElementById('later-choice');
		return {
			debug: [...document.querySelectorAll('wic-debug')].map(element => ({
				element: element.getAttribute('data-fixture'),
				keep: element.getAttribute('keep-configurations'),
				state: element.getAttribute('state-change'),
			})),
			settings: [...document.querySelectorAll('wic-settings')]
				.map(element => [element.getAttribute('@'), element.getAttribute('$')]),
			instanceAttributes: Object.fromEntries([...instance.attributes].map(attribute => [attribute.name, attribute.value])),
			template: {
				id: instance.id, scope: instance.getAttribute('scope'),
				default: instance.getAttribute('data-default'), own: instance.getAttribute('data-own'),
				content: content(instance),
				sameInstance: references ? instance === references.instance : null,
				sameFirstChild: references ? instance.firstElementChild === references.firstChild : null,
			},
			later: later ? { default: later.getAttribute('data-default'), content: content(later) } : null,
		};
	}, references);
}

function snapshotNumbered(token) {
	const scope = document.getElementById('numbered');
	return {
		index: scope.getAttribute('index'),
		templateMarker: document.getElementById('indexed-choice')?.getAttribute(token) ?? null,
		groups: [...scope.children].map(element => {
			const child = element.firstElementChild;
			return {
				id: element.id, childId: child?.id, childIndex: child?.getAttribute('index'),
				nestedId: child?.firstElementChild?.id, marker: element.getAttribute(token), hide: element.getAttribute('hide'),
			};
		}),
	};
}

async function checkStrippedIndexMarkers(context) {
	const page = await context.newPage();
	try {
		await page.setContent(`<!doctype html><wic-settings $="${indexToken}"></wic-settings>${indexedMarkup}`);
		await page.addScriptTag({ content: bundle.toString() });
		await page.waitForFunction(() => document.getElementById('nested10') !== null);
		report.strippedIndexMarkers = await page.evaluate(snapshotNumbered, indexToken);
	} finally {
		await page.close();
	}
}

async function snapshotReset(page, references) {
	return page.evaluate(references => {
		const player = document.getElementById('reset-player');
		const alternate = document.getElementById('reset-alternate');
		const forced = document.getElementById('reset-forced');
		const total = document.getElementById('reset-total');
		return {
			total: total.textContent, playerSelected: player.classList.contains('selected'),
			alternateSelected: alternate.classList.contains('selected'),
			forcedSelected: forced.classList.contains('selected'), forcedFrozen: forced.classList.contains('frozen'),
			forcedWarm: forced.classList.contains('warm'), counterRich: total.classList.contains('rich'),
			quantity: document.getElementById('runtime-quantity').textContent,
			decrementLocked: document.getElementById('runtime-decrement').classList.contains('locked'),
			sameContent: player === references.player && player.firstElementChild === references.firstChild,
		};
	}, references);
}

async function snapshotStartup(page) {
	return page.evaluate(() => {
		const root = document.documentElement;
		const stylesheet = document.querySelector('link[rel="stylesheet"]');
		return {
			readyState: document.readyState,
			nativeDclStarted: performance.getEntriesByType('navigation')[0].domContentLoadedEventStart > 0,
			hidden: root.hasAttribute('hidden'),
			display: root.style.getPropertyValue('display'),
			displayPriority: root.style.getPropertyPriority('display'),
			color: root.style.color,
			computedDisplay: getComputedStyle(root).display,
			stylesheetPending: stylesheet !== null && stylesheet.sheet === null,
			total: document.getElementById('reset-total').textContent,
			firstContentfulPaint: performance.getEntriesByName('first-contentful-paint', 'paint')[0]?.startTime ?? null,
		};
	});
}

async function checkRoll(page) {
	return page.evaluate(async () => {
		const candidates = [2 ** 53 - 1, 2 ** 53 - 2, 1, 4, 3, 0, 5, 2];
		const original = crypto.getRandomValues;
		let draws = 0;
		crypto.getRandomValues = words => {
			const candidate = candidates[draws++];
			if (candidate === undefined) throw new Error('Unexpected roll draw.');
			words[0] = Math.floor(candidate / 2 ** 32);
			words[1] = candidate % 2 ** 32;
			return words;
		};
		try {
			const roll = '#runtime-roll button';
			const snapshots = [];
			for (const selector of [
				roll, roll, roll, roll, '#lower-roll-cap .reset-pick', '#raise-roll-cap .reset-pick', roll, roll, roll,
			]) {
				document.querySelector(selector).click();
				await new Promise(resolve => setTimeout(resolve, 0));
				snapshots.push([document.getElementById('runtime-roll-total').textContent, draws]);
			}
			const reroll = '#runtime-reroll button';
			const rerollSnapshots = [];
			for (const selector of [reroll, reroll, '#lower-reroll-cap .reset-pick', '#lower-reroll-cap .reset-pick']) {
				document.querySelector(selector).click();
				await new Promise(resolve => setTimeout(resolve, 0));
				rerollSnapshots.push([document.getElementById('runtime-roll-total').textContent,
					document.getElementById('runtime-reroll-state').textContent, draws]);
			}
			return { snapshots, rerollSnapshots };
		} finally {
			crypto.getRandomValues = original;
		}
	});
}

async function checkCase(context, origin, name) {
	const page = await context.newPage();
	page.setDefaultTimeout(10000);
	const result = { name, console: [], pageErrors: [], failedRequests: [], externalRequests: [] };
	report.cases.push(result);
	page.on('console', message => result.console.push({ type: message.type(), text: message.text() }));
	page.on('pageerror', error => result.pageErrors.push(String(error)));
	page.on('requestfailed', request => result.failedRequests.push(request.url()));
	await page.route('**/*', route => {
		if (new URL(route.request().url()).origin === origin) return route.continue();
		result.externalRequests.push(route.request().url());
		return route.abort();
	});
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
				? document.querySelector('script[data-wic-loaded]') && document.getElementById('reset-total')
				: document.body?.dataset.wicLoaded === 'true', renderBlocking);
			authoredReferences = await page.evaluateHandle(() => {
				const instance = document.getElementById('runtime-instance');
				return { instance, firstChild: instance.firstElementChild };
			});
			result.beforeParseCompletion = await snapshot(page, authoredReferences);
			result.whileParsing = await snapshotStartup(page);
			await page.evaluate(async () => {
				document.dispatchEvent(new Event('readystatechange'));
				document.dispatchEvent(new Event('DOMContentLoaded', { bubbles: true }));
				window.dispatchEvent(new Event('load'));
				await Promise.resolve();
			});
			result.afterSyntheticEvents = await snapshot(page, authoredReferences);
			release(name, renderBlocking ? 'html' : 'script');
			if (parser) await page.waitForLoadState('domcontentloaded');
		} else if (deferred) {
			await page.waitForFunction(() => document.body?.dataset.wicLoaded === 'true');
			authoredReferences = await page.evaluateHandle(() => ({ instance: fixtureInstance, firstChild: fixtureFirstChild }));
		} else if (name !== 'during-dcl') {
			// This document's real DCL has already happened; adding WIC must not wait for it again.
			authoredReferences = await page.evaluateHandle(() => {
				const instance = document.getElementById('runtime-instance');
				return { instance, firstChild: instance.firstElementChild };
			});
			result.beforeLateEntry = await snapshot(page, authoredReferences);
			await page.addScriptTag({ url: `${origin}/wic.min.js` });
		}

		// The checkpoint waits for debug processing and expansion. The held image keeps native load pending
		// for every pre-load case.
		await page.waitForFunction(() => {
			const elements = document.querySelectorAll('wic-debug');
			const instance = document.getElementById('runtime-instance');
			return elements.length === 1 && elements[0].getAttribute('keep-configurations') === 't'
				&& elements[0].getAttribute('state-change') === '1'
				&& instance.querySelector('span')?.id === '_runtime_instance_label'
				&& instance.querySelector('h2 strong')?.textContent === 'Authored title'
				&& instance.querySelector('p')?.textContent === 'Default detail';
		});
		result.initialized = await snapshot(page, authoredReferences);
		result.numbered = await page.evaluate(snapshotNumbered, indexToken);
		result.rollLimit = await page.locator('#runtime-roll').getAttribute('limit');
		result.processedWithLoadHeld = !afterLoad && !gates.get(name).image.open;
		if (beforeNativeDcl) result.startupBeforeDcl = await snapshotStartup(page);
		if (renderBlocking) {
			result.stylesheetRequestHeld = serverRequests.includes(`${gateResources.style.path}?case=${name}`)
				&& !gates.get(name).style.open;
			// Let each click's reactive updates settle while the stylesheet and deferred script are still held.
			const quantity = page.locator('#runtime-quantity');
			result.countsBeforeDcl = [await quantity.textContent()];
			for (const [selector, expected] of [['#runtime-increment button', '1'], ['#runtime-decrement button', '0']]) {
				await page.locator(selector).evaluate(button => button.click());
				await page.waitForFunction(value => document.getElementById('runtime-quantity').textContent === value,
					expected, { polling: 20 });
				result.countsBeforeDcl.push(await quantity.textContent());
			}
			release(name, 'style');
			await page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint', 'paint').length > 0);
			result.paint = await page.evaluate(() => ({
				initialized: performance.getEntriesByName('wic-fixture-initialized', 'mark')[0]?.startTime ?? null,
				firstContentful: performance.getEntriesByName('first-contentful-paint', 'paint')[0].startTime,
			}));
		}
		const preparedReferences = await page.evaluateHandle(() => {
			const instance = document.getElementById('runtime-instance');
			return { instance, firstChild: instance.firstElementChild };
		});

		// Later authored changes must survive the pending native events and a subsequent task checkpoint.
		await page.evaluate(() => {
			const first = document.querySelector('wic-debug');
			first.setAttribute('keep-configurations', 'false');
			first.setAttribute('state-change', 'false');
			const added = document.createElement('wic-debug');
			added.setAttribute('data-fixture', 'added');
			added.setAttribute('state-change', 'true');
			document.body.append(added);
			// The original title edit exposes re-expansion; the ordinary insertion must remain authored.
			document.querySelector('#runtime-instance h2').textContent = 'Edited title';
			const later = document.createElement('runtime-choice');
			later.id = 'later-choice';
			later.innerHTML = '<replacement for="title"><strong>Later authored title</strong></replacement>';
			document.body.append(later);
		});
		if (beforeNativeDcl) release(name, 'script');
		release(name, 'image');
		await page.waitForLoadState('load');
		await page.evaluate(() => new Promise(resolve => {
			const channel = new MessageChannel();
			channel.port1.onmessage = () => {
				channel.port1.close();
				channel.port2.close();
				resolve();
			};
			channel.port2.postMessage(null);
		}));
		result.afterEditsAndLoad = await snapshot(page, preparedReferences);

		// Check the paired elements through native button clicks and through the reset below.
		const plus = page.locator('#runtime-increment button');
		const minus = page.locator('#runtime-decrement button');
		result.decrementInitiallyLocked = await page.locator('#runtime-decrement.locked').count() === 1;
		for (let count = 0; count < 3; count++) await plus.click();
		await page.waitForFunction(() => document.getElementById('runtime-quantity').textContent === '2');
		result.incrementAtCap = await page.locator('#runtime-increment.locked').count() === 1;
		await minus.click();
		await page.waitForFunction(() => document.getElementById('runtime-quantity').textContent === '1');
		result.incrementAfterDecrementUnlocked = await page.locator('#runtime-increment.locked').count() === 0;
		if (parser) {
			const { snapshots, rerollSnapshots } = await checkRoll(page);
			result.rollSnapshots = snapshots;
			result.rerollSnapshots = rerollSnapshots;
		}

		// Exercise delegated reset clicks through the built bundle after startup and runtime attribute edits.
		const resetReferences = await page.evaluateHandle(() => {
			const player = document.getElementById('reset-player');
			return { player, firstChild: player.firstElementChild };
		});
		await page.locator('#reset-player .reset-pick').click();
		await page.waitForFunction(() => document.getElementById('reset-total').textContent === '8');
		await page.evaluate(() => {
			document.getElementById('reset-forced').setAttribute('force-select', 'false');
			document.getElementById('reset-forced').setAttribute('contributions', 'gold += 100');
			document.getElementById('reset-total').setAttribute('expression', '100');
		});
		await page.locator('#reset-target').click();
		result.afterReset = await snapshotReset(page, resetReferences);
		result.rollAfterReset = await page.locator('#runtime-roll-total').textContent();
		result.rerollAfterReset = await page.locator('#runtime-reroll-state').textContent();
		await page.locator('#reset-target').click();
		result.afterRepeatedReset = await snapshotReset(page, resetReferences);
		await page.locator('#reset-player .reset-pick').click();
		await page.waitForFunction(() => document.getElementById('reset-total').textContent === '8');
		result.afterResetAndSelection = await snapshotReset(page, resetReferences);
		await page.locator('#reset-alternate .reset-pick').click();
		await page.waitForFunction(() => document.getElementById('reset-total').textContent === '12');
		result.afterExclusiveSwap = await snapshotReset(page, resetReferences);
		if (parser) {
			await page.locator('#runtime-roll button').click();
			await page.waitForFunction(() => /^[1-6]:false$/.test(document.getElementById('runtime-roll-total').textContent));
			result.nativeRoll = await page.locator('#runtime-roll-total').textContent();
			await page.locator('#runtime-reroll button').click();
			await page.waitForFunction(() => document.getElementById('runtime-reroll-state').textContent === 'true');
			result.nativeReroll = await page.locator('#runtime-roll-total').textContent();
		}
		const resetState = {
			total: '5', playerSelected: false, alternateSelected: false, forcedSelected: true, forcedFrozen: true,
			forcedWarm: true, counterRich: false, quantity: '0', decrementLocked: true, sameContent: true,
		};
		// Each case checks the same authored, expanded and edited DOM contracts at its existing checkpoints.
		const stillAuthored = value => isDeepStrictEqual(value.debug, authored)
			&& isDeepStrictEqual(value.instanceAttributes, { id: 'runtime-instance', scope: '', 'data-own': 'instance' })
			&& isDeepStrictEqual(value.template, {
				id: 'runtime-instance', scope: '', default: null, own: 'instance', content: authoredContent,
				sameInstance: true, sameFirstChild: true,
			}) && value.later === null;
		const initialTemplate = result.initialized.template;
		const finalTemplate = result.afterEditsAndLoad.template;
		result.checks = {
			unchangedWhileParsing: !stillParsing || (
				result.whileParsing.readyState === 'loading' && stillAuthored(result.beforeParseCompletion)
			),
			syntheticEventsDoNotInitialize: !stillParsing || stillAuthored(result.afterSyntheticEvents),
			initializedBeforeNativeDcl: !beforeNativeDcl || (
				result.startupBeforeDcl.readyState === 'interactive' && !result.startupBeforeDcl.nativeDclStarted
				&& result.startupBeforeDcl.total === '5'
			),
			ordinaryStartupLeavesPageVisible: (!parser || (
				!result.whileParsing.hidden && result.whileParsing.computedDisplay !== 'none'
			)) && (!deferred || (
				!result.startupBeforeDcl.hidden && result.startupBeforeDcl.computedDisplay !== 'none'
			)),
			renderBlockingHeadHidesWhileParsing: !renderBlocking || (
				result.whileParsing.hidden && result.whileParsing.display === 'none'
				&& result.whileParsing.displayPriority === 'important' && result.whileParsing.computedDisplay === 'none'
				&& result.whileParsing.firstContentfulPaint === null
			),
			renderBlockingHeadRestoresAuthoredRoot: !renderBlocking || (
				!result.startupBeforeDcl.hidden && result.startupBeforeDcl.display === 'block'
				&& result.startupBeforeDcl.displayPriority === 'important'
				&& result.startupBeforeDcl.computedDisplay === 'block' && result.startupBeforeDcl.color === 'black'
			),
			initializesAndWiresClicksWithStylesheetPending: !renderBlocking || (
				result.stylesheetRequestHeld && result.startupBeforeDcl.stylesheetPending
				&& isDeepStrictEqual(result.countsBeforeDcl, ['0', '1', '0'])
			),
			firstContentfulPaintFollowsInitialization: !renderBlocking || (
				result.paint.initialized !== null && result.paint.firstContentful >= result.paint.initialized
			),
			lateFixtureStillAuthored: !result.beforeLateEntry || stillAuthored(result.beforeLateEntry),
			initialDebugProcessed: isDeepStrictEqual(result.initialized.debug, initialized),
			substitutionStringsReadBeforeTemplateDiscovery: isDeepStrictEqual(result.initialized.settings, [['§', indexToken]]),
			retainsInitialIndexesAndBareMarkers: isDeepStrictEqual(result.numbered, {
				index: '009',
				templateMarker: '',
				groups: [
					{ id: 'choice9', childId: 'label9', childIndex: '9', nestedId: 'nested9', marker: '', hide: '109 < 1' },
					{ id: 'choice10', childId: 'label10', childIndex: '10', nestedId: 'nested10', marker: '', hide: '1010 < 1' },
				],
			}),
			initialTemplateExpanded: isDeepStrictEqual(initialTemplate, {
				id: 'runtime-instance', scope: '', default: 'template', own: 'instance', content: expandedContent,
				sameInstance: authoredReferences ? true : null, sameFirstChild: authoredReferences ? false : null,
			}),
			doesNotWaitForWindowLoad: afterLoad || result.processedWithLoadHeld,
			noSecondPassAfterEditsAndLoad: isDeepStrictEqual(result.afterEditsAndLoad.debug, edited),
			noSecondTemplatePassAfterEditsAndLoad: isDeepStrictEqual(finalTemplate, {
				id: 'runtime-instance', scope: '', default: 'template', own: 'instance', content: editedContent,
				sameInstance: true, sameFirstChild: true,
			}) && isDeepStrictEqual(result.afterEditsAndLoad.later, {
				default: null, content: [{ tag: 'replacement', attributes: { for: 'title' }, children: [
					{ tag: 'strong', attributes: {}, children: ['Later authored title'] },
				] }],
			}),
			incrementPairCountsClicks: result.decrementInitiallyLocked && result.incrementAtCap &&
				result.incrementAfterDecrementUnlocked,
			rollLimitCopiesProvidedConfiguration: result.rollLimit === '2 + 1 + extraRolls',
			rollRejectsCandidatesAndRestoresHistory: !parser || isDeepStrictEqual(result.rollSnapshots, [
				['2:false', 3], ['5:false', 4], ['4:true', 5], ['4:true', 5], ['5:true', 5], ['4:false', 5],
				['1:false', 6], ['6:true', 7], ['6:true', 7],
			]),
			rerollRestoresSavedResultsAndSkips: !parser || isDeepStrictEqual(result.rerollSnapshots, [
				['3:true', 'true', 8], ['3:true', 'true', 8], ['6:true', 'true', 8], ['3:true', 'true', 8],
			]),
			nativeBrowserRollIsInRange: !parser || /^[1-6]:false$/.test(result.nativeRoll),
			nativeBrowserRerollIsInRange: !parser || /^[1-6]:false$/.test(result.nativeReroll),
			resetClearsRoll: result.rollAfterReset === '0:false' && result.rerollAfterReset === 'true',
			resetUsesSavedConfigurations: isDeepStrictEqual(result.afterReset, resetState),
			repeatedResetRebuildsContributions: isDeepStrictEqual(result.afterRepeatedReset, resetState),
			clicksResumeAfterReset: isDeepStrictEqual(result.afterResetAndSelection, {
				...resetState, total: '8', playerSelected: true, counterRich: true,
			}),
			exclusiveSwapReplacesContribution: isDeepStrictEqual(result.afterExclusiveSwap, {
				...resetState, total: '12', alternateSelected: true, counterRich: true,
			}),
			noRuntimeErrors: result.pageErrors.length === 0 && !result.console.some(message => message.type === 'error'),
			noFailedOrExternalRequests: result.failedRequests.length === 0 && result.externalRequests.length === 0,
		};
		result.passed = Object.values(result.checks).every(Boolean);
	} catch (error) {
		result.error = { message: error.message, stack: error.stack };
		result.passed = false;
	} finally {
		for (const kind of Object.keys(gates.get(name))) release(name, kind);
		await page.close();
	}
}

(async () => {
	try {
		// Prepare the pinned browser before starting fixture resources.
		report.browserExecutable = await ensureChrome();

		// Preserve the exact HTML used by each case before starting its isolated loopback server/browser.
		for (const name of cases) writeFileSync(join(root, `${name}.html`), fixture(name));
		await new Promise((resolve, reject) => {
			server.once('error', reject);
			server.listen(0, '127.0.0.1', resolve);
		});
		const origin = `http://127.0.0.1:${server.address().port}`;
		report.origin = origin;
		browser = await chromium.launch({
			executablePath: report.browserExecutable, ignoreDefaultArgs: true, args: launchArgs, timeout: 20000,
		});
		report.browserVersion = browser.version();
		const cdp = await browser.newBrowserCDPSession();
		report.commandLine = (await cdp.send('Browser.getBrowserCommandLine')).arguments;
		const context = await browser.newContext({ serviceWorkers: 'block' });
		try {
			for (const name of cases) await checkCase(context, origin, name);
			await checkStrippedIndexMarkers(context);
		} finally {
			await context.close();
		}
	} catch (error) {
		report.harnessError = { message: error.message, stack: error.stack };
	} finally {
		// Close resources and retain failures even if setup or a page check never completes.
		try { if (browser) await browser.close(); }
		catch (error) { report.cleanupErrors.push(String(error)); }
		for (const pair of gates.values()) {
			for (const gate of Object.values(pair)) for (const response of gate.responses) response.destroy();
		}
		try { if (server.listening) await new Promise(resolve => server.close(resolve)); }
		catch (error) { report.cleanupErrors.push(String(error)); }
		report.finalBundleHash = hash(readFileSync(bundlePath));
		report.serverRequests = serverRequests;
		report.checks = {
			correctBrowser: report.browserVersion === CHROME_VERSION,
			noExperimentalFlags: Boolean(report.commandLine) && !report.commandLine.some(argument =>
				/^--(enable-features|enable-blink-features|js-flags|enable-experimental)/.test(argument)),
			allCasesPassed: report.cases.length === cases.length && report.cases.every(item => item.passed),
			stripsIndexSettingsAndBareMarkers: isDeepStrictEqual(report.strippedIndexMarkers, {
				index: null,
				templateMarker: null,
				groups: [
					{ id: 'choice9', childId: 'label9', childIndex: null, nestedId: 'nested9', marker: null, hide: null },
					{ id: 'choice10', childId: 'label10', childIndex: null, nestedId: 'nested10', marker: null, hide: null },
				],
			}),
			unchangedBundle: report.finalBundleHash === expectedHash,
			noHarnessOrCleanupErrors: !report.harnessError && report.cleanupErrors.length === 0,
		};
		report.passed = Object.values(report.checks).every(Boolean);
		if (!report.passed) process.exitCode = 1;
		writeFileSync(join(root, 'report.json'), JSON.stringify(report, null, 2) + '\n');
		console.log(JSON.stringify(report, null, 2));
	}
})();
