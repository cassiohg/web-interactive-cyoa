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
		<wic-roll id="contribution-roll" counter="contributionGold" min="1" max="6"
			limit="3 + contributionExtraRolls" reroll-limit="2 + contributionExtraRerolls"
			tallies="hits; recent: 2"
			contributions="contributionGold += 2 + contributionRollAmount; contributionRoll += 2 + contributionRollAmount">
			<button type="button">Roll for contributions</button>
		</wic-roll>
		<wic-reroll id="contribution-reroll-a" for="contribution-roll"
			contributions="contributionGold += 10 + contributionRerollAmount; contributionA += 10 + contributionRerollAmount">
			<button type="button">Reroll A</button>
		</wic-reroll>
		<wic-reroll id="contribution-reroll-b" for="contribution-roll"
			contributions="contributionGold += 20; contributionB += 20"><button type="button">Reroll B</button></wic-reroll>
		<reset-choice id="contribution-lower-roll" selectable contributions="contributionExtraRolls += -1"></reset-choice>
		<reset-choice id="contribution-lower-reroll" selectable contributions="contributionExtraRerolls += -1"></reset-choice>
		<reset-choice id="contribution-raise-reroll" selectable contributions="contributionExtraRerolls += 1"></reset-choice>
		<reset-choice id="contribution-change-amounts" selectable
			contributions="contributionRollAmount += 1; contributionRerollAmount += 2"></reset-choice>
		<wic-show id="contribution-totals"
			expression="contributionGold + ':' + contributionRoll + ':' + contributionA + ':' + contributionB"></wic-show>
		<wic-show id="contribution-tallies" expression="contributionGold + ':'
			+ hits[1] + hits[2] + hits[3] + hits[4] + hits[6] + ':'
			+ recent[1] + recent[2] + recent[3] + recent[4] + recent[6]"></wic-show>
		<wic-roll id="tally-only" min="1" max="6" tallies="only; recentOnly: 2 + tallySizeDelta">
			<button type="button">Roll for tallies</button>
		</wic-roll>
		<reset-choice id="tally-counter-seed" force-select="true" contributions="only += 2"></reset-choice>
		<reset-choice id="tally-query-change" selectable contributions="only += 1"></reset-choice>
		<reset-choice id="tally-size-one" selectable contributions="tallySizeDelta += -1"></reset-choice>
		<reset-choice id="tally-size-zero" selectable contributions="tallySizeDelta += -2"></reset-choice>
		<reset-choice id="tally-size-invalid" selectable contributions="tallySizeDelta += -1"></reset-choice>
		<wic-show id="tally-only-totals" expression="only + ':' + only[only] + ':' + only[2_0 / 10] + ':' + only[3]
			+ ':' + recentOnly[2] + ':' + recentOnly[3]"></wic-show>
		<wic-roll id="restricted-unique" counter="restrictedUnique" min="1" max="3" unique different>
			<button type="button">Roll unique and different</button>
		</wic-roll>
		<wic-roll id="restricted-different" counter="restrictedDifferent" min="1" max="2" different>
			<button type="button">Roll different</button>
		</wic-roll>
		<wic-roll id="restricted-float" counter="restrictedFloat" min="0.1" max="1.1" float unique different
			tallies="bad-name; {missing:tallies}">
			<button type="button">Roll different float</button>
		</wic-roll>
		<wic-show id="restricted-unique-total" expression="restrictedUnique"></wic-show>
		<wic-show id="restricted-different-total" expression="restrictedDifferent"></wic-show>
		<wic-show id="restricted-float-total" expression="restrictedFloat"></wic-show>
		<wic-roll id="link-a" counter="linkValueA" min="1" max="2" link=" attack " reroll-limit="1"
			contributions="linkA += 1"><button type="button">A</button></wic-roll>
		<wic-reroll id="link-reroll" for="link-a"><button type="button">Reroll A</button></wic-reroll>
		<wic-roll id="link-b" counter="linkValueB" min="1" max="2" link="attack; damage"
			contributions="linkB += 1"><button type="button">B</button></wic-roll>
		<wic-roll id="link-c" counter="linkValueC" min="1" max="2" link="damage"
			contributions="linkC += 1"><button type="button">C</button></wic-roll>
		<wic-roll id="link-repeat" counter="linkValueRepeat" min="1" max="2" link="attack; damage; attack"
			contributions="linkRepeat += 1"><button type="button">Repeat</button></wic-roll>
		<wic-roll id="link-upper" counter="linkValueUpper" min="1" max="2" link="Attack"
			contributions="linkUpper += 1"><button type="button">Upper</button></wic-roll>
		<wic-roll id="link-empty" counter="linkValueEmpty" min="1" max="2" link=" ; "
			contributions="linkEmpty += 1"><button type="button">Empty</button></wic-roll>
		<wic-roll id="link-cap" counter="linkValueCap" min="1" max="2" link="attack" limit="1"
			contributions="linkCap += 1"><button type="button">Cap</button></wic-roll>
		<wic-roll id="link-locked" counter="linkValueLocked" min="1" max="2" link="attack" lock="true">
			<button type="button">Locked</button></wic-roll>
		<wic-roll id="link-frozen" counter="linkValueFrozen" min="1" max="2" link="attack" freeze="true">
			<button type="button">Frozen</button></wic-roll>
		<wic-roll id="link-zero" counter="linkValueZero" min="1" max="2" link="attack" limit="0">
			<button type="button">Zero</button></wic-roll>
		<wic-show id="link-counts" expression="linkA + ':' + linkB + ':' + linkC + ':' + linkRepeat
			+ ':' + linkUpper + ':' + linkEmpty + ':' + linkCap"></wic-show>
		<wic-roll id="link-atomic-a" counter="atomicA" min="1" max="2" link="atomic" tallies="atomicHits"
			contributions="atomicUnits += 1"><button type="button">Atomic A</button></wic-roll>
		<wic-roll id="link-atomic-b" counter="atomicB" min="-1" max="0" link="atomic" tallies="atomicHits"
			lock="atomicUnits >= 1" contributions="atomicUnits += 1"><button type="button">Atomic B</button></wic-roll>
		<wic-show id="link-atomic-combined" expression="atomicA + ':' + atomicB + ':' + atomicUnits
			+ ':' + atomicHits[1] + ':' + atomicHits[-1]"></wic-show>
		<wic-show id="link-atomic-stable" expression="atomicA + atomicB + atomicUnits
			- atomicHits[1] - atomicHits[-1]"></wic-show>
		<wic-roll id="shared-owner" counter="sharedGold" min="1" max="3" link="pair" tallies="sharedHits: 2"
			contributions="sharedGold += 2" limit="3" reroll-limit="1 - skipDisabled" freeze="selected('hold-pair')">
			Roll both
		</wic-roll>
		<wic-roll id="shared-other" counter="sharedGold" min="1" max="3" link="pair" tallies="sharedHits: 2"
			contributions="sharedGold += 3">Roll both</wic-roll>
		<template id="retry-controls">
			<wic-reroll id="fixed-retry" for="shared-owner" lock="true">Locked retry</wic-reroll>
			<wic-reroll id="shared-retry" for="shared-owner" lock="!selected('allow-retry')"
				contributions="sharedGold += 10 - discount; retryAmount += 10 - discount">Retry</wic-reroll>
			<wic-show id="retry-states" expression="frozen('shared-retry') + ':' + locked('fixed-retry')
				+ ':' + locked('shared-retry')"></wic-show>
		</template>
		<reset-choice id="hold-pair" selectable></reset-choice>
		<reset-choice id="allow-retry" selectable contributions="discount += 2"></reset-choice>
		<reset-choice id="disable-skip" selectable contributions="skipDisabled += 1"></reset-choice>
		<wic-cloner id="add-retry" template="retry-controls" location="#retries">Add</wic-cloner>
		<wic-cloner-remover id="remove-retry" for="add-retry">Remove</wic-cloner-remover>
		<div id="retries"></div>
		<wic-reset id="reset-retry" selector="#shared-retry">Reset one retry</wic-reset>
		<wic-reset id="reset-owner" selector="#shared-owner">Reset one roll</wic-reset>
		<wic-show id="shared-totals" expression="sharedGold + ':' + retryAmount
			+ ':' + sharedHits[1] + ':' + sharedHits[2] + ':' + sharedHits[3]"></wic-show>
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

async function checkContributionCounts(page) {
	return page.evaluate(async () => {
		// The first five draws reproduce the specification's changing-limits example: 2, 4, 3, 1, 6.
		const candidates = [1, 3, 2, 0, 5, 3];
		const original = crypto.getRandomValues;
		let draws = 0;
		crypto.getRandomValues = words => {
			const candidate = candidates[draws++];
			if (candidate === undefined) throw new Error('Unexpected contribution roll draw.');
			words[0] = Math.floor(candidate / 2 ** 32);
			words[1] = candidate % 2 ** 32;
			return words;
		};
		try {
			const roll = '#contribution-roll button';
			const rerollA = '#contribution-reroll-a button';
			const rerollB = '#contribution-reroll-b button';
			const lowerRoll = '#contribution-lower-roll .reset-pick';
			const lowerReroll = '#contribution-lower-reroll .reset-pick';
			const changeAmounts = '#contribution-change-amounts .reset-pick';
			const snapshots = [];
			const publications = [];
			const published = [];
			const tallySnapshots = [];
			const tallyPublications = [];
			const talliesPublished = [];
			const totals = document.getElementById('contribution-totals');
			const tallyTotals = document.getElementById('contribution-tallies');
			const observer = new MutationObserver(records => {
				for (const record of records) {
					const target = record.target === totals ? published : talliesPublished;
					for (const node of record.addedNodes) target.push(node.textContent);
				}
			});
			observer.observe(totals, { childList: true });
			observer.observe(tallyTotals, { childList: true });
			for (const selector of [
				roll, roll, roll, rerollA, lowerRoll, rerollB, lowerReroll, lowerRoll, lowerReroll,
				changeAmounts, changeAmounts, '#contribution-raise-reroll .reset-pick', rerollA, changeAmounts,
			]) {
				document.querySelector(selector).click();
				await new Promise(resolve => setTimeout(resolve, 0));
				snapshots.push([totals.textContent, draws]);
				publications.push(published.splice(0));
				tallySnapshots.push(tallyTotals.textContent);
				tallyPublications.push(talliesPublished.splice(0));
			}
			observer.disconnect();
			return { snapshots, publications, tallySnapshots, tallyPublications };
		} finally {
			crypto.getRandomValues = original;
		}
	});
}

async function checkTallyOnly(page) {
	return page.evaluate(async () => {
		const candidates = [1, 2, 1];
		const original = crypto.getRandomValues;
		let draws = 0;
		crypto.getRandomValues = words => {
			const candidate = candidates[draws++];
			if (candidate === undefined) throw new Error('Unexpected tally-only roll draw.');
			words[0] = Math.floor(candidate / 2 ** 32);
			words[1] = candidate % 2 ** 32;
			return words;
		};
		try {
			const roll = '#tally-only button';
			const query = '#tally-query-change .reset-pick';
			const one = '#tally-size-one .reset-pick';
			const zero = '#tally-size-zero .reset-pick';
			const invalid = '#tally-size-invalid .reset-pick';
			const totals = document.getElementById('tally-only-totals');
			const initial = totals.textContent;
			const snapshots = [];
			for (const selector of [roll, roll, roll, query, one, one, zero, invalid, invalid, zero, query]) {
				document.querySelector(selector).click();
				await new Promise(resolve => setTimeout(resolve, 0));
				snapshots.push([totals.textContent, draws]);
			}
			return { initial, snapshots };
		} finally {
			crypto.getRandomValues = original;
		}
	});
}

async function checkGenerationRestrictions(page) {
	return page.evaluate(async () => {
		// For the first pool of three, the top two 53-bit candidates are rejected before rank zero.
		const candidates = [
			2 ** 53 - 1, 2 ** 53 - 2, 0, 0, 0, 1, 1, 0, 0,
			0, 0, 0, 0,
			// Returning from 0.85 to 0.1 must restore the original number exactly in the counter.
			0, 0, 3 * 2 ** 51, 3 * 2 ** 51, 0,
		];
		const originalRandom = crypto.getRandomValues;
		const originalLog = console.log;
		const generations = [];
		let draws = 0;
		crypto.getRandomValues = words => {
			const candidate = candidates[draws++];
			if (candidate === undefined) throw new Error('Unexpected restricted roll draw.');
			words[0] = Math.floor(candidate / 2 ** 32);
			words[1] = candidate % 2 ** 32;
			return words;
		};
		console.log = (...args) => {
			const [prefix, payload] = args;
			if (prefix === '[WIC] State change:' && payload?.state === 'generation'
				&& payload.source?.id.startsWith('restricted-')) generations.push([payload.source.id, payload.value]);
			originalLog.apply(console, args);
		};
		try {
			const snapshots = {};
			for (const [id, clicks] of [['restricted-unique', 7], ['restricted-different', 4], ['restricted-float', 3]]) {
				snapshots[id] = [];
				for (let click = 0; click < clicks; click++) {
					document.querySelector(`#${id} button`).click();
					await new Promise(resolve => setTimeout(resolve, 0));
					snapshots[id].push([document.getElementById(`${id}-total`).textContent, draws]);
				}
			}
			return { snapshots, generations };
		} finally {
			crypto.getRandomValues = originalRandom;
			console.log = originalLog;
		}
	});
}

async function checkRestrictedRollAfterReset(page) {
	return page.evaluate(async () => {
		const original = crypto.getRandomValues;
		let draws = 0;
		crypto.getRandomValues = words => {
			draws++;
			if (draws > 1) throw new Error('Unexpected restricted roll draw after reset.');
			words[0] = 0;
			words[1] = 1;
			return words;
		};
		try {
			document.querySelector('#restricted-unique button').click();
			await new Promise(resolve => setTimeout(resolve, 0));
			return [document.getElementById('restricted-unique-total').textContent, draws];
		} finally {
			crypto.getRandomValues = original;
		}
	});
}

async function checkLinkedRolls(page) {
	return page.evaluate(async () => {
		const originalRandom = crypto.getRandomValues;
		const originalLog = console.log;
		let draws = 0;
		let generations = [];
		crypto.getRandomValues = words => {
			draws++;
			words[0] = 0;
			words[1] = 0;
			return words;
		};
		console.log = (...args) => {
			const [prefix, payload] = args;
			if (prefix === '[WIC] State change:' && payload?.state === 'generation'
				&& payload.source?.id.startsWith('link-')) generations.push([payload.source.id, payload.value]);
			originalLog.apply(console, args);
		};
		try {
			const counts = document.getElementById('link-counts');
			const snapshots = [];
			for (const id of ['link-locked', 'link-frozen', 'link-zero', 'link-a', 'link-a', 'link-b',
				'link-cap', 'link-upper', 'link-empty', 'link-reroll']) {
				if (id === 'link-a' && snapshots.length === 4) {
					document.getElementById('link-a').setAttribute('link', 'damage');
				}
				document.querySelector(`#${id} button`).click();
				await new Promise(resolve => setTimeout(resolve, 0));
				snapshots.push({ counts: counts.textContent, draws, generations: generations.splice(0).sort() });
			}

			const combined = document.getElementById('link-atomic-combined');
			const stable = document.getElementById('link-atomic-stable');
			const publications = { combined: [], stable: [] };
			const observer = new MutationObserver(records => {
				for (const record of records) {
					const target = record.target === combined ? publications.combined : publications.stable;
					for (const node of record.addedNodes) target.push(node.textContent);
				}
			});
			observer.observe(combined, { childList: true });
			observer.observe(stable, { childList: true });
			const initial = [combined.textContent, stable.textContent,
				document.getElementById('link-atomic-b').classList.contains('locked')];
			document.querySelector('#link-atomic-a button').click();
			await new Promise(resolve => setTimeout(resolve, 0));
			observer.disconnect();
			return {
				snapshots, initial, publications, draws,
				atomic: [combined.textContent, stable.textContent,
					document.getElementById('link-atomic-b').classList.contains('locked')],
				atomicGenerations: generations.sort(),
			};
		} finally {
			crypto.getRandomValues = originalRandom;
			console.log = originalLog;
		}
	});
}

async function checkSharedRolls(page) {
	return page.evaluate(async () => {
		// Both participants draw 1, 2 and 3 regardless of generation order. Only the owner rerolls its 3 into a 1.
		const candidates = [0, 0, 1, 1, 2, 2, 0];
		const original = crypto.getRandomValues;
		let draws = 0;
		crypto.getRandomValues = words => {
			const candidate = candidates[draws++];
			if (candidate === undefined) throw new Error('Unexpected shared roll draw.');
			words[0] = 0;
			words[1] = candidate;
			return words;
		};

		const totals = document.getElementById('shared-totals');
		const published = [];
		const observer = new MutationObserver(records => {
			for (const record of records) {
				for (const node of record.addedNodes) published.push(node.textContent);
			}
		});
		observer.observe(totals, { childList: true });
		const snapshots = [];
		const publications = [];
		const locks = [];
		try {
			for (const id of [
				'shared-owner', 'shared-owner', 'shared-owner', 'hold-pair', 'add-retry', 'allow-retry', 'shared-retry',
				'reset-retry', 'shared-retry', 'hold-pair', 'fixed-retry', 'shared-retry',
				'disable-skip', 'remove-retry', 'allow-retry', 'disable-skip',
				'reset-owner', 'allow-retry',
			]) {
				document.getElementById(id).click();
				await new Promise(resolve => setTimeout(resolve, 0));
				snapshots.push([totals.textContent, draws]);
				publications.push(published.splice(0));
				const states = document.getElementById('retry-states');
				if (states) {
					const fixed = document.getElementById('fixed-retry');
					const retry = document.getElementById('shared-retry');
					locks.push([states.textContent, fixed.matches('.frozen'), fixed.matches('.locked'),
						retry.matches('.frozen'), retry.matches('.locked')]);
				}
			}
			return { snapshots, publications, locks, removed: !document.getElementById('shared-retry') };
		} finally {
			observer.disconnect();
			crypto.getRandomValues = original;
		}
	});
}

async function checkCase(context, origin, name) {
	const page = await context.newPage();
	page.setDefaultTimeout(10000);
	const result = { name, console: [], pageErrors: [], failedRequests: [], externalRequests: [] };
	report.cases.push(result);
	const errorMessages = [];
	page.on('console', message => {
		result.console.push({ type: message.type(), text: message.text() });
		if (message.type() === 'error') errorMessages.push(message);
	});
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
		result.floatTallies = await page.locator('#restricted-float').getAttribute('tallies');
		result.restrictionAttributes = await page.evaluate(() => {
			const attributes = id => ['unique', 'different', 'float']
				.map(name => document.getElementById(id).getAttribute(name));
			return [attributes('restricted-unique'), attributes('restricted-different'), attributes('restricted-float')];
		});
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
			const contributions = await checkContributionCounts(page);
			result.contributionSnapshots = contributions.snapshots;
			result.contributionPublications = contributions.publications;
			result.tallySnapshots = contributions.tallySnapshots;
			result.tallyPublications = contributions.tallyPublications;
			result.tallyOnly = await checkTallyOnly(page);
			result.restrictedGeneration = await checkGenerationRestrictions(page);
			result.linkedRolls = await checkLinkedRolls(page);
			result.sharedRolls = await checkSharedRolls(page);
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
		result.contributionAfterReset = await page.locator('#contribution-totals').textContent();
		result.talliesAfterReset = await page.locator('#contribution-tallies').textContent();
		result.tallyOnlyAfterReset = await page.locator('#tally-only-totals').textContent();
		result.restrictedAfterReset = await page.evaluate(() =>
			['restricted-unique-total', 'restricted-different-total', 'restricted-float-total']
				.map(id => document.getElementById(id).textContent));
		if (parser) result.restrictedFirstAfterReset = await checkRestrictedRollAfterReset(page);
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
		result.errorDiagnostics = await Promise.all(errorMessages.map(async message => {
			try {
				const [prefix, payload] = message.args();
				return { prefix: await prefix.jsonValue(), ...await payload.evaluate(value => ({
					sourceMatches: value.source === document.getElementById('tally-only'),
					attributeName: value.attributeName, attributeValue: value.attributeValue, reason: value.reason,
					offendingPart: value.offendingPart, details: value.details,
				})) };
			} catch {
				return null;
			}
		}));
		const invalidSizeDiagnostic = diagnostic => diagnostic?.prefix === '[WIC] Configuration error:'
			&& diagnostic.sourceMatches && diagnostic.attributeName === 'tallies'
			&& diagnostic.attributeValue === 'only; recentOnly: 2 + tallySizeDelta'
			&& diagnostic.offendingPart === 'recentOnly: 2 + tallySizeDelta'
			&& diagnostic.reason === 'The tally size must be a nonnegative integer.'
			&& diagnostic.details?.label === 'recentOnly' && diagnostic.details?.value === -1;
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
			rollAndRerollContributionsFollowCounts: !parser || isDeepStrictEqual(result.contributionSnapshots, [
				['4:2:0:0', 1], ['8:4:0:0', 2], ['9:6:0:0', 3], ['17:6:10:0', 4],
				['8:4:0:0', 4], ['35:4:10:20', 4], ['27:4:0:20', 4], ['27:6:0:20', 4],
				['42:6:10:20', 5], ['47:9:12:20', 5], ['42:6:10:20', 5], ['42:6:10:20', 5],
				['50:6:20:20', 6], ['57:9:24:20', 6],
			]),
			rollAndRerollContributionsPublishTogether: !parser || result.contributionPublications.every((values, index) =>
				// The amount controls change independent expression dependencies, not a roll or limit action.
				[9, 10, 13].includes(index) || values.every(value => value === result.contributionSnapshots[index][0])),
			rollTalliesFollowConsideredResults: !parser || isDeepStrictEqual(result.tallySnapshots, [
				'4:01000:01000', '8:01010:01010', '9:01110:00110', '17:11010:10010',
				'8:01010:01010', '35:11000:11000', '27:01100:01100', '27:11100:10100',
				'42:11001:10001', '47:11001:10001', '42:11001:10001', '42:11001:10001',
				'50:11010:10010', '57:11010:10010',
			]),
			rollTalliesAndContributionsPublishTogether: !parser || result.tallyPublications.every((values, index) =>
				[9, 10, 13].includes(index) || values.every(value => value === result.tallySnapshots[index])),
			tallyOnlyRollAndReactiveLookups: !parser || isDeepStrictEqual(result.tallyOnly, {
				initial: '2:0:0:0:0:0', snapshots: [
					['2:1:1:0:1:0', 1], ['2:1:1:1:1:1', 2], ['2:2:2:1:1:1', 3],
					['3:1:2:1:1:1', 3], ['3:1:2:1:1:0', 3], ['3:1:2:1:1:1', 3],
					['3:1:2:1:0:0', 3], ['3:1:2:1:0:0', 3], ['3:1:2:1:0:0', 3],
					['3:1:2:1:1:1', 3], ['2:2:2:1:1:1', 3],
				],
			}),
			invalidTallySizeReported: !parser || result.errorDiagnostics.some(invalidSizeDiagnostic),
			ignoredFloatTalliesRemoved: result.floatTallies === null,
			restrictionAttributesRetained: isDeepStrictEqual(result.restrictionAttributes, [
				['', '', null], [null, '', null], ['', '', ''],
			]),
			uniqueAndDifferentUseEligibleRanks: !parser || isDeepStrictEqual(
				result.restrictedGeneration.snapshots['restricted-unique'], [
					['1', 3], ['3', 4], ['2', 5], ['3', 6], ['2', 7], ['1', 8], ['2', 9],
				]),
			differentOnlyAlternates: !parser || isDeepStrictEqual(
				result.restrictedGeneration.snapshots['restricted-different'], [
					['1', 10], ['2', 11], ['1', 12], ['2', 13],
				]),
			floatDifferentRejectsRepeatsAndIgnoresUnique: !parser || isDeepStrictEqual(
				result.restrictedGeneration.snapshots['restricted-float'], [['0.1', 14], ['0.85', 16], ['0.1', 18]]),
			restrictedGenerationLogsCountAcceptedResults: !parser || isDeepStrictEqual(result.restrictedGeneration.generations, [
				...[1, 3, 2, 3, 2, 1, 2].map(value => ['restricted-unique', value]),
				...[1, 2, 1, 2].map(value => ['restricted-different', value]),
				['restricted-float', 0.1], ['restricted-float', 0.85], ['restricted-float', 0.1],
			]),
			linkedActionsUseSavedDirectLabelsAndEligibility: !parser || isDeepStrictEqual(result.linkedRolls.snapshots, [
				...Array(3).fill({ counts: '0:0:0:0:0:0:0', draws: 0, generations: [] }),
				{ counts: '1:1:0:1:0:0:1', draws: 4, generations: [
					['link-a', 1], ['link-b', 1], ['link-cap', 1], ['link-repeat', 1],
				] },
				{ counts: '2:2:0:2:0:0:1', draws: 7, generations: [
					['link-a', 1], ['link-b', 1], ['link-repeat', 1],
				] },
				{ counts: '3:3:1:3:0:0:1', draws: 11, generations: [
					['link-a', 1], ['link-b', 1], ['link-c', 1], ['link-repeat', 1],
				] },
				{ counts: '3:3:1:3:0:0:1', draws: 11, generations: [] },
				{ counts: '3:3:1:3:1:0:1', draws: 12, generations: [['link-upper', 1]] },
				{ counts: '3:3:1:3:1:1:1', draws: 13, generations: [['link-empty', 1]] },
				{ counts: '3:3:1:3:1:1:1', draws: 14, generations: [['link-a', 1]] },
			]),
			linkedActionsSnapshotAndPublishTogether: !parser || (
				isDeepStrictEqual(result.linkedRolls.initial, ['0:0:0:0:0', '0', false])
				&& isDeepStrictEqual(result.linkedRolls.atomic, ['1:-1:2:1:1', '0', true])
				&& result.linkedRolls.publications.combined.every(value => value === '1:-1:2:1:1')
				&& result.linkedRolls.publications.stable.every(value => value === '0')
				&& isDeepStrictEqual(result.linkedRolls.atomicGenerations, [['link-atomic-a', 1], ['link-atomic-b', -1]])
				&& result.linkedRolls.draws === 16
			),
			frozenPairingSettlesLocksOnCreationAndReset: !parser || isDeepStrictEqual(result.sharedRolls.locks, [
				...Array(3).fill(['true:true:true', true, true, true, true]),
				// The reset retry is unlocked but remains frozen. Only the owner's thaw allows its click.
				...Array(2).fill(['true:true:false', true, true, true, false]),
				...Array(2).fill(['false:true:false', false, true, false, false]),
				...Array(2).fill(['false:true:true', false, true, false, true]),
			]),
			linkedRollsRetainRemovedSkipsUntilOwnerReset: !parser || (
				result.sharedRolls.removed && isDeepStrictEqual(result.sharedRolls.snapshots, [
					['7:0:2:0:0', 2], ['14:0:2:2:0', 4], ...Array(9).fill(['21:0:0:2:2', 6]),
					// The skip contributes 8 before removal. Restoring the cap applies its current amount of 10.
					['27:8:1:2:1', 7], ...Array(3).fill(['21:0:0:2:2', 7]), ['29:10:1:2:1', 7],
					['12:0:0:1:1', 7], ['12:0:0:1:1', 7],
				])
			),
			sharedCounterAndTalliesPublishTogether: !parser || result.sharedRolls.publications.every((values, index) => {
				const total = result.sharedRolls.snapshots[index][0];
				// Every change must reach the observer, and every write must show the complete result of the action.
				if (!values.length) return total === result.sharedRolls.snapshots[index - 1]?.[0];
				return values.every(value => value === total);
			}),
			nativeBrowserRollIsInRange: !parser || /^[1-6]:false$/.test(result.nativeRoll),
			nativeBrowserRerollIsInRange: !parser || /^[1-6]:false$/.test(result.nativeReroll),
			resetClearsRoll: result.rollAfterReset === '0:false' && result.rerollAfterReset === 'true',
			resetWithdrawsRollAndRerollContributions: result.contributionAfterReset === '0:0:0:0',
			resetWithdrawsTallies: result.talliesAfterReset === '0:00000:00000'
				&& result.tallyOnlyAfterReset === '2:0:0:0:0:0',
			resetRestartsPartlyConsumedPool: isDeepStrictEqual(result.restrictedAfterReset, ['0', '0', '0'])
				&& (!parser || isDeepStrictEqual(result.restrictedFirstAfterReset, ['2', 1])),
			resetUsesSavedConfigurations: isDeepStrictEqual(result.afterReset, resetState),
			repeatedResetRebuildsContributions: isDeepStrictEqual(result.afterRepeatedReset, resetState),
			clicksResumeAfterReset: isDeepStrictEqual(result.afterResetAndSelection, {
				...resetState, total: '8', playerSelected: true, counterRich: true,
			}),
			exclusiveSwapReplacesContribution: isDeepStrictEqual(result.afterExclusiveSwap, {
				...resetState, total: '12', alternateSelected: true, counterRich: true,
			}),
			noRuntimeErrors: result.pageErrors.length === 0 && result.errorDiagnostics.every(invalidSizeDiagnostic),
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
