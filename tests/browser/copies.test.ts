import type { ConsoleMessage } from 'playwright';
import { expect, test } from 'bun:test';
import { browserFixture, compare, hash, monitor } from '../fixtures/browser';

interface Diagnostic {
	type: string;
	prefix: unknown;
	id?: string;
	attributeName?: string;
	reason?: string;
	details?: { chain?: string[]; id?: string; attribute?: string };
	offendingPart?: string;
}

const suite = browserFixture();
const { routes, expectedHash } = suite;
function fixture(keep: boolean, receiverFirst: boolean) {
	const red = `
<section id="red" scope>
	<my-choice id="@choice" hide="{@gate:hide} && @wood &lt; 1"></my-choice>
	<wic-show id="@price" expression="@base + 2"></wic-show>
</section>`;
	const blue = `
<section id="blue" scope>
	<my-choice id="@choice" hide="{_red_choice:HIDE}">
		<replacement for="body">
			<section scope id="@panel" wic-dynamic="id"><a href="#@gate" wic-dynamic="href">Link</a></section>
		</replacement>
	</my-choice>
	<my-choice id="@gate" hide="@gold &lt; 1"></my-choice>
	<my-choice id="@credit" force-select="true" contributions="@base += 3"></my-choice>
	<wic-show id="@total" expression="2 * {_red_price:expression}"></wic-show>
</section>`;
	const rope = `
<template id="base-choice" arguments="price" selectable="gold >= price" hide="soldOut"></template>
<template id="half-price" inherit="base-choice" arguments="price" data-original-price="price">
	<arguments price="price / 2"></arguments>
</template>
<half-price id="rope"><arguments price="10"></arguments></half-price>`;
	const ropeCopies = `
<my-choice id="copy-template-hide" hide="{half-price:hide}"></my-choice>
<wic-show id="copy-template-selectable" expression="{half-price:selectable}"></wic-show>
<wic-show id="copy-rope-selectable" expression="{rope:selectable}"></wic-show>`;
	const shopChoices = `
<section id="shop" scope index>
	<shop-choice id="@first"><arguments price="@low$"></arguments></shop-choice>
	<shop-choice id="@second" $><arguments price="@high$"></arguments></shop-choice>
	<shop-choice id="@third"><arguments price="@low$"></arguments></shop-choice>
	<my-choice force-select="true" contributions="@gold += 4; @fee += 1; @low0 += 3; @high0 += 5; @low1 += 3"></my-choice>
</section>`;
	const shopRules = `
<wic-clipboard id="shop-rules" affordable="@gold >= {shop-rules:cost$}"
	cost0="price + @fee" cost1="price + @fee + 1"></wic-clipboard>
<template id="shop-choice" arguments="price" selectable="{shop-rules:affordable}">
	<wic-show expression="{half-price:selectable}"></wic-show>
	<wic-show expression="{rope:selectable}"></wic-show>
</template>`;
	// IDs preserve case and quoted whitespace, and either address field may contain quoted delimiters and escapes.
	const quotedAddressSources = `
<wic-clipboard id=" Chapter:2;{loot}' " reward="2" data:{value};="3"></wic-clipboard>
<wic-clipboard id=" chapter:2;{loot}' " reward="99"></wic-clipboard>
<wic-clipboard id="points-rules" data:{value};="4"></wic-clipboard>`;
	const quotedAddressReceivers = String.raw`
<my-choice id="address-choice" force-select="true"
	contributions="copy += { ' Chapter:2;{loot}\' ' : REWARD }; bonus += 1"></my-choice>
<wic-show id="address-total"
	expression='copy + bonus + {points-rules:"DATA:{value};"} + {" Chapter\u003a2;{loot}\u0027 ":"data:{value};"}'></wic-show>
<wic-show id="lowercase-address" expression="{ ' chapter:2;{loot}\' ' : reward }"></wic-show>
<wic-show id="literal-address" expression="'{missing:cost}'"></wic-show>
<wic-show id="legacy-copy" expression="copy('rules', 'empty')"></wic-show>`;
	const tallyRules = `
<wic-clipboard id="tally-rules" tally-list="@hits; @recent: @size; @dup: 1; @tail: 1"></wic-clipboard>`;
	const tallyReceivers = `
<section id="dice-room" scope>
	<wic-roll id="@die" min="1" max="6"
		tallies="{tally-rules:tally-list}; @dup: 2; @dup: ; {missing:tallies}; @ok: 1">
		<button type="button">Roll</button>
	</wic-roll>
	<my-choice id="@size_seed" force-select="true" contributions="@size += 1"></my-choice>
	<my-choice id="@size_more" selectable contributions="@size += 1">
		<replacement for="body"><button type="button">Increase size</button></replacement>
	</my-choice>
	<wic-show id="@tally_total"
		expression="@hits[2] + ':' + @recent[2] + ':' + @dup[2] + ':' + @tail[2] + ':' + @ok[2]"></wic-show>
</section>`;
	const linkRules = `
<wic-clipboard id="link-rules" labels="@team; common; 'semi;colon'; 'token'; value + 1"></wic-clipboard>`;
	const linkReceivers = `
<section id="link-red" scope>
	<wic-roll id="@source" counter="@value" min="1" max="2" link="{link-rules:labels}"
		contributions="linkRed += 1"><button type="button">Red source</button></wic-roll>
	<wic-roll id="@peer" counter="@peer_value" min="1" max="2" link="@team"
		contributions="linkRedPeer += 1"><button type="button">Red peer</button></wic-roll>
</section>
<section id="link-blue" scope>
	<wic-roll id="@source" counter="@value" min="1" max="2" link="{link-rules:labels}"
		contributions="linkBlue += 1"><button type="button">Blue source</button></wic-roll>
</section>
<wic-roll id="link-quoted" counter="quotedValue" min="1" max="2" link="'semi;colon'"
	contributions="linkQuoted += 1"><button type="button">Quoted</button></wic-roll>
<wic-roll id="link-split" counter="splitValue" min="1" max="2" link="semi;colon"
	contributions="linkSplit += 1"><button type="button">Split</button></wic-roll>
<wic-roll id="link-expression" counter="expressionValue" min="1" max="2" link="value + 1"
	contributions="linkExpression += 1"><button type="button">Expression text</button></wic-roll>
<wic-roll id="link-case" counter="caseValue" min="1" max="2" link="Common"
	contributions="linkCase += 1"><button type="button">Case</button></wic-roll>
<wic-roll id="link-token" counter="tokenValue" min="1" max="2" link="token"
	contributions="linkToken += 1"><button type="button">Unquoted token</button></wic-roll>
<wic-show id="link-copy-counts" expression="linkRed + ':' + linkRedPeer + ':' + linkBlue + ':' + linkQuoted
	+ ':' + linkSplit + ':' + linkExpression + ':' + linkCase + ':' + linkToken"></wic-show>`;
	return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>WIC copy check</title><link rel="icon" href="data:,">
<script defer src="/wic.min.js"></script></head>
<body>
<wic-debug keep-configurations="${keep}"></wic-debug>
<template id="my-choice"><placeholder for="body"></placeholder></template>
<template id="my-choice_1" hide="7"></template>
<my-choice data-generated hide="{my-choice_1:hide}"></my-choice>
<template id="kit-choice" lock="1 +"
	contributions="supplies += 5; bad += 1 +; supplies += {rules:REWARDS}; @gold += 3">
	<b data-kit>Kit</b>
</template>
<template id="unused-choice" hide="@gold + 1"></template>
<wic-clipboard id="rules" rewards="2; supplies += {missing:cost}; silver += 3; @gold += 2"
	join="+ ':' +" empty><span data-clipboard-child>Rules</span></wic-clipboard>
${receiverFirst ? blue + red : red + blue}
${receiverFirst ? ropeCopies + rope : rope + ropeCopies}
${receiverFirst ? shopChoices + shopRules : shopRules + shopChoices}
${receiverFirst ? quotedAddressReceivers + quotedAddressSources : quotedAddressSources + quotedAddressReceivers}
${receiverFirst ? tallyReceivers + tallyRules : tallyRules + tallyReceivers}
${receiverFirst ? linkReceivers + linkRules : linkRules + linkReceivers}
<my-choice id="starting-gold" force-select="true" contributions="gold += 4"></my-choice>
<wic-increment id="gain-gold" contributions="gold += 1; soldOut += 1"><button>Gain gold</button></wic-increment>
<section id="kit-room" scope>
	<kit-choice id="kit" force-select="true" hide="{unused-choice:hide}"></kit-choice>
</section>
<wic-show id="kit-total"
	expression="supplies {rules:join} silver {rules:join} _kit_room_gold {rules:empty}"></wic-show>
<wic-show id="kit-cost" expression="{kit:lock} 2"></wic-show>
<my-choice id="outside" contributions="{cycle-a:contributions}; tail += 4"></my-choice>
<my-choice id="cycle-a" contributions="alpha += 1; {cycle-b:contributions}"></my-choice>
<my-choice id="cycle-b" contributions="beta += 2; {cycle-a:contributions}"></my-choice>
<section id="completion-scope" scope><span data-completion data-ready="@done" wic-dynamic="data-ready"></span></section>
</body></html>`;
}

for (const keep of [true, false]) {
	for (const receiverFirst of [true, false]) {
		const name = `${keep ? 'keep' : 'cleanup'}-${receiverFirst ? 'receiver-first' : 'source-first'}`;
		const body = fixture(keep, receiverFirst);
		routes.set(`/${name}.html`, { type: 'text/html; charset=utf-8', body });
		test(name, async () => {
			const diagnostics: Diagnostic[] = [];
			const { origin } = suite;
			const page = await suite.browser.newPage({ serviceWorkers: 'block' });
			const messages: ConsoleMessage[] = [];
			try {
				const errors = await monitor(page, origin);
				page.on('console', message => {
					if (message.type() === 'error' || message.type() === 'warning') messages.push(message);
				});
				const [response] = await Promise.all([
					page.waitForResponse(`${origin}/wic.min.js`, { timeout: 10000 }),
					page.goto(`${origin}/${name}.html`, { waitUntil: 'load', timeout: 10000 }),
				]);
				await page.waitForFunction(() =>
					document.querySelector('[data-completion]')?.getAttribute('data-ready') === '_completion_scope_done',
					undefined, { timeout: 10000 });
				const servedBundleHash = hash(await response.body());
				const observed = await page.evaluate(() => {
					const attribute = (id: string, name: string) => document.getElementById(id)?.getAttribute(name) ?? null;
					const text = (id: string) => document.getElementById(id)?.textContent;
					const contributions = (id: string) => attribute(id, 'contributions')?.split(';').map(item => item.trim()).sort() ?? null;
					const tallies = (id: string) => attribute(id, 'tallies')?.split(';').map(item => item.trim()).sort() ?? null;
					return {
						generatedId: document.querySelector('[data-generated]')?.id,
						generatedHide: document.querySelector('[data-generated]')?.getAttribute('hide') ?? null,
						redHide: attribute('_red_choice', 'hide'), blueHide: attribute('_blue_choice', 'hide'),
						blueTotalExpression: attribute('_blue_total', 'expression'),
						redPrice: document.getElementById('_red_price')?.textContent,
						blueTotal: document.getElementById('_blue_total')?.textContent,
						panelHref: document.querySelector('#_blue_panel a')?.getAttribute('href'),
						directive: attribute('_blue_panel', 'wic-dynamic'),
						kitHide: attribute('kit', 'hide'), kitLock: attribute('kit', 'lock'),
						kitContributions: contributions('kit'), kitTemplateLock: attribute('kit-choice', 'lock'),
						kitTemplateContributions: attribute('kit-choice', 'contributions'),
						kitTotal: text('kit-total'), kitTotalExpression: attribute('kit-total', 'expression'),
						kitCost: text('kit-cost'), kitCostExpression: attribute('kit-cost', 'expression'),
						clipboardRewards: attribute('rules', 'rewards'),
						clipboardChildCount: document.getElementById('rules')?.childNodes.length ?? null,
						clipboardChildPresent: Boolean(document.querySelector('[data-clipboard-child]')),
						kitExpanded: Boolean(document.querySelector('#kit > [data-kit]')),
						templates: document.querySelectorAll('template[id]').length,
						baseSelectable: attribute('base-choice', 'selectable'),
						halfOriginalPrice: attribute('half-price', 'data-original-price'),
						ropeOriginalPrice: attribute('rope', 'data-original-price'), ropeSelectable: attribute('rope', 'selectable'),
						ropeArguments: attribute('rope', 'arguments'),
						ropeArgumentChild: Boolean(document.querySelector('#rope > arguments')),
						ropeUnselectable: Boolean(document.querySelector('#rope.unselectable')),
						templateHideCopy: attribute('copy-template-hide', 'hide'),
						templateHideApplied: Boolean(document.querySelector('#copy-template-hide[hidden]')),
						templateSelectableCopy: attribute('copy-template-selectable', 'expression'),
						templateSelectableText: text('copy-template-selectable'),
						ropeSelectableCopy: attribute('copy-rope-selectable', 'expression'),
						ropeSelectableText: text('copy-rope-selectable'),
						shopTemplateSelectable: attribute('shop-choice', 'selectable'),
						shopClipboardAffordable: attribute('shop-rules', 'affordable'),
						shopClipboardCost: attribute('shop-rules', 'cost0'),
						addressContributions: contributions('address-choice'),
						addressTotal: text('address-total'), addressTotalExpression: attribute('address-total', 'expression'),
						lowercaseAddress: text('lowercase-address'), literalAddress: text('literal-address'),
						literalAddressExpression: attribute('literal-address', 'expression'),
						legacyCopy: text('legacy-copy'), legacyCopyExpression: attribute('legacy-copy', 'expression'),
						legacyCopyError: Boolean(document.querySelector('#legacy-copy.error')),
						tallyList: tallies('_dice_room_die'), tallyTotal: text('_dice_room_tally_total'),
						linkList: attribute('_link_red_source', 'link'), linkCopyCounts: text('link-copy-counts'),
						shop: Array.from(document.querySelectorAll('#shop > shop-choice'), option => ({
							id: option.id, selectable: option.getAttribute('selectable'),
							unselectable: option.classList.contains('unselectable'),
							shows: Array.from(option.querySelectorAll('wic-show'), show => [
								show.getAttribute('expression'), show.textContent,
							]),
						})),
						a: contributions('cycle-a'), b: contributions('cycle-b'), outside: contributions('outside'),
					};
				});
				// Cross the substituted price and activate the copied hide expression in both retention modes.
				await page.locator('#gain-gold button').click({ timeout: 10000 });
				await page.waitForFunction(() => document.querySelector('#_shop_second > wic-show:last-child')?.textContent === 'true',
					undefined, { timeout: 10000 });
				const afterGain = await page.evaluate(() => ({
					ropeUnselectable: Boolean(document.querySelector('#rope.unselectable')),
					templateHideApplied: Boolean(document.querySelector('#copy-template-hide[hidden]')),
					shopSecondShows: Array.from(document.querySelectorAll('#_shop_second > wic-show'), show => show.textContent),
				}));
				const tallyCopy = await page.evaluate(async () => {
					const candidates = [1, 1, 3];
					const original = crypto.getRandomValues;
					let draws = 0;
					crypto.getRandomValues = (words: Uint32Array) => {
						const candidate = candidates[draws++];
						if (candidate === undefined) throw new Error('Unexpected copied-tally roll draw.');
						words[0] = Math.floor(candidate / 2 ** 32);
						words[1] = candidate % 2 ** 32;
						return words;
					};
					try {
						const snapshots = [];
						for (const selector of [
							'#_dice_room_die button', '#_dice_room_die button', '#_dice_room_die button', '#_dice_room_size_more button',
						]) {
							document.querySelector<HTMLElement>(selector)!.click();
							await new Promise(resolve => setTimeout(resolve, 0));
							snapshots.push([document.getElementById('_dice_room_tally_total')!.textContent, draws]);
						}
						return snapshots;
					} finally {
						crypto.getRandomValues = original;
					}
				});
				const linkCopy = await page.evaluate(async () => {
					const original = crypto.getRandomValues;
					let draws = 0;
					crypto.getRandomValues = (words: Uint32Array) => {
						draws++;
						words[0] = 0;
						words[1] = 0;
						return words;
					};
					try {
						const snapshots = [];
						for (const id of ['_link_red_source', '_link_red_source', '_link_blue_source', 'link-split',
							'link-case', 'link-token']) {
							if (snapshots.length === 1) {
								document.getElementById('_link_red_source')!.setAttribute('link', 'Common');
								document.getElementById('_link_red_peer')!.setAttribute('link', 'changed');
								document.getElementById('_link_blue_source')!.removeAttribute('link');
							}
							document.querySelector<HTMLElement>(`#${id} button`)!.click();
							await new Promise(resolve => setTimeout(resolve, 0));
							snapshots.push([document.getElementById('link-copy-counts')!.textContent, draws]);
						}
						return snapshots;
					} finally {
						crypto.getRandomValues = original;
					}
				});
				for (const message of messages) {
					const [prefix, payload] = message.args();
					diagnostics.push({
						type: message.type(), prefix: await prefix?.jsonValue(),
						...await payload?.evaluate(({ source, attributeName, reason, details, offendingPart }) =>
							({ id: source.id, attributeName, reason, details, offendingPart })),
					});
				}

				const expected = {
					generatedId: 'my-choice_2', generatedHide: keep ? '7' : null,
					redHide: null, blueHide: keep ? '_blue_gold < 1 && _blue_wood < 1' : null,
					blueTotalExpression: keep ? '2 * _blue_base + 2' : null, redPrice: '2', blueTotal: '8',
					panelHref: '#__blue_panel_gate', directive: keep ? 'id' : null,
					kitHide: keep ? '_kit_room_gold + 1' : null, kitLock: null,
					kitContributions: keep ? ['_kit_room_gold += 3', 'silver += 3', 'supplies += 2'] : null,
					kitTemplateLock: keep ? '1 +' : null,
					kitTemplateContributions: keep ? 'supplies += 5; bad += 1 +; supplies += {rules:REWARDS}; @gold += 3' : null,
					kitTotal: '2:3:3', kitTotalExpression: keep ? "supplies + ':' + silver + ':' + _kit_room_gold" : null,
					kitCost: '3', kitCostExpression: keep ? '1 + 2' : null,
					clipboardRewards: keep ? '2; supplies += {missing:cost}; silver += 3; @gold += 2' : null,
					clipboardChildCount: keep ? 0 : null,
					clipboardChildPresent: false,
					kitExpanded: true, templates: keep ? 7 : 0,
					baseSelectable: keep ? 'gold >= price' : null,
					halfOriginalPrice: keep ? 'price' : null,
					ropeOriginalPrice: '10', ropeSelectable: keep ? 'gold >= 10 / 2' : null,
					ropeArguments: null, ropeArgumentChild: false, ropeUnselectable: true,
					templateHideCopy: keep ? 'soldOut' : null, templateHideApplied: false,
					templateSelectableCopy: keep ? 'gold >= price' : null, templateSelectableText: 'true',
					ropeSelectableCopy: keep ? 'gold >= price' : null, ropeSelectableText: 'true',
					shopTemplateSelectable: keep ? '{shop-rules:affordable}' : null,
					shopClipboardAffordable: keep ? '@gold >= {shop-rules:cost$}' : null,
					shopClipboardCost: keep ? 'price + @fee' : null,
					addressContributions: keep ? ['bonus += 1', 'copy += 2'] : null,
					addressTotal: '10', addressTotalExpression: keep ? 'copy + bonus + 4 + 3' : null,
					lowercaseAddress: '99', literalAddress: '{missing:cost}',
					literalAddressExpression: keep ? "'{missing:cost}'" : null,
					legacyCopy: '', legacyCopyExpression: null, legacyCopyError: true,
					tallyList: keep ? [
						'_dice_room_hits', '_dice_room_recent: _dice_room_size', '_dice_room_dup: 2',
						'_dice_room_tail: 1', '_dice_room_ok: 1',
					].sort() : null, tallyTotal: '0:0:0:0:0',
					linkList: keep ? "_link_red_team; common; 'semi;colon'; 'token'; value + 1" : null,
					linkCopyCounts: '0:0:0:0:0:0:0:0',
					shop: [
						['_shop_first', '_shop_low0', '', true, 'true'],
						['_shop_second', '_shop_high0', '', false, 'false'],
						['_shop_third', '_shop_low1', ' + 1', false, 'true'],
					].map(([id, price, surcharge, selectable, show]) => ({
						id, selectable: keep ? `_shop_gold >= ${price} + _shop_fee${surcharge}` : null,
						unselectable: !selectable,
						shows: [[keep ? `gold >= ${price}` : null, show], [keep ? `gold >= ${price}` : null, show]],
					})),
					a: keep ? ['alpha += 1'] : null, b: keep ? ['beta += 2'] : null,
					outside: keep ? ['alpha += 1', 'tail += 4'] : null,
				};
				const requireDiagnostic = (id: string, attributeName: string, reason?: string) => {
					const matched = diagnostics.filter(item => item.id === id && item.attributeName === attributeName
						&& item.type === 'error');
					const label = id + '@' + attributeName;
					expect(matched.length, label).toBeGreaterThan(0);
					if (reason !== undefined && !matched.some(item => item.reason === reason)) {
						compare(label, matched[0]?.reason, reason);
					}
				};
				const tallyDiagnostic = (item: Diagnostic) => item.id === '_dice_room_die' && item.attributeName === 'tallies'
					&& (item.offendingPart?.includes('_dice_room_dup:') || item.offendingPart === '{missing:tallies}');
				compare('preparedDom', observed, expected);
				compare('argumentCopyReactivity', afterGain, {
					ropeUnselectable: false, templateHideApplied: true, shopSecondShows: ['true', 'true'],
				});
				expect(response.status(), 'served bundle').toBeGreaterThanOrEqual(200);
				expect(response.status(), 'served bundle').toBeLessThan(300);
				compare('servedBundleHash', servedBundleHash, expectedHash);
				requireDiagnostic('_red_choice', 'hide', 'Copy target is missing. (_red_gate.hide)');
				const forbidden = diagnostics.find(item => item.id === '_blue_choice');
				if (forbidden) throw new Error('_blue_choice' + ': ' + (forbidden.reason ?? forbidden.type).slice(0, 240));
				const nested = diagnostics.find(item => item.type === 'error' && item.id === 'rules'
					&& item.attributeName === 'rewards' && item.offendingPart === '{missing:cost}'
					&& item.details?.id === 'missing' && item.details?.attribute === 'cost' && Array.isArray(item.details.chain)
					&& /Copy target is missing/.test(item.reason ?? ''));
				expect(nested, 'rules@rewards should explain {missing:cost} and include the copy chain').toBeDefined();

				const cycle = diagnostics.find(item => item.attributeName === 'contributions' && /cycl/i.test(item.reason ?? '')
					&& Array.isArray(item.details?.chain) && ['cycle-a', 'cycle-b'].every(id =>
						JSON.stringify(item.details?.chain).includes(id)));
				expect(cycle, 'contributions cycle should include cycle-a and cycle-b').toBeDefined();
				requireDiagnostic('kit', 'lock');
				requireDiagnostic('kit', 'contributions');
				requireDiagnostic('legacy-copy', 'expression', 'Unsupported function "copy".');
				compare('scopedCopiedTallySizeIsReactive', tallyCopy, [
					['1:1:1:1:1', 1], ['2:1:2:1:1', 2], ['2:0:1:0:0', 3], ['2:1:1:0:0', 3],
				]);
				compare('copiedScopedLinkLabelsAreSavedExactly', linkCopy, [
					['1:1:1:1:0:1:0:0', 5], ['2:2:2:2:0:2:0:0', 10], ['3:2:3:3:0:3:0:0', 14],
					['3:2:3:3:1:3:0:0', 15], ['3:2:3:3:1:3:1:0', 16], ['3:2:3:3:1:3:1:1', 17],
				]);
				const invalidPart = diagnostics.find(item => tallyDiagnostic(item) && item.offendingPart?.includes('_dice_room_dup:'));
				expect(invalidPart, 'missing invalid tally diagnostic for ' + '_dice_room_dup:').toBeDefined();
				const missingCopy = diagnostics.find(item => tallyDiagnostic(item) && item.offendingPart === '{missing:tallies}');
				expect(missingCopy, 'missing tally copy diagnostic for ' + '{missing:tallies}').toBeDefined();
				expect(errors[0]).toBeUndefined();
				const unexpected = diagnostics.find(item => !(item.prefix === '[WIC] Configuration error:'
					&& (['_red_choice', 'cycle-a', 'cycle-b', 'kit', 'rules', 'legacy-copy'].includes(item.id ?? '')
						|| tallyDiagnostic(item))));
				if (unexpected) throw new Error(Bun.inspect(unexpected, { depth: 1 }).slice(0, 260));
			} finally {
				await page.close();
			}
		}, 60000);
	}
}
