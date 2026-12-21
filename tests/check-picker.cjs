const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { chromium } = require('playwright');
const { CHROME_VERSION, ensureChrome } = require('./setup-chrome.cjs');

const fixture = `<!doctype html>
<meta charset="utf-8">
<title>WIC picker check</title>
<link rel="icon" href="data:,">
<style>
  wic-picker { display: block; --menu-gap: 7px }
  wic-picker > wic-picker-options { display: grid !important; gap: var(--menu-gap) }
  wic-picker > div { display: flex !important }
</style>
<script defer src="/wic.min.js"></script>
<template id="roster-player" class="player" selectable force-select="true" contributions="roster_count += 1"
  arguments="position" data-position="position">
  <span class="name"><placeholder for="name">New player</placeholder></span>
</template>
<template id="match-player" selectable arguments="position" data-position="position">
  <label wic-dynamic="id; for" id="@label" for="@badge">Player badge</label>
  <input wic-dynamic="id" id="@badge">
  <wic-show expression="roster_count"></wic-show>
</template>
<template id="lineup" scope arguments="team">
  <lineup-options><replacement for="player">
    <match-player id="@original" contributions="lineup_count += 1" freeze="selected('protect')"
      lock="selected('lock-options')" data-team="team"><arguments position="keeper"></arguments></match-player>
  </replacement></lineup-options>
</template>
<template id="lineup-options"><placeholder for="player"></placeholder></template>
<template id="empty-menu" class="fallback" arguments="team" data-team="team"><empty-message></empty-message></template>
<template id="empty-message"><span class="message">No players</span></template>
<template id="empty-lineup" inherit="empty-lineup-display"></template>
<template id="empty-lineup-display" unwrap>
  <label class="message" for="fallback-input">No players <wic-show expression="7"></wic-show></label>
  <input id="fallback-input">
</template>
<template id="roster-slot"><wic-picker id="roster-picker" selector="#roster > .keeper">None</wic-picker></template>
<template id="private-slot"><wic-picker id="clone-picker" template="lineup" independent>None</wic-picker></template>
<template id="retained-source">
  <retained-player selectable freeze="selected('protect')" contributions="retained_count += 1"></retained-player>
  <retained-player class="passive-option" contributions="retained_count += 10"></retained-player>
</template>
<template id="retained-player"><span>Retained player</span></template>
<template id="retained-slot"><wic-picker id="retained-picker" template="retained-source">None</wic-picker></template>
<template id="linked-private-source" selectable>
  <wic-roll id="linked-private-roll" counter="linkedPickerTotal" min="5" max="6" tallies="pickerHits" link="picker-team">
    <button type="button">Private roll</button>
  </wic-roll>
</template>
<template id="linked-private-slot">
  <wic-picker id="linked-private-picker" template="linked-private-source" independent>None</wic-picker>
</template>
<template id="linked-shared-source" selectable>
  <wic-roll id="linked-shared-roll" counter="linkedPickerTotal" min="7" max="8" tallies="pickerHits" link="picker-team">
    <button type="button">Shared roll</button>
  </wic-roll>
</template>
<template id="linked-shared-slot">
  <wic-picker id="linked-shared-picker" template="linked-shared-source">None</wic-picker>
</template>
<template id="linked-clone-card">
  <wic-roll id="linked-clone-roll" counter="linkedPickerTotal" min="3" max="4" tallies="pickerHits" link="picker-team">
    <button type="button">Clone roll</button>
  </wic-roll>
</template>
<template id="source-card"><span>Source</span><div><div><placeholder for="nested"></placeholder></div></div></template>
<template id="toggle"><span>Toggle</span></template>

<div id="roster">
  <roster-player id="a" class="player keeper" force-select="false">
    <arguments position="keeper"></arguments>
    <replacement for="name">Player A</replacement>
  </roster-player>
  <roster-player id="b" force-select="false"><replacement for="name">Player B</replacement></roster-player>
</div>
<wic-cloner id="add-player" template="roster-player" location="#roster">Add player</wic-cloner>
<wic-cloner-remover id="remove-player" for="add-player">Remove player</wic-cloner-remover>
<wic-picker id="keeper" selector="#roster > .keeper" menu-empty="empty-menu" freeze="selected('freeze')">None</wic-picker>
<wic-picker id="field" selector="#roster > .player" repeatable>None</wic-picker>
<wic-picker data-automatic-picker selector="#roster > .keeper">None</wic-picker>
<toggle id="freeze" selectable></toggle>
<toggle id="protect" selectable></toggle>
<toggle id="lock-options" selectable></toggle>
<wic-show id="roster-count" expression="roster_count"></wic-show>

<wic-picker id="first" template="lineup" selector="match-player" repeatable menu-empty="empty-lineup">None</wic-picker>
<wic-picker id="second" template="lineup" repeatable menu-empty="empty-menu">None</wic-picker>
<wic-picker id="regular" template="lineup">None</wic-picker>
<wic-picker id="private" template="lineup" independent>None</wic-picker>
<wic-summary id="no-generated-options" selector="match-player"></wic-summary>
<div id="clone-location"></div>
<wic-cloner id="add-roster-slot" template="roster-slot" location="#clone-location">Add roster slot</wic-cloner>
<wic-cloner-remover id="remove-roster-slot" for="add-roster-slot">Remove roster slot</wic-cloner-remover>
<wic-cloner id="add-slot" template="private-slot" location="#clone-location">Add slot</wic-cloner>
<wic-cloner-remover id="remove-slot" for="add-slot">Remove slot</wic-cloner-remover>
<wic-show id="lineup-count" expression="lineup_count"></wic-show>
<div id="retained-location"></div>
<wic-cloner id="add-retained" template="retained-slot" location="#retained-location">Add retained slot</wic-cloner>
<wic-cloner-remover id="remove-retained" for="add-retained">Remove retained slot</wic-cloner-remover>
<wic-show id="retained-count" expression="retained_count"></wic-show>
<div id="linked-location"></div>
<wic-cloner id="linked-add-private" template="linked-private-slot" location="#linked-location">
  Add linked private
</wic-cloner>
<wic-cloner-remover id="linked-remove-private" for="linked-add-private">Remove linked private</wic-cloner-remover>
<wic-cloner id="linked-add-shared" template="linked-shared-slot" location="#linked-location">Add linked shared</wic-cloner>
<wic-cloner-remover id="linked-remove-shared" for="linked-add-shared">Remove linked shared</wic-cloner-remover>
<wic-cloner id="linked-add-clone" template="linked-clone-card" location="#linked-location">Add linked clone</wic-cloner>
<wic-cloner-remover id="linked-remove-clone" for="linked-add-clone">Remove linked clone</wic-cloner-remover>
<wic-roll id="linked-picker-trigger" counter="linkedPickerTotal" min="1" max="2" tallies="pickerHits" link="picker-team">
  <button type="button">Linked trigger</button>
</wic-roll>
<wic-show id="linked-picker-totals" expression="linkedPickerTotal + ':' + pickerHits[1] + ':' + pickerHits[3]
  + ':' + pickerHits[5] + ':' + pickerHits[7]"></wic-show>
<wic-reset id="reset">Reset</wic-reset>
<wic-reset id="reset-field-copy" selector="#field__a, #field__a .name">Reset displayed player</wic-reset>
<wic-reset id="reset-field" selector="#field">Reset field slot</wic-reset>
<wic-reset id="reset-keeper-source" selector="#a.selected">Reset selected keeper</wic-reset>
<wic-reset id="reset-first" selector="#first">Reset first slot</wic-reset>
<wic-reset id="reset-second" selector="#second">Reset second slot</wic-reset>

<source-card id="free" force-select="true" contributions="free_count += 1"></source-card>
<wic-show id="free-count" expression="free_count"></wic-show>
<source-card id="mixed-a" force-select="true"><replacement for="nested">
  <wic-picker id="mixed-picker" selector="#mixed-b, #free, #mixed-a">None</wic-picker>
</replacement></source-card>
<source-card id="mixed-b" force-select="true"><replacement for="nested">
  <wic-summary id="mixed-summary" selector="#mixed-a"></wic-summary>
</replacement></source-card>
<source-card id="move-a" force-select="true"></source-card>
<source-card id="move-b" force-select="true"><replacement for="nested">
  <wic-summary id="move-summary" selector="#move-a, #free"></wic-summary>
</replacement></source-card>
<wic-picker id="move-picker" selector="#move-b">None</wic-picker>
<source-card id="peer-a" force-select="true"><replacement for="nested">
  <wic-picker id="peer-first" selector="#peer-b">None</wic-picker>
</replacement></source-card>
<source-card id="peer-b" force-select="true"><replacement for="nested">
  <wic-picker id="peer-second" selector="#peer-a, #free">None</wic-picker>
</replacement></source-card>`;

async function runChecks(page) {
	const menu = id => page.locator(`#${id} > wic-picker-options`);
	const click = async selector => {
		await page.locator(selector).evaluate(element => element.click());
	};
	const pick = id => click(`#${id} > wic-picker-options > :first-child`);
	const text = id => page.locator(`#${id}`).textContent();
	const settled = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
	const count = async (selector, expected) => assert.equal(await page.locator(selector).count(), expected, selector);

	// Empty content, live roster availability, local styles, and selector-only clearing.
	await menu('keeper').waitFor({ state: 'attached' });
	assert.match(await page.locator('[data-automatic-picker]').getAttribute('id'), /^wic-picker_\d+$/);
	assert.equal(await menu('keeper').evaluate(element => getComputedStyle(element).display), 'none');
	await click('#keeper');
	await menu('keeper').locator(':scope > empty-menu.fallback > empty-message > .message').waitFor();
	assert.equal(await menu('keeper').locator('empty-menu').getAttribute('data-team'), '');
	assert.equal(await menu('keeper').evaluate(element => getComputedStyle(element).gap), '7px');
	await click('#a');
	await menu('keeper').locator('#keeper__a').waitFor();
	await count('#keeper > wic-picker-options > empty-menu', 0);
	await page.locator('#a .name').evaluate(element => { element.textContent = 'Updated keeper'; });
	await page.waitForFunction(() => document.querySelector('#keeper__a .name')?.textContent === 'Updated keeper');
	await pick('keeper');
	await page.locator('#keeper > #keeper__a').waitFor();
	assert.equal(await page.locator('#keeper > div').evaluate(element => getComputedStyle(element).display), 'none');
	assert.equal(await text('roster-count'), '1');
	await click('#field');
	await menu('field').locator('#field__a').waitFor();
	await pick('field');
	await click('#keeper > #keeper__a');
	await settled();
	await count('#keeper wic-picker-options #keeper__a', 0);
	await click('#keeper');
	assert.equal(await menu('keeper').evaluate(element => element.hidden), true);
	await click('#freeze');
	await click('#keeper');
	await settled();
	assert.equal(await menu('keeper').evaluate(element => element.hidden), true);
	assert.equal(await page.locator('#keeper').evaluate(element => element.classList.contains('frozen')), true);
	await click('#a');
	await settled();
	await count('#field > #field__a', 0);
	assert.equal(await menu('field').evaluate(element => element.hidden), true);

	// Runtime additions and removals update an open roster menu and any slot holding the removed source.
	await click('#field');
	await click('#add-player');
	await menu('field').locator('roster-player').waitFor();
	assert.equal(await page.locator('#a').getAttribute('data-position'), 'keeper');
	assert.equal(await page.locator('#roster > roster-player:not(#a, #b)').getAttribute('data-position'), '');
	await pick('field');
	await click('#remove-player');
	await settled();
	await count('#field > roster-player', 0);

	// Removing a selector-only picker releases the assignment and keeps the original selected.
	await click('#a');
	await click('#add-roster-slot');
	await click('#roster-picker');
	await pick('roster-picker');
	await page.locator('#roster-picker > #roster-picker__a').waitFor();
	await click('#remove-roster-slot');
	await settled();
	await count('#roster-picker', 0);
	await count('#a.selected', 1);
	assert.equal(await text('roster-count'), '1');
	await click('[data-automatic-picker]');
	await page.locator('[data-automatic-picker] > wic-picker-options > roster-player').waitFor();
	await click('#a');

	// Repeated picks share one original and protect selection while another slot holds it.
	await click('#first');
	const firstOption = menu('first').locator('match-player');
	await firstOption.waitFor();
	assert.equal(await firstOption.getAttribute('data-team'), '');
	assert.equal(await firstOption.getAttribute('data-position'), 'keeper');
	await click('#lock-options');
	await menu('first').locator('.message').waitFor();
	await count('#first wic-picker-options match-player', 0);
	assert.deepEqual(await menu('first').evaluate(element => Array.from(element.children, child => child.localName)), [
		'label', 'input',
	]);
	assert.equal(await menu('first').locator('input').getAttribute('id'), 'first__fallback-input');
	assert.equal(await menu('first').locator('label').getAttribute('for'), 'first__fallback-input');
	assert.equal(await menu('first').locator('wic-show').textContent(), '');
	await click('#lock-options');
	await firstOption.waitFor();
	await count('#first wic-picker-options .message', 0);
	const labelTarget = await firstOption.locator('label').getAttribute('for');
	assert.equal(await firstOption.locator('input').getAttribute('id'), labelTarget);
	await click('#a');
	await page.waitForFunction(() => document.querySelector('#first match-player wic-show')?.textContent === '1');
	await click('#a');
	await pick('first');
	await click('#second');
	await pick('second');
	assert.equal(await text('lineup-count'), '1');
	await count('#no-generated-options match-player', 0);
	await click('#first');
	await menu('first').locator('match-player').waitFor();
	assert.equal(await text('lineup-count'), '1');
	await click('#first');
	await click('#second');
	await menu('second').locator('match-player').waitFor();
	assert.equal(await text('lineup-count'), '0');
	await click('#second');

	// Clearing a non-repeatable slot attempts deselection even when a repeatable slot also holds the original.
	await click('#regular');
	await pick('regular');
	await click('#first');
	await pick('first');
	await click('#regular');
	await settled();
	await count('#first > match-player', 0);
	assert.equal(await menu('first').evaluate(element => element.hidden), true);
	assert.equal(await text('lineup-count'), '0');
	await pick('regular');
	await click('#protect');
	await click('#regular');
	await settled();
	assert.equal(await text('lineup-count'), '1');
	assert.equal(await menu('regular').evaluate(element => element.hidden), false);
	await count('#regular wic-picker-options match-player', 0);
	await click('#protect');

	// Independent expansions have their own contributions and are disposed with the picker that owns them.
	await click('#private');
	await pick('private');
	await click('#add-slot');
	await click('#clone-picker');
	await pick('clone-picker');
	assert.equal(await text('lineup-count'), '3');
	await click('#remove-slot');
	await settled();
	assert.equal(await text('lineup-count'), '2');

	// Removing a shared picker deselects an unprotected original.
	await click('#add-retained');
	await click('#retained-picker');
	await menu('retained-picker').locator('retained-player').waitFor();
	await count('#retained-picker wic-picker-options > retained-player', 1);
	await count('#retained-picker wic-picker-options > .passive-option', 0);
	await pick('retained-picker');
	assert.equal(await text('retained-count'), '1');
	await click('#remove-retained');
	assert.equal(await text('retained-count'), '0');

	// Removing the last picker preserves a shared expansion and the selection of a protected original.
	await click('#add-retained');
	await click('#retained-picker');
	await pick('retained-picker');
	await click('#protect');
	await click('#remove-retained');
	assert.equal(await text('retained-count'), '1');
	await click('#add-retained');
	await click('#retained-picker');
	await settled();
	await count('#retained-picker wic-picker-options retained-player', 0);
	assert.equal(await text('retained-count'), '1');
	await click('#reset');
	await settled();
	assert.equal(await text('lineup-count'), '0');
	assert.equal(await text('roster-count'), '0');
	assert.equal(await text('retained-count'), '0');
	await count('#private > match-player', 0);

	// A bounded reset ignores display copies and releases only the matched slot's assignment.
	await click('#a');
	await click('#keeper');
	await pick('keeper');
	await click('#field');
	await pick('field');
	await click('#freeze');
	await page.locator('#field > #field__a .name').waitFor();
	await click('#reset-field-copy');
	await settled();
	await count('#field > #field__a', 1);
	await count('#a.selected', 1);
	await click('#reset-field');
	await settled();
	await count('#field > #field__a', 0);
	await count('#field > div:not([hidden])', 1);
	await count('#field > wic-picker-options[hidden]', 1);
	await count('#keeper.frozen > #keeper__a', 1);
	await count('#a.selected', 1);
	assert.equal(await text('roster-count'), '1');

	// Resetting the selected source clears its assignment even in an unmatched frozen picker.
	await click('#reset-keeper-source');
	await settled();
	await count('#keeper > #keeper__a', 0);
	await count('#keeper.frozen > wic-picker-options[hidden]', 1);
	await count('#a.selected', 0);
	assert.equal(await text('roster-count'), '0');

	// Repeated template picks contribute once until the last slot releases the shared instance.
	await click('#first');
	await pick('first');
	await click('#second');
	await pick('second');
	assert.equal(await text('lineup-count'), '1');
	await click('#reset-first');
	await settled();
	await count('#first > match-player', 0);
	await count('#first > wic-picker-options[hidden]', 1);
	await count('#second > match-player', 1);
	assert.equal(await text('lineup-count'), '1');
	await click('#first');
	await click('#reset-second');
	await settled();
	await count('#second > match-player', 0);
	await count('#second > wic-picker-options[hidden]', 1);
	await count('#first > wic-picker-options:not([hidden]) > match-player', 1);
	assert.equal(await text('lineup-count'), '0');
	await click('#reset-first');
	await settled();
	await count('#first > wic-picker-options[hidden]', 1);

	// A protected template source stays selected after the reset clears its slot and closes the menu.
	await click('#second');
	await pick('second');
	await click('#protect');
	await click('#reset-second');
	await settled();
	await count('#second > match-player', 0);
	await count('#second > wic-picker-options[hidden]', 1);
	assert.equal(await text('lineup-count'), '1');

	// Ancestor matches and indirect picker cycles suppress just the affected copy.
	assert.equal(await text('free-count'), '1');
	await click('#mixed-picker');
	await menu('mixed-picker').locator('#mixed-picker__free').waitFor();
	await count('#mixed-picker wic-picker-options source-card', 1);
	await count('#mixed-summary > #mixed-summary__mixed-a', 1);
	await click('#peer-first');
	await pick('peer-first');
	await click('#peer-second');
	await menu('peer-second').locator('#peer-second__free').waitFor();
	await count('#peer-second wic-picker-options source-card', 1);
	await count('#peer-first > #peer-first__peer-b', 1);

	// Moving a picker into a summary source can make the summary's next copy close a mixed cycle.
	await click('#move-picker');
	await pick('move-picker');
	await page.evaluate(() => document.querySelector('#move-a').append(document.querySelector('#move-picker')));
	await settled();
	await count('#move-summary > #move-summary__move-a', 0);
	await count('#move-summary > #move-summary__free', 1);
	await count('#move-picker > #move-picker__move-b', 1);
	await page.evaluate(() => document.body.append(document.querySelector('#move-picker')));
	await settled();
	await count('#move-summary > #move-summary__move-a', 1);

	// Linked wic-roll elements include detached picker originals and later clones, never their displayed copies.
	const linked = await page.evaluate(async () => {
		const original = crypto.getRandomValues;
		let draws = 0;
		crypto.getRandomValues = words => {
			draws++;
			words[0] = 0;
			words[1] = 0;
			return words;
		};
		const click = async selector => {
			const element = document.querySelector(selector);
			if (!element) throw new Error(`Missing linked picker fixture: ${selector}`);
			element.click();
			await new Promise(resolve => requestAnimationFrame(resolve));
		};
		const snapshot = () => [document.getElementById('linked-picker-totals').textContent, draws];
		try {
			const snapshots = [];
			await click('#linked-picker-trigger button');
			snapshots.push(snapshot());
			for (const selector of ['#linked-add-clone', '#linked-add-private', '#linked-add-shared']) await click(selector);
			const detached = !document.getElementById('linked-private-roll') && !document.getElementById('linked-shared-roll');
			await click('#linked-private-picker');
			await click('#linked-private-picker > wic-picker-options wic-roll');
			const displayed = Boolean(document.querySelector('#linked-private-picker > linked-private-source wic-roll'));
			snapshots.push(snapshot());
			for (const selector of [
				'#linked-picker-trigger button', '#linked-remove-clone', '#linked-picker-trigger button',
				'#linked-remove-private', '#linked-picker-trigger button', '#linked-remove-shared',
				'#linked-picker-trigger button', '#linked-add-shared', '#linked-picker-trigger button',
			]) {
				await click(selector);
				snapshots.push(snapshot());
			}
			return { detached, displayed, snapshots };
		} finally {
			crypto.getRandomValues = original;
		}
	});
	assert.equal(linked.detached, true);
	assert.equal(linked.displayed, true);
	assert.deepEqual(linked.snapshots, [
		['1:1:0:0:0', 1], ['1:1:0:0:0', 1], ['16:2:1:1:1', 5], ['13:2:0:1:1', 5],
		['13:3:0:2:2', 8], ['8:3:0:0:2', 8], ['8:4:0:0:3', 10], ['8:4:0:0:3', 10],
		['8:5:0:0:4', 12], ['8:5:0:0:4', 12], ['8:6:0:0:5', 14],
	]);
}

(async () => {
	let browser;
	const bundle = readFileSync(join(__dirname, '..', 'dist', 'wic.min.js'));
	const server = createServer((request, response) => {
		if (request.url === '/wic.min.js') {
			response.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' }).end(bundle);
		} else {
			response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(fixture);
		}
	});
	try {
		const executablePath = await ensureChrome();
		await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
		browser = await chromium.launch({
			executablePath, ignoreDefaultArgs: true, args: [
				'--headless', '--no-sandbox', '--enable-automation', '--remote-debugging-pipe',
				'--no-first-run', '--no-default-browser-check', '--disable-dev-shm-usage',
			],
		});
		assert.equal(browser.version(), CHROME_VERSION);
		const page = await browser.newPage();
		page.setDefaultTimeout(5000);
		const errors = [];
		page.on('pageerror', error => errors.push(error.message));
		const cycleDiagnostics = [];
		page.on('console', message => {
			if (message.type() === 'error' && /Recursive display copy/.test(message.text())) {
				cycleDiagnostics.push(message.text());
			}
		});
		await page.goto(`http://127.0.0.1:${server.address().port}/`);
		await runChecks(page);
		assert.deepEqual(errors, []);
		assert.equal(cycleDiagnostics.length, 3);
		console.log(JSON.stringify({ passed: true, browserVersion: browser.version() }));
	} catch (error) {
		console.error(error.stack);
		process.exitCode = 1;
	} finally {
		await browser?.close();
		if (server.listening) await new Promise(resolve => server.close(resolve));
	}
})();
