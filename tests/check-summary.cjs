const { chromium } = require('playwright');
const { CHROME_VERSION, ensureChrome } = require('./fixtures/setup-chrome.cjs');
const { printBrowserReport } = require('./fixtures/browser-report.cjs');
const { createServer } = require('node:http');
const { createHash } = require('node:crypto');
const { mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const outputDirectory = mkdtempSync(join(tmpdir(), 'wic-check-summary-'));
const bundlePath = join(__dirname, '..', 'dist', 'wic.min.js');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const fixture = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>WIC summary check</title>
<link rel="icon" href="data:,"><script defer src="/wic.min.js"></script>
<style id="live-styles">
  wic-cloner, wic-cloner-remover, wic-reset { display: block; padding: 8px }
  pick-choice, plain-choice, wic-summary { display: block }
</style></head><body>
<template id="summary-owner-choice">
  <wic-summary id="main" selector=".pick">Authored text<!-- Authored comment -->
    <h2 id="authored-heading">Selected choices</h2>
    <plain-choice id="authored-choice" class="pick" force-select="true"></plain-choice>
  </wic-summary>
</template>
<summary-owner-choice id="summary-owner" selectable contributions="ownerClicks += 1"></summary-owner-choice>
<wic-show id="owner-count" expression="ownerClicks"></wic-show>
<div class="pick">Ordinary HTML is not an instance</div>
<div id="runtime-slot"></div>
<template id="pick-choice">
  <button id="parent-toggle">Pick parent</button>
  <style id="source-style">.swatch { color: rgb(1, 2, 3) }</style>
  <link id="source-sheet" rel="StyleSheet" href="/choice.css">
  <form id="choice-form"><label id="choice-label" for="quantity">Quantity</label></form>
  <input id="quantity" form="choice-form" list="amounts" aria-labelledby="choice-label outside-label"
    aria-describedby="tip outside-tip">
  <datalist id="amounts"><option value="1"></option></datalist>
  <output id="choice-output" for="quantity outside-input"></output>
  <span id="tip" class="swatch">Original tip</span>
  <a id="choice-link" href="#quantity">Internal link</a>
  <a id="same-document-link" href="/fixture.html#quantity">Same document link</a>
  <a id="outside-link" href="#outside-input">Outside link</a>
  <a id="style-link" href="#source-style">Omitted target link</a>
  <svg xmlns:xlink="http://www.w3.org/1999/xlink" width="20" height="20">
    <defs><clipPath id="outline"><rect width="10" height="10"/></clipPath>
    <linearGradient id="paint:shade"/><path id="shape" d="M0 0L10 10"/></defs>
    <use id="shape-use" xlink:href="#shape"/>
    <rect id="painted" width="10" height="10" clip-path="url(#outline)"
      style="fill:url(#paint\\:shade);stroke:url(#outside-paint)"/>
  </svg>
  <pick-child id="child-source" class="pick" selectable></pick-child>
  <div id="child-slot"></div>
  <wic-show id="local-counter" expression="gold"></wic-show>
</template>
<template id="pick-child"><button id="child-toggle">Pick child</button></template>
<template id="plain-choice"><span>Plain choice</span></template>
<pick-choice id="first-source" class="pick" selectable contributions="gold += 1" colors="paint: gold > 0"></pick-choice>
<plain-choice id="second-source" class="pick" force-select="true"></plain-choice>
<plain-choice id="hide-gate" selectable></plain-choice>
<plain-choice id="stylesheet-hidden" hide="!selected('hide-gate')"></plain-choice>
<plain-choice id="inline-hidden" hide="!selected('hide-gate')" force-select="true"
  style="display: grid !important; gap: 2px"></plain-choice>
<wic-summary id="hidden-source-summary" selector="#inline-hidden"></wic-summary>
<span id="outside-label">Outside label</span><span id="outside-tip">Outside tip</span><input id="outside-input">
<wic-summary data-automatic-summary selector="#second-source"></wic-summary>
<wic-summary id="missing-selector"><p>Missing selector</p></wic-summary>
<wic-summary id="invalid-selector" selector="["><p>Invalid selector</p></wic-summary>
<template id="runtime-choice" class="pick" force-select="true"><span>Runtime choice</span></template>
<wic-cloner id="add" template="runtime-choice" location="#runtime-slot" order="before">Add</wic-cloner>
<wic-cloner-remover id="remove" for="add">Remove newest</wic-cloner-remover>
<wic-cloner id="add-child" template="runtime-choice" location="#child-slot">Add child</wic-cloner>
<wic-reset id="reset">Reset</wic-reset>

<template id="summary-host-choice">
  <wic-summary id="included-summary" selector="#leaf-source"><b id="included-heading">Nested summary</b></wic-summary>
</template>
<template id="leaf-choice"><button id="leaf-toggle">Pick leaf</button>
  <span id="leaf-text">Original leaf</span><a id="leaf-link" href="#leaf-text">Leaf link</a>
</template>
<summary-host-choice id="host-source" force-select="true"></summary-host-choice>
<leaf-choice id="leaf-source" class="leaf-marker" style="display: grid !important; gap: 2px" selectable></leaf-choice>
<wic-summary id="nested-final" selector="#host-source"></wic-summary>

<template id="collision-choice"><span data-collision-content>Collision choice</span></template>
<div id="collision__blocked-source"></div><div id="collision__new-conflict"></div>
<collision-choice id="blocked-source" class="collision-case" force-select="true"></collision-choice>
<collision-choice id="updating-source" class="collision-case" force-select="true"></collision-choice>
<wic-summary id="collision" selector=".collision-case"></wic-summary>

<template id="cycle-first-choice">
  <span data-cycle-text>First cycle source</span>
  <wic-summary id="cycle-inner-first" selector=".cycle-second">First summary</wic-summary>
</template>
<template id="cycle-second-choice" class="cycle-second" force-select="true">
  <wic-summary id="cycle-inner-second" selector="#cycle-source">Second summary</wic-summary>
</template>
<cycle-first-choice id="cycle-source" force-select="true"></cycle-first-choice>
<div id="cycle-slot"></div>
<wic-cloner id="add-cycle" template="cycle-second-choice" location="#cycle-slot">Create cycle</wic-cloner>
<wic-cloner-remover id="remove-cycle" for="add-cycle">Break cycle</wic-cloner-remover>
<wic-summary id="cycles" selector="#cycle-source, .cycle-second"></wic-summary>
<template id="self-cycle-choice">
  <wic-summary id="self-cycle" selector="#self-source">Self cycle</wic-summary>
</template>
<self-cycle-choice id="self-source" force-select="true"></self-cycle-choice>

<template id="preparation-choice"><mirror-preparation-hook></mirror-preparation-hook></template>
<div id="preparation-slot"></div>
<wic-cloner id="prepare" template="preparation-choice" location="#preparation-slot">Prepare clone</wic-cloner>
<wic-show id="leak-count" expression="leak"></wic-show>
</body></html>`;

writeFileSync(join(outputDirectory, 'fixture.html'), fixture);
const routes = new Map([
	['/fixture.html', { type: 'text/html; charset=utf-8', body: fixture }],
	['/choice.css', { type: 'text/css; charset=utf-8', body: '.swatch { background-color: rgb(4, 5, 6) }' }],
]);
const report = {
	outputDirectory, bundlePath, behaviorChecks: {}, diagnostics: [], pageErrors: [], failedRequests: [],
	externalRequests: [], errors: [],
};
const server = createServer((request, response) => {
	const route = routes.get(request.url);
	response.writeHead(route ? 200 : 404, { 'Content-Type': route?.type ?? 'text/plain', 'Cache-Control': 'no-store' });
	response.end(route?.body ?? 'Not found');
});
const launchArgs = [
	'--headless=new', '--remote-debugging-pipe', '--no-startup-window',
	`--user-data-dir=${join(outputDirectory, 'profile')}`,
	'--enable-automation', '--no-first-run', '--no-default-browser-check',
	'--disable-background-networking', '--disable-component-update', '--disable-default-apps',
	'--disable-extensions', '--disable-sync', '--disable-dev-shm-usage',
];
let browser;
let context;

async function checkMirrors(page, checks) {
	await page.waitForFunction(() => document.querySelector('#main > #main__first-source'));
	const authored = await page.evaluateHandle(() => Array.from(document.getElementById('main').childNodes)
		.filter(node => node.nodeType !== Node.ELEMENT_NODE || !node.id?.startsWith('main__')));
	Object.assign(checks, await page.evaluate(() => {
		const byId = id => document.getElementById(id);
		const attr = (id, name) => byId(id)?.getAttribute(name);
		const mirror = byId('main__first-source');
		const second = byId('main__second-source');
		const main = byId('main');
		const automatic = document.querySelector('[data-automatic-summary]');
		return {
			directChildrenInSourceOrder: [...main.children].map(element => element.id).join(' ') ===
				'authored-heading authored-choice main__first-source main__second-source' &&
				main.firstChild.textContent === 'Authored text' && main.childNodes[1].nodeType === Node.COMMENT_NODE &&
				main.childNodes[1].textContent === ' Authored comment ' && Boolean(mirror.querySelector('#main__child-source')),
			initialVisibility: mirror.hidden && getComputedStyle(mirror).display === 'none' &&
				getComputedStyle(byId('first-source')).display === 'block' &&
				!second?.hidden && !second?.classList.contains('forceSelected') &&
				!second?.classList.contains('selected'),
			automaticSummaryId: /^wic-summary_\d+$/.test(automatic.id) &&
				automatic.firstElementChild?.id === `${automatic.id}__second-source`,
			invalidSummariesPreserveAuthoredContent: ['missing-selector', 'invalid-selector'].every(id =>
				byId(id).children.length === 1 && byId(id).firstElementChild.localName === 'p'),
			htmlReferences: attr('main__choice-label', 'for') === 'main__quantity' &&
				attr('main__quantity', 'form') === 'main__choice-form' && attr('main__quantity', 'list') === 'main__amounts' &&
				attr('main__choice-output', 'for') === 'main__quantity outside-input',
			ariaReferences: attr('main__quantity', 'aria-labelledby') === 'main__choice-label outside-label' &&
				attr('main__quantity', 'aria-describedby') === 'main__tip outside-tip',
			fragmentReferences: byId('main__choice-link')?.hash === '#main__quantity' &&
				byId('main__same-document-link')?.hash === '#main__quantity' && byId('main__outside-link')?.hash === '#outside-input' &&
				byId('main__style-link')?.hash === '#source-style',
			svgReferences: byId('main__shape-use')?.getAttributeNS('http://www.w3.org/1999/xlink', 'href') === '#main__shape' &&
				/url\(["']?#main__outline["']?\)/.test(attr('main__painted', 'clip-path')) &&
				attr('main__painted', 'style')?.includes('#main__paint%3Ashade') &&
				attr('main__painted', 'style')?.includes('#outside-paint'),
			stylesheetElementsOmitted: !mirror.querySelector('style, link') && Boolean(byId('source-style')) && Boolean(byId('source-sheet')),
		};
	}));
	await page.locator('#child-toggle').click();
	await page.waitForFunction(() => document.querySelector('#main__child-source.selected'));
	checks.selectedChildDoesNotRevealParent = await page.evaluate(() => document.getElementById('main__first-source').hidden);
	await page.locator('#parent-toggle').click();
	await page.waitForFunction(() => !document.getElementById('main__first-source')?.hidden &&
		document.getElementById('main__local-counter')?.textContent === '1');
	checks.styleCascade = await page.evaluate(() => {
		const mirror = document.getElementById('main__first-source');
		const tip = document.getElementById('main__tip');
		const inlineApplies = getComputedStyle(tip).color === 'rgb(1, 2, 3)';
		const linkApplies = getComputedStyle(tip).backgroundColor === 'rgb(4, 5, 6)';
		document.getElementById('live-styles').sheet.insertRule('pick-choice .swatch { color: rgb(7, 8, 9) }');
		return getComputedStyle(mirror).display === 'block' && !mirror.hasAttribute('style') &&
			inlineApplies && linkApplies && getComputedStyle(tip).color === 'rgb(7, 8, 9)';
	});
	await page.evaluate(() => {
		document.getElementById('main__parent-toggle').dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
	});
	checks.mirrorClicksIgnored = await page.evaluate(() => document.getElementById('owner-count').textContent === '0');
	await page.locator('#authored-heading').click();
	await page.waitForFunction(() => document.getElementById('owner-count').textContent === '1');
	checks.authoredContentStillHandlesClicks = true;

	const automaticId = await page.evaluate(() => {
		const byId = id => document.getElementById(id);
		const source = byId('first-source');
		source.hidden = true;
		source.classList.add('frozen', 'forceSelected', 'locked', 'unselectable');
		source.dataset.changed = 'yes';
		byId('tip').firstChild.data = 'Updated tip';
		byId('quantity').id = 'changed-quantity';
		byId('choice-label').htmlFor = 'changed-quantity';
		const appended = document.createElement('span');
		appended.id = 'new-content';
		appended.textContent = 'New content';
		source.append(appended);
		byId('style-link').remove();
		const automatic = document.querySelector('[data-automatic-summary]');
		const id = automatic.id;
		automatic.id = 'edited-summary-id';
		byId('second-source').firstElementChild.textContent = 'Updated plain choice';
		return id;
	});
	await page.waitForFunction(() => document.getElementById('main__new-content')?.textContent === 'New content');
	Object.assign(checks, await page.evaluate(automaticId => {
		const byId = id => document.getElementById(id);
		const mirror = byId('main__first-source');
		return {
			liveDomUpdates: mirror.dataset.changed === 'yes' && byId('main__tip').textContent === 'Updated tip' &&
				byId('main__choice-label').htmlFor === 'main__changed-quantity' && Boolean(byId('main__changed-quantity')) &&
				!byId('main__quantity') && !byId('main__style-link'),
			rootStateOmitted: !mirror.hidden && mirror.classList.contains('paint') &&
				['selected', 'frozen', 'forceSelected', 'locked', 'unselectable'].every(name => !mirror.classList.contains(name)),
			mirrorUsesSavedSummaryId: byId(`${automaticId}__second-source`)?.textContent === 'Updated plain choice' &&
				!byId('edited-summary-id__second-source'),
		};
	}, automaticId));
	await page.evaluate(() => {
		const source = document.getElementById('first-source');
		source.hidden = false;
		source.classList.remove('frozen', 'forceSelected', 'locked', 'unselectable');
	});

	checks.authoredNodesKept = await authored.evaluate(nodes => nodes.every((node, index) =>
		document.getElementById('main').childNodes[index] === node));
}

async function checkHiddenInstances(page, checks) {
	const mirrorId = 'hidden-source-summary__inline-hidden';
	const mirror = await page.evaluateHandle(id => document.getElementById(id), mirrorId);
	Object.assign(checks, await page.evaluate(id => {
		const inline = document.getElementById('inline-hidden');
		const stylesheet = document.getElementById('stylesheet-hidden');
		const copy = document.getElementById(id);
		return {
			instanceHideOverridesDisplay: [inline, stylesheet].every(element =>
				element.hidden && getComputedStyle(element).display === 'none'),
			selectedMirrorIgnoresSourceHide: !copy.hidden && getComputedStyle(copy).display === 'grid' &&
				copy.getAttribute('style') === 'display: grid !important; gap: 2px',
		};
	}, mirrorId));
	await page.locator('#hide-gate').click();
	checks.instanceDisplayRestored = await mirror.evaluate(copy => {
		const inline = document.getElementById('inline-hidden');
		const stylesheet = document.getElementById('stylesheet-hidden');
		return !inline.hidden && getComputedStyle(inline).display === 'grid' &&
			inline.getAttribute('style') === 'display: grid !important; gap: 2px' &&
			!stylesheet.hidden && getComputedStyle(stylesheet).display === 'block' && !stylesheet.hasAttribute('style') &&
			copy === document.getElementById(copy.id);
	});
	await page.locator('#hide-gate').click();
	await page.locator('#inline-hidden').evaluate(source => source.style.setProperty('gap', '4px'));
	await page.waitForFunction(id => document.getElementById(id)?.style.gap === '4px', mirrorId);
	await page.locator('#hide-gate').click();
	checks.hiddenInstanceStyleEditsPreserved = await page.evaluate(id => {
		const inline = document.getElementById('inline-hidden');
		const copy = document.getElementById(id);
		return inline.style.display === 'grid' && inline.style.getPropertyPriority('display') === 'important' &&
			inline.style.gap === '4px' && !copy.hidden && getComputedStyle(copy).display === 'grid';
	}, mirrorId);
	await mirror.dispose();
}

async function checkNestedSummaries(page, checks) {
	const nestedMirrorId = 'nested-final__included-summary__leaf-source';
	await page.waitForFunction(id => document.getElementById(id), nestedMirrorId);
	const leafMirror = await page.evaluateHandle(() => document.getElementById('included-summary__leaf-source'));
	checks.nestedSummaryIncluded = await page.evaluate(id => {
		const byId = value => document.getElementById(value);
		const leaf = byId('included-summary__leaf-source');
		const nestedLeaf = byId(id);
		return byId('nested-final__included-heading')?.textContent === 'Nested summary' &&
			leaf?.hidden && getComputedStyle(leaf).display === 'none' &&
			nestedLeaf?.hidden && getComputedStyle(nestedLeaf).display === 'none' &&
			byId('nested-final__included-summary__leaf-link')?.hash === '#nested-final__included-summary__leaf-text';
	}, nestedMirrorId);
	await page.locator('#leaf-toggle').click();
	await page.waitForFunction(id => !document.getElementById(id)?.hidden, nestedMirrorId);
	checks.visibilityChangeKeepsMirrorRoot = await leafMirror.evaluate(mirror =>
		mirror === document.getElementById('included-summary__leaf-source') && !mirror.hidden &&
		mirror.classList.contains('leaf-marker') && !mirror.classList.contains('selected'));
	checks.selectedMirrorsRestoreInlineDisplay = await leafMirror.evaluate((mirror, id) => {
		const style = document.getElementById('leaf-source').getAttribute('style');
		return [mirror, document.getElementById(id)].every(leaf =>
			leaf.getAttribute('style') === style && getComputedStyle(leaf).display === 'grid');
	}, nestedMirrorId);
	await page.evaluate(() => { document.getElementById('leaf-text').textContent = 'Updated leaf'; });
	await page.waitForFunction(id => !document.getElementById(id)?.hidden &&
		document.getElementById('nested-final__included-summary__leaf-text')?.textContent === 'Updated leaf', nestedMirrorId);
	checks.nestedSummarySync = true;
}

async function checkCloneChanges(page, checks) {
	for (let count = 1; count <= 2; count++) {
		await page.locator('#add').click();
		await page.waitForFunction(count => document.querySelectorAll('#main > runtime-choice').length === count, count);
	}
	await page.locator('#add-child').click();
	await page.waitForFunction(() => document.querySelector('#main__first-source #main__child-slot > runtime-choice'));
	checks.cloneSourceOrderAndOutermostFiltering = await page.evaluate(() => {
		const sources = [...document.querySelectorAll('#runtime-slot > runtime-choice')];
		const ids = [...document.querySelectorAll('#main > runtime-choice, #main > pick-choice, #main > #main__second-source')]
			.map(mirror => mirror.id);
		const childClone = document.querySelector('#child-slot > runtime-choice');
		const childMirror = document.querySelector('#main__child-slot > runtime-choice');
		return ids.join(' ') === [...sources.map(source => `main__${source.id}`), 'main__first-source', 'main__second-source'].join(' ') &&
			childMirror.id === `main__${childClone.id}` && !childMirror.hidden;
	});
	const [removed, retained] = await page.locator('#runtime-slot > runtime-choice').evaluateAll(clones => clones.map(clone => clone.id));
	await page.locator('#remove').click();
	await page.waitForFunction(id => !document.getElementById(id) && !document.getElementById(`main__${id}`), removed);
	checks.removerRemovesCorrespondingMirror = await page.evaluate(id =>
		Boolean(document.getElementById(id) && document.getElementById(`main__${id}`)), retained);
}

async function checkCollisionsAndCycles(page, checks) {
	checks.summarySkipsItsAncestor = await page.evaluate(() =>
		Boolean(document.querySelector('#self-source #self-cycle')) &&
		!document.querySelector('#self-cycle > #self-cycle__self-source'));
	checks.initialCollisionOmitsOnlyAffectedMirror = await page.evaluate(() =>
		document.querySelectorAll('#collision > collision-choice').length === 1 &&
		Boolean(document.querySelector('#collision > #collision__updating-source')) &&
		document.querySelectorAll('#collision__blocked-source').length === 1);
	await page.evaluate(() => { document.querySelector('#updating-source [data-collision-content]').id = 'new-conflict'; });
	await page.waitForFunction(() => !document.getElementById('collision__updating-source'));
	checks.updateCollisionOmitsMirror = await page.evaluate(() => document.querySelectorAll('#collision__new-conflict').length === 1 &&
		Boolean(document.getElementById('updating-source')));

	checks.summaryAppearsBeforeCycle = await page.evaluate(() => Boolean(document.getElementById('cycles__cycle-inner-first')));
	await page.locator('#add-cycle').click();
	await page.waitForFunction(() => document.querySelector('#cycles > cycle-second-choice') &&
		document.getElementById('cycles__cycle-source') && !document.querySelector('#cycles wic-summary'));
	checks.cycleOmitsAllParticipantsFromMirrors = await page.evaluate(() =>
		Boolean(document.getElementById('cycle-inner-first') && document.getElementById('cycle-inner-second')) &&
		Boolean(document.querySelector('#cycle-inner-first > cycle-second-choice') &&
			document.querySelector('#cycle-inner-second > cycle-first-choice')) &&
		!document.querySelector('#cycle-inner-first wic-summary, #cycle-inner-second wic-summary'));
	await page.locator('#remove-cycle').click();
	await page.evaluate(() => { document.querySelector('#cycle-source [data-cycle-text]').textContent = 'Cycle removed'; });
	await page.waitForFunction(() => document.querySelector('#cycles__cycle-source [data-cycle-text]')?.textContent === 'Cycle removed' &&
		!document.querySelector('#cycles > cycle-second-choice'));
	checks.cycleExclusionPersistsAfterRemoval = await page.evaluate(() => !document.querySelector('#cycles wic-summary'));
}

async function checkResetAndPreparation(page, checks) {
	checks.resetRefreshesSurvivingMirrorsAndRemovesClones = await page.evaluate(() => {
		document.getElementById('reset').click();
		const first = document.getElementById('main__first-source');
		const nestedLeaf = document.getElementById('nested-final__included-summary__leaf-source');
		return first?.hidden && getComputedStyle(first).display === 'none' &&
			document.getElementById('main__local-counter')?.textContent === '0' &&
			nestedLeaf?.hidden && getComputedStyle(nestedLeaf).display === 'none' &&
			!document.querySelector('#main runtime-choice, #runtime-slot runtime-choice, #child-slot runtime-choice') &&
			!document.getElementById('main__second-source').hidden &&
			document.getElementById('owner-count').textContent === '0';
	});
	await page.evaluate(() => { document.querySelector('#cycle-source [data-cycle-text]').textContent = 'After reset'; });
	await page.waitForFunction(() => document.querySelector('#cycles__cycle-source [data-cycle-text]')?.textContent === 'After reset');
	checks.cycleExclusionPersistsAfterReset = await page.evaluate(() => !document.querySelector('#cycles wic-summary'));

	await page.evaluate(() => {
		// Moving an actual mirror during template insertion puts it inside the new preparation traversal.
		customElements.define('mirror-preparation-hook', class extends HTMLElement {
			connectedCallback() {
				const mirror = document.querySelector('#main > #main__second-source');
				mirror.setAttribute('force-select', 'true');
				mirror.setAttribute('contributions', 'leak += 8');
				const counter = document.createElement('wic-show');
				counter.setAttribute('expression', 'leak + 10');
				counter.textContent = 'Unprepared counter';
				mirror.append(counter);
				this.movedMirror = mirror;
				this.append(mirror);
			}
		});
	});
	await page.locator('#prepare').click();
	checks.mirrorsSkipPreparation = await page.evaluate(() => {
		const mirror = document.querySelector('#preparation-slot mirror-preparation-hook')?.movedMirror;
		return mirror?.firstElementChild.textContent === 'Updated plain choice' && mirror.getAttribute('contributions') === 'leak += 8' &&
			mirror.querySelector('wic-show')?.textContent === 'Unprepared counter' &&
			document.getElementById('leak-count').textContent === '0';
	});
}

async function checkDiagnostics(messages, checks) {
	for (const message of messages) {
		const [prefix, payload] = message.args();
		report.diagnostics.push({
			type: message.type(), prefix: await prefix?.jsonValue(), text: message.text(),
			...await payload?.evaluate(value => ({
				sourceIsElement: value?.source instanceof Element, id: value?.source?.id, reason: value?.reason,
				attributeName: value?.attributeName, attributeValue: value?.attributeValue,
			})),
		});
	}
	const classify = ({ type, sourceIsElement, id, attributeName, attributeValue, reason = '' }) => {
		if (type !== 'error' || !sourceIsElement) return undefined;
		if (id === 'missing-selector' && attributeName === 'selector' && attributeValue === null) return 'missing';
		if (id === 'invalid-selector' && attributeName === 'selector' && attributeValue === '[') return 'invalid';
		if (/(duplicate|collid|collision)/i.test(reason)) return 'collision';
		if (/cycl/i.test(reason)) return 'cycle';
	};
	const kinds = report.diagnostics.map(classify);
	checks.expectedDiagnostics = ['missing', 'invalid', 'collision', 'cycle'].every(kind => kinds.includes(kind)) &&
		kinds.filter(kind => kind === 'collision').length >= 2 && kinds.every(Boolean);
}

(async () => {
	try {
		const bundle = readFileSync(bundlePath);
		report.bundleHash = hash(bundle);
		routes.set('/wic.min.js', { type: 'application/javascript; charset=utf-8', body: bundle });
		report.browserExecutable = await ensureChrome();
		await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
		const origin = `http://127.0.0.1:${server.address().port}`;
		browser = await chromium.launch({
			executablePath: report.browserExecutable, ignoreDefaultArgs: true, args: launchArgs, timeout: 20000,
		});
		report.browserVersion = browser.version();
		const cdp = await browser.newBrowserCDPSession();
		report.commandLine = (await cdp.send('Browser.getBrowserCommandLine')).arguments;
		await cdp.detach();
		context = await browser.newContext({ serviceWorkers: 'block' });
		const page = await context.newPage();
		const messages = [];
		page.setDefaultTimeout(10000);
		page.on('pageerror', error => report.pageErrors.push(error.message));
		page.on('console', message => {
			if (message.type() === 'error' || message.type() === 'warning') messages.push(message);
		});
		page.on('requestfailed', request => report.failedRequests.push(request.url()));
		await page.route('**/*', route => {
			if (new URL(route.request().url()).origin === origin) return route.continue();
			report.externalRequests.push(route.request().url());
			return route.abort();
		});
		const [response] = await Promise.all([
			page.waitForResponse(`${origin}/wic.min.js`), page.goto(`${origin}/fixture.html`, { waitUntil: 'load' }),
		]);
		report.servedBundleHash = hash(await response.body());
		try {
			const checks = report.behaviorChecks;
			await checkMirrors(page, checks);
			await checkHiddenInstances(page, checks);
			await checkNestedSummaries(page, checks);
			await checkCloneChanges(page, checks);
			await checkCollisionsAndCycles(page, checks);
			await checkResetAndPreparation(page, checks);
		} finally {
			await checkDiagnostics(messages, report.behaviorChecks);
		}
	} catch (error) { report.errors.push(error.stack); }
	finally {
		const closeServer = () => server.listening && new Promise((resolve, reject) => {
			server.close(error => error ? reject(error) : resolve());
		});
		for (const close of [() => context?.close(), () => browser?.close(), closeServer]) {
			try { await close(); } catch (error) { report.errors.push(error.stack); }
		}
		try { report.finalBundleHash = hash(readFileSync(bundlePath)); } catch (error) { report.errors.push(error.stack); }
		report.checks = {
			correctBrowser: report.browserVersion === CHROME_VERSION,
			noExperimentalFlags: Boolean(report.commandLine) && !report.commandLine.some(argument =>
				/^--(enable-features|enable-blink-features|js-flags|enable-experimental)/.test(argument)),
			behavior: Object.values(report.behaviorChecks).every(value => value === true),
			exactUnchangedBundle: Boolean(report.bundleHash) && report.bundleHash === report.servedBundleHash &&
				report.bundleHash === report.finalBundleHash,
			noRuntimeOrHarnessErrors: report.errors.length === 0 && report.pageErrors.length === 0,
			noFailedOrExternalRequests: report.failedRequests.length === 0 && report.externalRequests.length === 0,
		};
		report.passed = Object.values(report.checks).every(Boolean);
		if (!report.passed) process.exitCode = 1;
		writeFileSync(join(outputDirectory, 'report.json'), JSON.stringify(report, null, 2) + '\n');
		printBrowserReport(report);
	}
})();
