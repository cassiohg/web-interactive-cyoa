import type { Page, ConsoleMessage } from 'playwright';
import { expect, test } from 'bun:test';
import { browserFixture, monitor, hash, compare } from '../fixtures/browser';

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

const suite = browserFixture();
const { routes, expectedHash } = suite;
routes.set('/fixture.html', { type: 'text/html; charset=utf-8', body: fixture });
routes.set('/choice.css', { type: 'text/css; charset=utf-8', body: '.swatch { background-color: rgb(4, 5, 6) }' });

async function checkMirrors(page: Page) {
	await page.waitForFunction(() => document.querySelector('#main > #main__first-source'));
	const authored = await page.evaluateHandle(() => Array.from(document.getElementById('main')!.childNodes)
		.filter(node => node.nodeType !== Node.ELEMENT_NODE || !(node as Element).id?.startsWith('main__')));
	for (const [label, actual, expected] of await page.evaluate(() => {
		const byId = (id: string) => document.getElementById(id);
		const attr = (id: string, name: string) => byId(id)?.getAttribute(name);
		const mirror = byId('main__first-source');
		const second = byId('main__second-source');
		const main = byId('main');
		const automatic = document.querySelector('[data-automatic-summary]');
		return [
			['directChildrenInSourceOrder',
				[...main!.children].map(element => element.id).join(' '), 'authored-heading authored-choice main__first-source main__second-source'],
			['directChildrenInSourceOrder main.firstChild.textContent', main!.firstChild!.textContent, 'Authored text'],
			['directChildrenInSourceOrder main.childNodes[1].nodeType', main!.childNodes[1]!.nodeType, Node.COMMENT_NODE],
			['directChildrenInSourceOrder', main!.childNodes[1]!.textContent, ' Authored comment '],
			['directChildrenInSourceOrder', Boolean(mirror!.querySelector('#main__child-source')), true],
			['mirror.hidden', mirror!.hidden, true],
			['initialVisibility', getComputedStyle(mirror!).display, 'none'],
			['initialVisibility', getComputedStyle(byId('first-source')!).display, 'block'],
			['initialVisibility second?.hidden', !second?.hidden, true],
			['initialVisibility', !Boolean(second?.classList.contains('forceSelected')), true],
			["initialVisibility", !Boolean(second?.classList.contains('selected')), true],
			['automaticSummaryId', Boolean(/^wic_summary_\d+$/.test(automatic!.id)), true],
			['automaticSummaryId', automatic!.firstElementChild?.id, `${automatic!.id}__second-source`],
			['invalidSummariesPreserveAuthoredContent', Boolean(['missing-selector', 'invalid-selector'].every(id =>
				byId(id)!.children.length === 1 && byId(id)!.firstElementChild!.localName === 'p')), true],
			["htmlReferences", attr('main__choice-label', 'for'), 'main__quantity'],
			["htmlReferences", attr('main__quantity', 'form'), 'main__choice-form'],
			["htmlReferences", attr('main__quantity', 'list'), 'main__amounts'],
			["htmlReferences", attr('main__choice-output', 'for'), 'main__quantity outside-input'],
			["ariaReferences", attr('main__quantity', 'aria-labelledby'), 'main__choice-label outside-label'],
			["ariaReferences", attr('main__quantity', 'aria-describedby'), 'main__tip outside-tip'],
			['fragmentReferences: main__choice-link',
				(byId('main__choice-link') as HTMLAnchorElement)?.hash, '#main__quantity'],
			['fragmentReferences: main__same-document-link',
				(byId('main__same-document-link') as HTMLAnchorElement)?.hash, '#main__quantity'],
			['fragmentReferences: main__outside-link',
				(byId('main__outside-link') as HTMLAnchorElement)?.hash, '#outside-input'],
			['fragmentReferences: main__style-link', (byId('main__style-link') as HTMLAnchorElement)?.hash, '#source-style'],
			['svgReferences',
				byId('main__shape-use')?.getAttributeNS('http://www.w3.org/1999/xlink', 'href'), '#main__shape'],
			['svgReferences', Boolean(/url\(["']?#main__outline["']?\)/.test(attr('main__painted', 'clip-path')!)), true],
			['svgReferences', Boolean(attr('main__painted', 'style')?.includes('#main__paint%3Ashade')), true],
			['svgReferences', Boolean(attr('main__painted', 'style')?.includes('#outside-paint')), true],
			["stylesheetElementsOmitted", !Boolean(mirror!.querySelector('style, link')), true],
			["stylesheetElementsOmitted", Boolean(byId('source-style')), true],
			["stylesheetElementsOmitted", Boolean(byId('source-sheet')), true],
		] as const;
	})) compare(label, actual, expected);
	await page.locator('#child-toggle').click();
	await page.waitForFunction(() => document.querySelector('#main__child-source.selected'));
	expect(await page.evaluate(() => document.getElementById('main__first-source')!.hidden), 'selectedChildDoesNotRevealParent').toBeTruthy();
	await page.locator('#parent-toggle').click();
	await page.waitForFunction(() => !document.getElementById('main__first-source')?.hidden &&
		document.getElementById('main__local-counter')?.textContent === '1');
	for (const [label, actual, expected] of await page.evaluate(() => {
		const mirror = document.getElementById('main__first-source');
		const tip = document.getElementById('main__tip');
		const inlineApplies = getComputedStyle(tip!).color === 'rgb(1, 2, 3)';
		const linkApplies = getComputedStyle(tip!).backgroundColor === 'rgb(4, 5, 6)';
		document.querySelector<HTMLStyleElement>('#live-styles')!.sheet!.insertRule('pick-choice .swatch { color: rgb(7, 8, 9) }');
		return [
			["styleCascade getComputedStyle(mirror).display", getComputedStyle(mirror!).display, 'block'],
			["styleCascade mirror.hasAttribute('style')", Boolean(mirror!.hasAttribute('style')), false],
			["styleCascade inlineApplies", Boolean(inlineApplies), true],
			["styleCascade linkApplies", Boolean(linkApplies), true],
			["styleCascade getComputedStyle(tip).color", getComputedStyle(tip!).color, 'rgb(7, 8, 9)'],
		] as const;
	})) compare(label, actual, expected);
	await page.evaluate(() => {
		document.getElementById('main__parent-toggle')!.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
	});
	for (const [label, actual, expected] of await page.evaluate(() => {
		return [
			["mirrorClicksIgnored ('owner-count').textContent", document.getElementById('owner-count')!.textContent, '0'],
		] as const;
	})) compare(label, actual, expected);
	await page.locator('#authored-heading').click();
	await page.waitForFunction(() => document.getElementById('owner-count')!.textContent === '1');

	const automaticId = await page.evaluate(() => {
		const byId = (id: string) => document.getElementById(id);
		const source = byId('first-source');
		source!.hidden = true;
		source!.classList.add('frozen', 'forceSelected', 'locked', 'unselectable');
		source!.dataset.changed = 'yes';
		byId('tip')!.firstChild!.textContent = 'Updated tip';
		byId('quantity')!.id = 'changed-quantity';
		(byId('choice-label') as HTMLLabelElement).htmlFor = 'changed-quantity';
		const appended = document.createElement('span');
		appended.id = 'new-content';
		appended.textContent = 'New content';
		source!.append(appended);
		byId('style-link')!.remove();
		const automatic = document.querySelector('[data-automatic-summary]');
		const id = automatic!.id;
		automatic!.id = 'edited-summary-id';
		byId('second-source')!.firstElementChild!.textContent = 'Updated plain choice';
		return id;
	});
	await page.waitForFunction(() => document.getElementById('main__new-content')?.textContent === 'New content');
	for (const [label, actual, expected] of await page.evaluate(automaticId => {
		const byId = (id: string) => document.getElementById(id);
		const mirror = byId('main__first-source');
		return [
			['liveDomUpdates mirror.dataset.changed', mirror!.dataset.changed, 'yes'],
			["liveDomUpdates", byId('main__tip')!.textContent, 'Updated tip'],
			['liveDomUpdates', (byId('main__choice-label') as HTMLLabelElement).htmlFor, 'main__changed-quantity'],
			["liveDomUpdates", Boolean(byId('main__changed-quantity')), true],
			["liveDomUpdates byId('main__quantity')", !Boolean(byId('main__quantity')), true],
			["liveDomUpdates byId('main__style-link')", !Boolean(byId('main__style-link')), true],
			['mirror.hidden', !mirror!.hidden, true],
			["rootStateOmitted", Boolean(mirror!.classList.contains('paint')), true],
			['rootStateOmitted',
				Boolean(['selected', 'frozen', 'forceSelected', 'locked', 'unselectable'].every(name => !mirror!.classList.contains(name))), true],
			['mirrorUsesSavedSummaryId', byId(`${automaticId}__second-source`)?.textContent, 'Updated plain choice'],
			["mirrorUsesSavedSummaryId", !Boolean(byId('edited-summary-id__second-source')), true],
		] as const;
	}, automaticId)) {
		compare(label, actual, expected);
	}
	await page.evaluate(() => {
		const source = document.getElementById('first-source');
		source!.hidden = false;
		source!.classList.remove('frozen', 'forceSelected', 'locked', 'unselectable');
	});

	expect(await authored.evaluate(nodes => nodes.every((node, index) =>
		document.getElementById('main')!.childNodes[index] === node)), 'authoredNodesKept').toBeTruthy();
}

async function checkHiddenInstances(page: Page) {
	const mirrorId = 'hidden-source-summary__inline-hidden';
	const mirror = await page.evaluateHandle(id => document.getElementById(id), mirrorId);
	for (const [label, actual, expected] of await page.evaluate(id => {
		const inline = document.getElementById('inline-hidden');
		const stylesheet = document.getElementById('stylesheet-hidden');
		const copy = document.getElementById(id);
		return [
			['instanceHideOverridesDisplay', Boolean([inline, stylesheet].every(element =>
				element!.hidden && getComputedStyle(element!).display === 'none')), true],
			['copy.hidden', !copy!.hidden, true],
			['selectedMirrorIgnoresSourceHide', getComputedStyle(copy!).display, 'grid'],
			["selectedMirrorIgnoresSourceHide copy.getAttribute('style')",
				copy!.getAttribute('style'), 'display: grid !important; gap: 2px'],
		] as const;
	}, mirrorId)) {
		compare(label, actual, expected);
	}
	await page.locator('#hide-gate').click();
	for (const [label, actual, expected] of await mirror.evaluate(copy => {
		const inline = document.getElementById('inline-hidden');
		const stylesheet = document.getElementById('stylesheet-hidden');
		return [
			['inline.hidden', inline!.hidden, false],
			["instanceDisplayRestored getComputedStyle(inline).display", getComputedStyle(inline!).display, 'grid'],
			['inline style after reveal', inline!.getAttribute('style'), 'display: grid !important; gap: 2px'],
			['stylesheet.hidden', stylesheet!.hidden, false],
			['stylesheet display after reveal', getComputedStyle(stylesheet!).display, 'block'],
			["instanceDisplayRestored stylesheet.hasAttribute('style')", Boolean(stylesheet!.hasAttribute('style')), false],
			['instanceDisplayRestored', copy === document.getElementById(copy!.id), true],
		] as const;
	})) compare(label, actual, expected);
	await page.locator('#hide-gate').click();
	await page.locator('#inline-hidden').evaluate(source => source.style.setProperty('gap', '4px'));
	await page.waitForFunction(id => document.getElementById(id)?.style.gap === '4px', mirrorId);
	await page.locator('#hide-gate').click();
	for (const [label, actual, expected] of await page.evaluate(id => {
		const inline = document.getElementById('inline-hidden');
		const copy = document.getElementById(id);
		return [
			["hiddenInstanceStyleEditsPreserved inline.style.display", inline!.style.display, 'grid'],
			['edited display priority', inline!.style.getPropertyPriority('display'), 'important'],
			["hiddenInstanceStyleEditsPreserved inline.style.gap", inline!.style.gap, '4px'],
			['copy.hidden', copy!.hidden, false],
			["hiddenInstanceStyleEditsPreserved getComputedStyle(copy).display", getComputedStyle(copy!).display, 'grid'],
		] as const;
	}, mirrorId)) {
		compare(label, actual, expected);
	}
	await mirror.dispose();
}

async function checkNestedSummaries(page: Page) {
	const nestedMirrorId = 'nested-final__included-summary__leaf-source';
	await page.waitForFunction(id => document.getElementById(id), nestedMirrorId);
	const leafMirror = await page.evaluateHandle(() => document.getElementById('included-summary__leaf-source'));
	for (const [label, actual, expected] of await page.evaluate(id => {
		const byId = (value: string) => document.getElementById(value);
		const leaf = byId('included-summary__leaf-source');
		const nestedLeaf = byId(id);
		return [
			['included heading', byId('nested-final__included-heading')?.textContent, 'Nested summary'],
			["nestedSummaryIncluded leaf?.hidden", Boolean(leaf?.hidden), true],
			['leaf.display', (leaf ? getComputedStyle(leaf).display : null), 'none'],
			["nestedSummaryIncluded nestedLeaf?.hidden", Boolean(nestedLeaf?.hidden), true],
			['nestedLeaf.display', (nestedLeaf ? getComputedStyle(nestedLeaf).display : null), 'none'],
			['nested anchor fragment',
				(byId('nested-final__included-summary__leaf-link') as HTMLAnchorElement)?.hash, '#nested-final__included-summary__leaf-text'],
		] as const;
	}, nestedMirrorId)) {
		compare(label, actual, expected);
	}
	await page.locator('#leaf-toggle').click();
	await page.waitForFunction(id => !document.getElementById(id)?.hidden, nestedMirrorId);
	for (const [label, actual, expected] of await leafMirror.evaluate((mirror) => {
		return [
			['visibilityChangeKeepsMirrorRoot', mirror === document.getElementById('included-summary__leaf-source'), true],
			['mirror.hidden', mirror!.hidden, false],
			['preserved leaf marker', Boolean(mirror!.classList.contains('leaf-marker')), true],
			['selection class removed', Boolean(mirror!.classList.contains('selected')), false],
		] as const;
	})) compare(label, actual, expected);
	expect(await leafMirror.evaluate((mirror, id) => {
		const style = document.getElementById('leaf-source')!.getAttribute('style');
		return [mirror, document.getElementById(id)].every(leaf =>
			leaf!.getAttribute('style') === style && getComputedStyle(leaf!).display === 'grid');
	}, nestedMirrorId), 'selectedMirrorsRestoreInlineDisplay').toBeTruthy();
	await page.evaluate(() => { document.getElementById('leaf-text')!.textContent = 'Updated leaf'; });
	await page.waitForFunction(id => !document.getElementById(id)?.hidden &&
		document.getElementById('nested-final__included-summary__leaf-text')?.textContent === 'Updated leaf', nestedMirrorId);

}

async function checkCloneChanges(page: Page) {
	for (let count = 1; count <= 2; count++) {
		await page.locator('#add').click();
		await page.waitForFunction(count => document.querySelectorAll('#main > runtime-choice').length === count, count);
	}
	await page.locator('#add-child').click();
	await page.waitForFunction(() => document.querySelector('#main__first-source #main__child-slot > runtime-choice'));
	for (const [label, actual, expected] of await page.evaluate(() => {
		const sources = [...document.querySelectorAll('#runtime-slot > runtime-choice')];
		const ids = [...document.querySelectorAll('#main > runtime-choice, #main > pick-choice, #main > #main__second-source')]
			.map(mirror => mirror.id);
		const childClone = document.querySelector('#child-slot > runtime-choice');
		const childMirror = document.querySelector('#main__child-slot > runtime-choice');
		return [
			['outermost clone order',
				ids.join(' '), [...sources.map(source => `main__${source.id}`), 'main__first-source', 'main__second-source'].join(' ')],
			["cloneSourceOrderAndOutermostFiltering childMirror.id", childMirror!.id, `main__${childClone!.id}`],
			['nested clone visibility', Boolean((childMirror as HTMLElement).hidden), false],
		] as const;
	})) compare(label, actual, expected);
	const [removed, retained] = await page.locator('#runtime-slot > runtime-choice').evaluateAll(clones => clones.map(clone => clone.id));
	await page.locator('#remove').click();
	await page.waitForFunction(id => !document.getElementById(id!) && !document.getElementById(`main__${id}`), removed);
	expect(await page.evaluate(id =>
		Boolean(document.getElementById(id!) && document.getElementById(`main__${id}`)), retained), 'removerRemovesCorrespondingMirror').toBeTruthy();
}

async function checkCollisionsAndCycles(page: Page) {
	for (const [label, actual, expected] of await page.evaluate(() => {
		return [
			['self summary exists', Boolean(document.querySelector('#self-source #self-cycle')), true],
			['ancestor excluded',
				Boolean(document.querySelector('#self-cycle > #self-cycle__self-source')), false],
		] as const;
	})) compare(label, actual, expected);
	for (const [label, actual, expected] of await page.evaluate(() => {
		return [
			['collision source count',
				document.querySelectorAll('#collision > collision-choice').length, 1],
			['unaffected mirror exists',
				Boolean(document.querySelector('#collision > #collision__updating-source')), true],
			['blocked ID count',
				document.querySelectorAll('#collision__blocked-source').length, 1],
		] as const;
	})) compare(label, actual, expected);
	await page.evaluate(() => { document.querySelector('#updating-source [data-collision-content]')!.id = 'new-conflict'; });
	await page.waitForFunction(() => !document.getElementById('collision__updating-source'));
	for (const [label, actual, expected] of await page.evaluate(() => {
		return [
			['edited ID count', document.querySelectorAll('#collision__new-conflict').length, 1],
			['source survives collision', Boolean(document.getElementById('updating-source')), true],
		] as const;
	})) compare(label, actual, expected);

	expect(await page.evaluate(() => Boolean(document.getElementById('cycles__cycle-inner-first'))), 'summaryAppearsBeforeCycle').toBeTruthy();
	await page.locator('#add-cycle').click();
	await page.waitForFunction(() => document.querySelector('#cycles > cycle-second-choice') &&
		document.getElementById('cycles__cycle-source') && !document.querySelector('#cycles wic-summary'));
	for (const [label, actual, expected] of await page.evaluate(() => {
		return [
			['cycle sources retained',
				Boolean(document.getElementById('cycle-inner-first') && document.getElementById('cycle-inner-second')), true],
			['cycle mirrors retained',
				Boolean(document.querySelector('#cycle-inner-first > cycle-second-choice') &&
					document.querySelector('#cycle-inner-second > cycle-first-choice')), true],
			['recursive summaries omitted',
				Boolean(document.querySelector('#cycle-inner-first wic-summary, #cycle-inner-second wic-summary')), false],
		] as const;
	})) compare(label, actual, expected);
	await page.locator('#remove-cycle').click();
	await page.evaluate(() => { document.querySelector('#cycle-source [data-cycle-text]')!.textContent = 'Cycle removed'; });
	await page.waitForFunction(() => document.querySelector('#cycles__cycle-source [data-cycle-text]')?.textContent === 'Cycle removed' &&
		!document.querySelector('#cycles > cycle-second-choice'));
	expect(await page.evaluate(() => !document.querySelector('#cycles wic-summary')), 'cycleExclusionPersistsAfterRemoval').toBeTruthy();
}

async function checkResetAndPreparation(page: Page) {
	for (const [label, actual, expected] of await page.evaluate(() => {
		document.getElementById('reset')!.click();
		const first = document.getElementById('main__first-source');
		const nestedLeaf = document.getElementById('nested-final__included-summary__leaf-source');
		return [
			["resetRefreshesSurvivingMirrorsAndRemovesClones first?.hidden", Boolean(first?.hidden), true],
			['first source display after reset', (first ? getComputedStyle(first).display : null), 'none'],
			['local counter after reset',
				document.getElementById('main__local-counter')?.textContent, '0'],
			["resetRefreshesSurvivingMirrorsAndRemovesClones nestedLeaf?.hidden", Boolean(nestedLeaf?.hidden), true],
			['leaf display after reset', (nestedLeaf ? getComputedStyle(nestedLeaf).display : null), 'none'],
			['clone removal on reset',
				Boolean(document.querySelector('#main runtime-choice, #runtime-slot runtime-choice, #child-slot runtime-choice')), false],
			['second source visibility after reset',
				Boolean(document.getElementById('main__second-source')!.hidden), false],
			['owner count after reset',
				document.getElementById('owner-count')!.textContent, '0'],
		] as const;
	})) compare(label, actual, expected);
	await page.evaluate(() => { document.querySelector('#cycle-source [data-cycle-text]')!.textContent = 'After reset'; });
	await page.waitForFunction(() => document.querySelector('#cycles__cycle-source [data-cycle-text]')?.textContent === 'After reset');
	expect(await page.evaluate(() => !document.querySelector('#cycles wic-summary')), 'cycleExclusionPersistsAfterReset').toBeTruthy();

	await page.evaluate(() => {
		// Moving an actual mirror during template insertion puts it inside the new preparation traversal.
		customElements.define('mirror-preparation-hook', class extends HTMLElement {
			movedMirror?: Element;
			connectedCallback() {
				const mirror = document.querySelector('#main > #main__second-source');
				mirror!.setAttribute('force-select', 'true');
				mirror!.setAttribute('contributions', 'leak += 8');
				const counter = document.createElement('wic-show');
				counter.setAttribute('expression', 'leak + 10');
				counter.textContent = 'Unprepared counter';
				mirror!.append(counter);
				this.movedMirror = mirror!;
				this.append(mirror!);
			}
		});
	});
	await page.locator('#prepare').click();
	for (const [label, actual, expected] of await page.evaluate(() => {
		const mirror = document.querySelector<HTMLElement & { movedMirror: Element }>('#preparation-slot mirror-preparation-hook')?.movedMirror;
		return [
			['moved mirror title', mirror?.firstElementChild?.textContent, 'Updated plain choice'],
			['unprepared contributions', mirror?.getAttribute('contributions'), 'leak += 8'],
			['unprepared counter', mirror?.querySelector('wic-show')?.textContent, 'Unprepared counter'],
			["mirrorsSkipPreparation ('leak-count').textContent", document.getElementById('leak-count')!.textContent, '0'],
		] as const;
	})) compare(label, actual, expected);
}

async function checkDiagnostics(messages: ConsoleMessage[]) {
	interface Diagnostic {
		prefix: unknown;
		type: string;
		sourceIsElement?: boolean;
		id?: string;
		attributeName?: string;
		attributeValue?: string | null;
		reason?: string;
		text: string;
	}
	const diagnostics: Diagnostic[] = [];
	for (const message of messages) {
		const [prefix, payload] = message.args();
		diagnostics.push({
			type: message.type(), prefix: await prefix?.jsonValue(), text: message.text(),
			...await payload?.evaluate(value => ({
				sourceIsElement: value?.source instanceof Element, id: value?.source?.id, reason: value?.reason,
				attributeName: value?.attributeName, attributeValue: value?.attributeValue,
			})),
		});
	}
	const classify = ({ type, sourceIsElement, id, attributeName, attributeValue, reason = '' }: Diagnostic) => {
		if (type !== 'error' || !sourceIsElement) return undefined;
		if (id === 'missing-selector' && attributeName === 'selector' && attributeValue === null) return 'missing';
		if (id === 'invalid-selector' && attributeName === 'selector' && attributeValue === '[') return 'invalid';
		if (/(duplicate|collid|collision)/i.test(reason)) return 'collision';
		if (/cycl/i.test(reason)) return 'cycle';
	};
	const kinds: (string | undefined)[] = diagnostics.map(classify);
	for (const kind of ['missing', 'invalid', 'collision', 'cycle']) {
		const count = kinds.filter(value => value === kind).length;
		expect(count, kind + ' diagnostics').toBeGreaterThanOrEqual(kind === 'collision' ? 2 : 1);
	}
	const unexpected = diagnostics.find((_, index) => !kinds[index]);
	expect(unexpected?.text.slice(0, 240), 'unexpected diagnostic').toBeUndefined();
}

test('summary mirrors, visibility, recursion, cloning and reset', async () => {
	const { browser, origin } = suite;
	const context = await browser.newContext({ serviceWorkers: 'block' });
	try {
		const page = await context.newPage();
		const errors = await monitor(page, origin);

		const messages: ConsoleMessage[] = [];
		page.on('console', message => {
			if (message.type() === 'error' || message.type() === 'warning') messages.push(message);
		});
		const [response] = await Promise.all([
			page.waitForResponse(`${origin}/wic.min.js`), page.goto(`${origin}/fixture.html`, { waitUntil: 'load' }),
		]);
		expect(hash(await response.body()), 'served bundle').toBe(expectedHash);
		await checkMirrors(page);
		await checkHiddenInstances(page);
		await checkNestedSummaries(page);
		await checkCloneChanges(page);
		await checkCollisionsAndCycles(page);
		await checkResetAndPreparation(page);
		await checkDiagnostics(messages);
		expect(errors[0]).toBeUndefined();
	} finally {
		await context.close();
	}
}, 90000);
