import { setTemplateMarkup } from './fixtures/template-markup.ts';
import { afterEach, beforeEach, expect, spyOn, test, type Mock } from 'bun:test';
import { flush } from '@solidjs/signals';
import { Window } from 'happy-dom';
import { initializeClicks } from '../src/clicks.ts';
import { removeElements } from '../src/cloning.ts';
import { diagnostics } from '../src/diagnostics.ts';
import { initializeElements } from '../src/elements-initialization.ts';
import { discoverTemplates } from '../src/template-discovery.ts';
import { getWicState, initializeWicState } from '../src/wic-state.ts';

let window: Window;
let document: Document;
let errors: Mock<typeof diagnostics.error>;
let started: boolean;

beforeEach(() => {
	window = new Window();
	document = window.document as unknown as Document;
	errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
	started = false;
});

afterEach(async () => {
	if (started) {
		const state = getWicState();
		const sharedRoots = [...state.pickers.shared.values()].flatMap(expansion => [...expansion.fragment.children]);
		removeElements(state, [...document.body.children, ...sharedRoots, ...state.clones.keys()]);
		flush();
	}
	errors.mockRestore();
	await window.happyDOM.close();
});

function start(markup: string): void {
	setTemplateMarkup(document.body, markup);
	initializeWicState(discoverTemplates(document, false), false);
	started = true;
	initializeElements(document);
	initializeClicks(document);
}

function element(selector: string): HTMLElement {
	const match = document.querySelector<HTMLElement>(selector);
	if (!match) throw new Error(`Missing element ${selector}.`);
	return match;
}

async function settled(): Promise<void> {
	flush();
	await window.happyDOM.waitUntilComplete();
}

async function click(selector: string): Promise<void> {
	element(selector).click();
	await settled();
}

function menu(id: string): HTMLElement {
	return element(`#${id} > wic-picker-options`);
}

function pick(id: string): Promise<void> {
	return click(`#${id} > wic-picker-options > :first-child`);
}

function count(selector: string, expected: number): void {
	expect(document.querySelectorAll(selector).length, selector).toBe(expected);
}

function text(id: string): string | null {
	return element(`#${id}`).textContent;
}

test('updates selector menus and styles, supports repeated picks and blocks frozen clicks', async () => {
	start(`
		<style>
			wic-picker { display: block; --menu-gap: 7px }
			wic-picker > wic-picker-options { display: grid !important; gap: var(--menu-gap) }
			wic-picker > div { display: flex !important }
		</style>
		<template id="player"><span class="name">Player A</span></template>
		<template id="empty-menu" class="fallback" arguments="team" data-team="team"><empty-message></empty-message></template>
		<template id="empty-message"><span class="message">No players</span></template>
		<template id="toggle">Toggle</template>
		<player id="a" selectable contributions="roster_count += 1"></player>
		<wic-picker id="keeper" selector="#a" menu-empty="empty-menu" freeze="selected('freeze')">None</wic-picker>
		<wic-picker id="field" selector="#a" repeatable>None</wic-picker>
		<toggle id="freeze" selectable></toggle>
		<wic-show id="roster-count" expression="roster_count"></wic-show>
	`);

	const style = (target: HTMLElement) => target.ownerDocument.defaultView!.getComputedStyle(target);
	expect(style(menu('keeper')).display).toBe('none');
	await click('#keeper');
	expect(element('#keeper wic-picker-options > empty-menu.fallback > empty-message > .message').textContent)
		.toBe('No players');
	expect(element('#keeper wic-picker-options > empty-menu').getAttribute('data-team')).toBe('');
	expect(style(menu('keeper')).gap).toBe('7px');
	await click('#a');
	count('#keeper wic-picker-options > empty-menu', 0);
	element('#a .name').textContent = 'Updated keeper';
	await settled();
	expect(element('#keeper__a .name').textContent).toBe('Updated keeper');
	await pick('keeper');
	count('#keeper > #keeper__a', 1);
	expect(style(element('#keeper > div')).display).toBe('none');
	expect(text('roster-count')).toBe('1');
	await click('#field');
	await pick('field');
	count('#field > #field__a', 1);
	await click('#keeper > #keeper__a');
	count('#keeper wic-picker-options #keeper__a', 0);
	await click('#keeper');
	expect(menu('keeper').hidden).toBe(true);
	await click('#freeze');
	await click('#keeper');
	expect(menu('keeper').hidden).toBe(true);
	expect(element('#keeper').classList.contains('frozen')).toBe(true);
	await click('#a');
	count('#field > #field__a', 0);
	expect(menu('field').hidden).toBe(true);
	expect(errors).not.toHaveBeenCalled();
});

test('keeps generated options and menu-empty instances empty while applying defaults', async () => {
	start(`
		<template id="player" keep-content selectable arguments="role: keeper" title="role">Player</template>
		<template id="empty-menu" keep-content class="empty">No players</template>
		<wic-picker id="field" template="player"></wic-picker>
		<player id="bench" keep-content></player>
		<wic-picker id="vacant" selector="#bench" menu-empty="empty-menu"></wic-picker>
	`);
	await click('#field');
	const option = element('#field wic-picker-options > player');
	expect(option.getAttribute('title')).toBe('keeper');
	expect(option.childNodes.length).toBe(0);
	await click('#vacant');
	expect(element('#vacant wic-picker-options > empty-menu.empty').childNodes.length).toBe(0);
	expect(errors).not.toHaveBeenCalled();
});

test('updates an open roster when players and selector-only pickers are cloned or removed', async () => {
	start(`
		<template id="player" class="player" selectable force-select="true" arguments="position" data-position="position"
			contributions="roster_count += 1">Player</template>
		<template id="roster-slot"><wic-picker id="roster-picker" selector="#roster > .keeper"></wic-picker></template>
		<div id="roster">
			<player id="a" class="player keeper" force-select="false" with="position: keeper"></player>
			<player id="b" force-select="false"></player>
		</div>
		<wic-cloner id="add-player" template="player" location="#roster"></wic-cloner>
		<wic-cloner-remover id="remove-player" for="add-player"></wic-cloner-remover>
		<wic-picker id="field" selector="#roster > .player" repeatable></wic-picker>
		<wic-picker data-automatic-picker selector="#roster > .keeper"></wic-picker>
		<div id="slots"></div>
		<wic-cloner id="add-slot" template="roster-slot" location="#slots"></wic-cloner>
		<wic-cloner-remover id="remove-slot" for="add-slot"></wic-cloner-remover>
		<wic-show id="roster-count" expression="roster_count"></wic-show>
	`);

	await click('#field');
	await click('#add-player');
	count('#field wic-picker-options > player', 1);
	expect(element('#a').getAttribute('data-position')).toBe('keeper');
	expect(element('#roster > player:not(#a, #b)').getAttribute('data-position')).toBe('');
	await pick('field');
	count('#field > player', 1);
	await click('#remove-player');
	count('#field > player', 0);
	await click('#a');
	await click('#add-slot');
	await click('#roster-picker');
	await pick('roster-picker');
	count('#roster-picker > #roster-picker__a', 1);
	await click('#remove-slot');
	count('#roster-picker', 0);
	count('#a.selected', 1);
	expect(text('roster-count')).toBe('1');
	const automatic = element('[data-automatic-picker]');
	expect(automatic.id).toMatch(/^wic_picker_\d+$/);
	await click('[data-automatic-picker]');
	count('[data-automatic-picker] > wic-picker-options > player', 1);
	expect(element('[data-automatic-picker] > wic-picker-options > player').id).toBe(`${automatic.id}__a`);
	expect(errors).not.toHaveBeenCalled();
});

test('replaces locked template options with inherited unwrapped fallback and keeps live option copies inert', async () => {
	start(`
		<template id="player">Player</template>
		<template id="match-player" selectable arguments="position" data-position="position">
			<label wic-dynamic="id; for" id="@label" for="@badge">Player badge</label>
			<input wic-dynamic="id" id="@badge">
			<wic-show expression="roster_count"></wic-show>
		</template>
		<template id="lineup" scope arguments="team">
			<lineup-options><r! for="player">
				<match-player id="@original" lock="selected('lock-options')" data-team="team" with="position: keeper">
				</match-player>
			</r!></lineup-options>
		</template>
		<template id="lineup-options"><p? for="player"></p?></template>
		<template id="empty-lineup" inherit="empty-lineup-display"></template>
		<template id="empty-lineup-display" unwrap>
			<label class="message" for="fallback-input">No players <wic-show expression="7"></wic-show></label>
			<input id="fallback-input">
		</template>
		<template id="toggle">Toggle</template>
		<player id="a" selectable contributions="roster_count += 1"></player>
		<toggle id="lock-options" selectable></toggle>
		<wic-picker id="first" template="lineup" selector="match-player" repeatable menu-empty="empty-lineup"></wic-picker>
		<wic-summary id="no-generated-options" selector="match-player"></wic-summary>
	`);

	await click('#first');
	const firstOption = () => element('#first wic-picker-options match-player');
	expect(firstOption().getAttribute('data-team')).toBe('');
	expect(firstOption().getAttribute('data-position')).toBe('keeper');
	expect(firstOption().querySelector('wic-show')!.textContent).toBe('0');
	await click('#lock-options');
	count('#first wic-picker-options match-player', 0);
	expect(Array.from(menu('first').children, child => child.localName)).toEqual(['label', 'input']);
	expect(element('#first wic-picker-options input').id).toBe('first__fallback-input');
	expect(element('#first wic-picker-options label').getAttribute('for')).toBe('first__fallback-input');
	expect(element('#first wic-picker-options wic-show').textContent).toBe('');
	await click('#lock-options');
	count('#first wic-picker-options .message', 0);
	expect(firstOption().querySelector('input')!.id).toBe(firstOption().querySelector('label')!.getAttribute('for')!);
	await click('#a');
	expect(firstOption().querySelector('wic-show')!.textContent).toBe('1');
	await pick('first');
	count('#first > match-player', 1);
	count('#no-generated-options match-player', 0);
	expect(errors).not.toHaveBeenCalled();
});

test('shares contributions between repeated picks and applies deselection rules when a slot clears', async () => {
	start(`
		<template id="lineup" selectable freeze="selected('protect')" contributions="lineup_count += 1"></template>
		<template id="toggle">Toggle</template>
		<toggle id="protect" selectable></toggle>
		<wic-picker id="first" template="lineup" repeatable></wic-picker>
		<wic-picker id="second" template="lineup" repeatable></wic-picker>
		<wic-picker id="regular" template="lineup"></wic-picker>
		<wic-show id="lineup-count" expression="lineup_count"></wic-show>
	`);

	await click('#first');
	await pick('first');
	await click('#second');
	await pick('second');
	expect(text('lineup-count')).toBe('1');
	await click('#first');
	count('#first wic-picker-options > lineup', 1);
	expect(text('lineup-count')).toBe('1');
	await click('#first');
	await click('#second');
	count('#second wic-picker-options > lineup', 1);
	expect(text('lineup-count')).toBe('0');
	await click('#second');

	await click('#regular');
	await pick('regular');
	await click('#first');
	await pick('first');
	await click('#regular');
	count('#first > lineup', 0);
	expect(menu('first').hidden).toBe(true);
	expect(text('lineup-count')).toBe('0');
	await pick('regular');
	await click('#protect');
	await click('#regular');
	expect(text('lineup-count')).toBe('1');
	expect(menu('regular').hidden).toBe(false);
	count('#regular wic-picker-options > lineup', 0);
	expect(errors).not.toHaveBeenCalled();
});

test('withdraws only the independent picker expansion owned by a removed clone', async () => {
	start(`
		<template id="lineup" selectable contributions="lineup_count += 1"></template>
		<template id="private-slot"><wic-picker id="clone-picker" template="lineup" independent></wic-picker></template>
		<wic-picker id="shared" template="lineup"></wic-picker>
		<wic-picker id="private" template="lineup" independent></wic-picker>
		<div id="slots"></div>
		<wic-cloner id="add-slot" template="private-slot" location="#slots"></wic-cloner>
		<wic-cloner-remover id="remove-slot" for="add-slot"></wic-cloner-remover>
		<wic-show id="lineup-count" expression="lineup_count"></wic-show>
	`);

	await click('#shared');
	await pick('shared');
	await click('#private');
	await pick('private');
	await click('#add-slot');
	await click('#clone-picker');
	await pick('clone-picker');
	expect(text('lineup-count')).toBe('3');
	await click('#remove-slot');
	count('#clone-picker', 0);
	count('#shared > lineup', 1);
	count('#private > lineup', 1);
	expect(text('lineup-count')).toBe('2');
	expect(errors).not.toHaveBeenCalled();
});

test('retains a protected shared expansion after its last picker is removed and resets all original sources', async () => {
	start(`
		<template id="retained-source">
			<retained-player selectable freeze="selected('protect')" contributions="retained_count += 1"></retained-player>
			<retained-player class="passive-option" contributions="retained_count += 10"></retained-player>
		</template>
		<template id="retained-player">Retained player</template>
		<template id="retained-slot"><wic-picker id="retained-picker" template="retained-source"></wic-picker></template>
		<template id="lineup" selectable contributions="lineup_count += 1"></template>
		<template id="toggle">Toggle</template>
		<toggle id="protect" selectable></toggle>
		<toggle id="roster" selectable contributions="roster_count += 1"></toggle>
		<wic-picker id="roster-picker" selector="#roster"></wic-picker>
		<wic-picker id="private" template="lineup" independent></wic-picker>
		<div id="slots"></div>
		<wic-cloner id="add-retained" template="retained-slot" location="#slots"></wic-cloner>
		<wic-cloner-remover id="remove-retained" for="add-retained"></wic-cloner-remover>
		<wic-show id="retained-count" expression="retained_count"></wic-show>
		<wic-show id="lineup-count" expression="lineup_count"></wic-show>
		<wic-show id="roster-count" expression="roster_count"></wic-show>
		<wic-reset id="reset"></wic-reset>
	`);

	await click('#add-retained');
	await click('#retained-picker');
	count('#retained-picker wic-picker-options > retained-player', 1);
	count('#retained-picker wic-picker-options > .passive-option', 0);
	await pick('retained-picker');
	expect(text('retained-count')).toBe('1');
	await click('#remove-retained');
	expect(text('retained-count')).toBe('0');
	await click('#add-retained');
	await click('#retained-picker');
	await pick('retained-picker');
	await click('#protect');
	await click('#remove-retained');
	expect(text('retained-count')).toBe('1');
	await click('#add-retained');
	await click('#retained-picker');
	count('#retained-picker wic-picker-options retained-player', 0);
	expect(text('retained-count')).toBe('1');

	await click('#private');
	await pick('private');
	await click('#roster');
	await click('#roster-picker');
	await pick('roster-picker');
	expect([text('retained-count'), text('lineup-count'), text('roster-count')]).toEqual(['1', '1', '1']);
	await click('#reset');
	expect([text('retained-count'), text('lineup-count'), text('roster-count')]).toEqual(['0', '0', '0']);
	count('#private > lineup', 0);
	count('#roster-picker > toggle', 0);
	expect(errors).not.toHaveBeenCalled();
});

test('bounded resets ignore copies and clear a reset source from an otherwise unmatched frozen picker', async () => {
	start(`
		<template id="player"><span class="name">Player A</span></template>
		<template id="toggle">Toggle</template>
		<player id="a" selectable contributions="roster_count += 1"></player>
		<wic-picker id="keeper" selector="#a" freeze="selected('freeze')">None</wic-picker>
		<wic-picker id="field" selector="#a" repeatable>None</wic-picker>
		<toggle id="freeze" selectable></toggle>
		<wic-show id="roster-count" expression="roster_count"></wic-show>
		<wic-reset id="reset-field-copy" selector="#field__a, #field__a .name"></wic-reset>
		<wic-reset id="reset-field" selector="#field"></wic-reset>
		<wic-reset id="reset-keeper-source" selector="#a.selected"></wic-reset>
	`);

	await click('#a');
	await click('#keeper');
	await pick('keeper');
	await click('#field');
	await pick('field');
	await click('#freeze');
	await click('#reset-field-copy');
	count('#field > #field__a', 1);
	count('#a.selected', 1);
	await click('#reset-field');
	count('#field > #field__a', 0);
	count('#field > div:not([hidden])', 1);
	count('#field > wic-picker-options[hidden]', 1);
	count('#keeper.frozen > #keeper__a', 1);
	count('#a.selected', 1);
	expect(text('roster-count')).toBe('1');
	await click('#reset-keeper-source');
	count('#keeper > #keeper__a', 0);
	count('#keeper.frozen > wic-picker-options[hidden]', 1);
	count('#a.selected', 0);
	expect(text('roster-count')).toBe('0');
	expect(errors).not.toHaveBeenCalled();
});

test('bounded template picker resets close menus, release repeated assignments and respect protection', async () => {
	start(`
		<template id="lineup" selectable freeze="selected('protect')" contributions="lineup_count += 1"></template>
		<template id="toggle">Toggle</template>
		<toggle id="protect" selectable></toggle>
		<wic-picker id="first" template="lineup" repeatable></wic-picker>
		<wic-picker id="second" template="lineup" repeatable></wic-picker>
		<wic-show id="lineup-count" expression="lineup_count"></wic-show>
		<wic-reset id="reset-first" selector="#first"></wic-reset>
		<wic-reset id="reset-second" selector="#second"></wic-reset>
	`);

	await click('#first');
	await pick('first');
	await click('#second');
	await pick('second');
	await click('#reset-first');
	count('#first > lineup', 0);
	expect(menu('first').hidden).toBe(true);
	count('#second > lineup', 1);
	expect(text('lineup-count')).toBe('1');
	await click('#first');
	await click('#reset-second');
	count('#second > lineup', 0);
	expect(menu('second').hidden).toBe(true);
	count('#first > wic-picker-options:not([hidden]) > lineup', 1);
	expect(text('lineup-count')).toBe('0');
	await click('#reset-first');
	expect(menu('first').hidden).toBe(true);

	await click('#second');
	await pick('second');
	await click('#protect');
	await click('#reset-second');
	count('#second > lineup', 0);
	expect(menu('second').hidden).toBe(true);
	expect(text('lineup-count')).toBe('1');
	expect(errors).not.toHaveBeenCalled();
});

test('rejects ancestor and indirect recursive picker copies and recovers after a picker moves out of a cycle', async () => {
	start(`
		<template id="source-card"><span>Source</span><div><div><p? for="nested"></p?></div></div></template>
		<source-card id="free" force-select="true" contributions="free_count += 1"></source-card>
		<wic-show id="free-count" expression="free_count"></wic-show>
		<source-card id="mixed-a" force-select="true"><r! for="nested">
			<wic-picker id="mixed-picker" selector="#mixed-b, #free, #mixed-a">None</wic-picker>
		</r!></source-card>
		<source-card id="mixed-b" force-select="true"><r! for="nested">
			<wic-summary id="mixed-summary" selector="#mixed-a"></wic-summary>
		</r!></source-card>
		<source-card id="move-a" force-select="true"></source-card>
		<source-card id="move-b" force-select="true"><r! for="nested">
			<wic-summary id="move-summary" selector="#move-a, #free"></wic-summary>
		</r!></source-card>
		<wic-picker id="move-picker" selector="#move-b">None</wic-picker>
		<source-card id="peer-a" force-select="true"><r! for="nested">
			<wic-picker id="peer-first" selector="#peer-b">None</wic-picker>
		</r!></source-card>
		<source-card id="peer-b" force-select="true"><r! for="nested">
			<wic-picker id="peer-second" selector="#peer-a, #free">None</wic-picker>
		</r!></source-card>
	`);

	expect(text('free-count')).toBe('1');
	await click('#mixed-picker');
	count('#mixed-picker wic-picker-options source-card', 1);
	count('#mixed-picker wic-picker-options > #mixed-picker__free', 1);
	count('#mixed-summary > #mixed-summary__mixed-a', 1);
	await click('#peer-first');
	await pick('peer-first');
	await click('#peer-second');
	count('#peer-second wic-picker-options source-card', 1);
	count('#peer-second wic-picker-options > #peer-second__free', 1);
	count('#peer-first > #peer-first__peer-b', 1);

	await click('#move-picker');
	await pick('move-picker');
	const moving = element('#move-picker');
	element('#move-a').append(moving);
	await settled();
	count('#move-summary > #move-summary__move-a', 0);
	count('#move-summary > #move-summary__free', 1);
	count('#move-picker > #move-picker__move-b', 1);
	document.body.append(moving);
	await settled();
	count('#move-summary > #move-summary__move-a', 1);
	expect(errors.mock.calls.map(([diagnostic]) => diagnostic.reason)).toEqual(Array(3).fill('Recursive display copy.'));
});
