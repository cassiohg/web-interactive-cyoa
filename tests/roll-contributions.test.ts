import { afterEach, beforeEach, expect, spyOn, test, type Mock } from 'bun:test';
import { flush } from '@solidjs/signals';
import { Window } from 'happy-dom';
import type { CapturedAttributes, ResolvedListEntry, WicElementConfiguration } from '../src/configuration-data.ts';
import { EMPTY_SCOPE } from '../src/configuration-scopes.ts';
import { diagnostics } from '../src/diagnostics.ts';
import { parseConfigurationExpression } from '../src/expression-parsing.ts';
import { activateReactivity, pauseReactivity } from '../src/reactivity.ts';
import {
	applyRollCounterContributions, disposeRollContributionList, resetRollContributionList, setupRollContributionList,
	type RollContributionList,
} from '../src/roll-contributions.ts';
import type { RerollConfiguration, Roll, RollConfiguration } from '../src/rolls.ts';
import {
	getWicState, initializeWicState, updateCounterContribution, type RollCounterContribution, type WicState,
} from '../src/wic-state.ts';

let window: Window;
let document: Document;
let state: WicState;
let input: WicElementConfiguration;
let lists: Set<RollContributionList>;
let errors: Mock<typeof diagnostics.error>;

beforeEach(() => {
	window = new Window();
	document = window.document as unknown as Document;
	initializeWicState(new Map(), false);
	state = getWicState();
	pauseReactivity();
	input = configuration('my-choice', 'input');
	lists = new Set();
	errors = spyOn(diagnostics, 'error').mockImplementation(() => {});
});

afterEach(async () => {
	for (const list of lists) list.dispose();
	flush();
	errors.mockRestore();
	await window.happyDOM.close();
});

/** Builds saved configuration with accepted contribution expressions, without preparing a document. */
function configuration(tag: string, id: string, contributions?: Readonly<Record<string, string>>): WicElementConfiguration {
	const element = document.createElement(tag);
	element.id = id;
	const attributes: CapturedAttributes = new Map();
	if (contributions !== undefined) {
		const items = Object.entries(contributions).map(([label, expressionText]): ResolvedListEntry => {
			const parsed = parseConfigurationExpression(expressionText);
			if ('reason' in parsed) throw new Error(parsed.reason);
			return { kind: 'entry', label, labelText: label, expressionText, expression: parsed.expression };
		});
		const value = items.map(({ label, expressionText }) => `${label} += ${expressionText}`).join('; ');
		attributes.set('contributions', {
			kind: 'contributions', originalValue: value, resolvedValue: value, resolved: { kind: 'contributions', items },
		});
	}
	return { element, id, attributes, scope: EMPTY_SCOPE, receiver: true };
}

function setupList(
	configuration: RollConfiguration | RerollConfiguration, owner: Element,
): RollContributionList | undefined {
	const list = setupRollContributionList(state, configuration, owner);
	if (list) lists.add(list);
	return list;
}

/** Creates a wic-roll record whose considered positions and counts each test supplies directly. */
function makeRoll(id: string, counter: string | undefined, contributions?: Readonly<Record<string, string>>): Roll {
	const saved: RollConfiguration = {
		...configuration('wic-roll', id, contributions), kind: 'roll',
		settings: { counter, min: 1, max: 9, float: false, unique: false, different: false },
	};
	if (counter !== undefined) {
		saved.attributes.set('counter', { kind: undefined, originalValue: counter, resolvedValue: counter });
	}
	return {
		configuration: saved, results: [], skips: [], rerolls: new Map(), consideredResultPositions: [], consideredSkips: 0,
		resultContribution: { configuration: saved, owner: saved.element, attributeName: 'counter' },
		tallies: counter === undefined ? [{ label: 'hits', size: null, counts: new Map() }] : [],
		contributions: setupList(saved, saved.element), rollClicks: 0, rerollClicks: 0,
		limit: null, rerollLimit: null, frozen: false, lockedByExpression: false,
	};
}

function addReroll(roll: Roll, id: string, contributions: Readonly<Record<string, string>>) {
	const saved: RerollConfiguration = {
		...configuration('wic-reroll', id, contributions), kind: 'reroll', roll: roll.configuration.element,
		lockedByExpression: false, resultError: false,
	};
	const reroll = { configuration: saved, count: 0, contributions: setupList(saved, roll.configuration.element) };
	roll.rerolls.set(saved, reroll);
	return reroll;
}

function setConsideredPositions(roll: Roll, positions: readonly number[]): void {
	roll.consideredResultPositions.splice(0, roll.consideredResultPositions.length, ...positions);
}

function setInput(label: string, amount?: number): void {
	updateCounterContribution(state, input, label, amount);
	flush();
}

function applyContributions(...rolls: Roll[]): void {
	applyRollCounterContributions(state, rolls);
	flush();
}

test('setupRollContributionList skips absent, discarded and empty lists', () => {
	const absent = makeRoll('absent', 'gold');
	const empty = makeRoll('empty', 'gold', {});
	const discarded = makeRoll('discarded', 'gold').configuration;
	discarded.attributes.set('contributions', {
		kind: 'contributions', originalValue: '???', resolvedValue: '???', resolved: null,
	});
	expect(absent.contributions).toBeUndefined();
	expect(empty.contributions).toBeUndefined();
	expect(setupList(discarded, discarded.element)).toBeUndefined();

	activateReactivity();
	absent.results.push(4);
	absent.consideredResultPositions.push(0);
	applyContributions(absent, empty);
	resetRollContributionList(absent.contributions);
	disposeRollContributionList(state, empty.contributions);
	expect(state.contributions.get('gold')).toEqual(new Map([[absent.resultContribution, 4]]));
	expect(state.readCounterTotal('gold')).toBe(4);
	expect(errors).not.toHaveBeenCalled();
});

test('applies the last considered result and each list using its own considered count and identity', () => {
	const roll = makeRoll('roll', 'gold', { gold: '2' });
	const a = addReroll(roll, 'a', { gold: '10' });
	const b = addReroll(roll, 'b', { gold: '20' });
	const result = roll.resultContribution;
	const rollList = roll.contributions!.identity;
	const aList = a.contributions!.identity;
	const bList = b.contributions!.identity;
	const identities = [[rollList, roll.configuration], [aList, a.configuration], [bList, b.configuration]] as const;
	for (const [identity, saved] of identities) {
		expect(identity.configuration).toBe(saved);
		expect(identity.owner).toBe(roll.configuration.element);
		expect(identity.attributeName).toBe('contributions');
	}
	expect(new Set([result, rollList, aList, bList]).size).toBe(4);

	// The saved tail and cumulative click totals differ from the currently considered positions and counts.
	roll.results.push(2, 4, 3, 1, 6, 5, 7, 8);
	roll.skips.push(b, a, undefined, b, undefined, undefined, undefined, undefined);
	roll.rollClicks = 5;
	roll.rerollClicks = 3;
	setInput('gold', 7);
	activateReactivity();
	const rows = [
		{ positions: [2, 4, 5], counts: [1, 2], rerollLimit: 3,
			amounts: [[result, 5], [rollList, 6], [aList, 10], [bList, 40]], total: 68 },
		{ positions: [1, 2], counts: [0, 1], rerollLimit: 1, amounts: [[result, 3], [rollList, 4], [bList, 20]], total: 34 },
		{ positions: [], counts: [0, 0], rerollLimit: 3, amounts: [], total: 7 },
		{ positions: [2, 4, 5], counts: [1, 2], rerollLimit: 3,
			amounts: [[result, 5], [rollList, 6], [aList, 10], [bList, 40]], total: 68 },
	] as const;
	for (const { positions, counts, rerollLimit, amounts, total } of rows) {
		setConsideredPositions(roll, positions);
		[a.count, b.count] = counts;
		roll.consideredSkips = a.count + b.count;
		roll.limit = positions.length;
		roll.rerollLimit = rerollLimit;
		applyContributions(roll);
		const entries = state.contributions.get('gold')!;
		expect(entries.size).toBe(amounts.length + 1);
		expect(entries.get(input.element)).toBe(7);
		for (const [identity, amount] of amounts) expect(entries.get(identity)).toBe(amount);
		expect(state.readCounterTotal('gold')).toBe(total);
	}
	expect(errors).not.toHaveBeenCalled();
});

test('applies a counted list on a wic-roll without a result counter', () => {
	const roll = makeRoll('roll', undefined, { gold: '2' });
	roll.results.push(3, 5);
	roll.skips.push(undefined, undefined);
	roll.consideredResultPositions.push(0, 1);
	roll.rollClicks = 2;
	activateReactivity();
	applyContributions(roll);
	expect(state.contributions).toEqual(new Map([['gold', new Map([[roll.contributions!.identity, 4]])]]));
	expect(state.readCounterTotal('gold')).toBe(4);
	expect(errors).not.toHaveBeenCalled();
});

test('validates and recovers each counted amount without changing other contributions', () => {
	const roll = makeRoll('roll', 'result', {
		large: 'shrink ? 1e15 : 3e15', debt: "invalid ? 'bad' : -3", steady: '5',
	});
	const reroll = addReroll(roll, 'reroll', { credit: '-4' });
	const value = "large += shrink ? 1e15 : 3e15; debt += invalid ? 'bad' : -3; steady += 5";
	const totals = () => ['result', 'large', 'debt', 'steady', 'credit'].map(label => state.readCounterTotal(label));
	activateReactivity();

	roll.results.push(1);
	roll.skips.push(undefined);
	roll.consideredResultPositions.push(0);
	roll.rollClicks = 1;
	applyContributions(roll);
	expect(totals()).toEqual([1, 3e15, -3, 5, 0]);
	roll.results.push(1);
	roll.skips.push(undefined);
	roll.consideredResultPositions.push(1);
	roll.rollClicks = 2;
	applyContributions(roll);
	expect(totals()).toEqual([1, 0, -6, 10, 0]);
	expect(errors).toHaveBeenCalledWith(expect.objectContaining({
		source: roll.configuration.element, attributeName: 'contributions', attributeValue: value,
		details: { label: 'large', count: 2, value: 6e15 },
	}));

	roll.results.push(1, 1);
	roll.skips.splice(1, 1, reroll, reroll, undefined);
	setConsideredPositions(roll, [0, 3]);
	roll.rerollClicks = 2;
	roll.consideredSkips = 2;
	reroll.count = 2;
	applyContributions(roll);
	expect(totals()).toEqual([1, 0, -6, 10, -8]);
	expect(errors).toHaveBeenCalledTimes(1);
	setInput('invalid', 1);
	expect(totals()).toEqual([1, 0, 0, 10, -8]);
	expect(errors).toHaveBeenCalledWith(expect.objectContaining({
		source: roll.configuration.element, attributeName: 'contributions', attributeValue: value,
		details: { label: 'debt', value: 'bad' },
	}));
	setInput('shrink', 1);
	expect(totals()).toEqual([1, 2e15, 0, 10, -8]);
	setInput('shrink');
	setConsideredPositions(roll, [0]);
	roll.limit = 1;
	roll.consideredSkips = 0;
	reroll.count = 0;
	applyContributions(roll);
	expect(totals()).toEqual([1, 3e15, 0, 5, 0]);
	setInput('invalid');
	expect(totals()).toEqual([1, 3e15, -3, 5, 0]);
});

test('setup keeps wic-roll and wic-reroll amounts live for held counts', () => {
	const roll = makeRoll('roll', 'result', { gold: 'bonus + 2' });
	const reroll = addReroll(roll, 'reroll', { gold: 'bonus * 3 + 1' });
	roll.limit = 5;
	roll.rerollLimit = 4;
	roll.results.push(1, 2, 3);
	roll.skips.push(undefined, reroll, undefined);
	roll.consideredResultPositions.push(0, 2);
	roll.rollClicks = 2;
	roll.rerollClicks = 1;
	roll.consideredSkips = 1;
	reroll.count = 1;
	activateReactivity();
	applyContributions(roll);
	const amounts = () => state.contributions.get('gold');
	const rollList = roll.contributions!.identity;
	const rerollList = reroll.contributions!.identity;
	expect(amounts()).toEqual(new Map([[rollList, 4], [rerollList, 1]]));

	// Only the input counter changes. The list effects must update without another explicit application of the history.
	setInput('bonus', 2);
	expect(amounts()).toEqual(new Map([[rollList, 8], [rerollList, 7]]));
	expect(state.readCounterTotal('result')).toBe(3);
	expect(state.readCounterTotal('gold')).toBe(15);
	expect(errors).not.toHaveBeenCalled();
});

test('withdraws a result-dependent list and stops reading its amounts until the count becomes positive again', () => {
	input.state = { selected: true };
	state.sources.set('input', input);
	const roll = makeRoll('roll', 'result', { gold: "result + (selected('input') ? bonus + 1 : 0)" });
	const reroll = addReroll(roll, 'reroll', {});
	using lookup = spyOn(state.sources, 'get');
	const totals = () => [state.readCounterTotal('result'), state.readCounterTotal('gold')];
	activateReactivity();
	expect(lookup).not.toHaveBeenCalled();

	roll.limit = 2;
	roll.results.push(2);
	roll.skips.push(undefined);
	roll.rollClicks = 1;
	roll.consideredResultPositions.push(0);
	applyContributions(roll);
	expect(totals()).toEqual([2, 3]);
	roll.results.push(4);
	roll.skips.push(undefined);
	roll.rollClicks = 2;
	roll.consideredResultPositions.push(1);
	applyContributions(roll);
	expect(totals()).toEqual([4, 10]);
	roll.results.push(3);
	roll.skips[1] = reroll;
	roll.skips.push(undefined);
	roll.rerollClicks = 1;
	setConsideredPositions(roll, [0, 2]);
	roll.consideredSkips = 1;
	reroll.count = 1;
	applyContributions(roll);
	expect(totals()).toEqual([3, 8]);

	roll.limit = 0;
	setConsideredPositions(roll, []);
	roll.consideredSkips = 0;
	reroll.count = 0;
	applyContributions(roll);
	expect(totals()).toEqual([0, 0]);
	expect(state.contributions.has('gold')).toBe(false);
	// Once the zero count has settled, a change to an amount dependency must neither evaluate nor restore the list.
	lookup.mockClear();
	setInput('bonus', 4);
	expect(lookup).not.toHaveBeenCalled();
	expect(totals()).toEqual([0, 0]);

	roll.limit = 2;
	setConsideredPositions(roll, [0, 2]);
	roll.consideredSkips = 1;
	reroll.count = 1;
	applyContributions(roll);
	expect(lookup).toHaveBeenCalledWith('input');
	expect(totals()).toEqual([3, 16]);
	expect(errors).not.toHaveBeenCalled();
});

test('reads every participating wic-roll and wic-reroll list before writing any counter contribution', () => {
	input.state = { selected: true };
	state.sources.set('input', input);
	const first = makeRoll('first', 'firstResult', { gold: "locked('first') ? 0 : 2", silver: "selected('input') ? 1 : 0" });
	const firstReroll = addReroll(first, 'firstReroll', { gold: "locked('firstReroll') ? 0 : 3" });
	const second = makeRoll('second', 'secondResult', { gold: "locked('second') ? 0 : 4" });
	const secondReroll = addReroll(second, 'secondReroll', { gold: "locked('secondReroll') ? 0 : 5" });
	for (const [roll, reroll] of [[first, firstReroll], [second, secondReroll]] as const) {
		for (const saved of [roll.configuration, reroll.configuration]) {
			saved.state = { locked: false };
			state.sources.set(saved.id!, saved);
		}
		roll.results.push(1, 2);
		roll.skips.push(reroll, undefined);
		roll.consideredResultPositions.push(1);
		roll.rollClicks = 1;
		roll.rerollClicks = 1;
		roll.consideredSkips = 1;
		reroll.count = 1;
	}
	activateReactivity();

	const reads: [string, number][] = [];
	const getSource = state.sources.get.bind(state.sources);
	using lookup = spyOn(state.sources, 'get').mockImplementation(id => {
		// Counter totals are staged until flush, but the active contribution maps change immediately on a write.
		reads.push([id, state.contributions.size]);
		return getSource(id);
	});
	applyRollCounterContributions(state, [first, second]);
	expect(lookup).toHaveBeenCalledTimes(5);
	expect(reads).toEqual(expect.arrayContaining([
		['first', 0], ['input', 0], ['firstReroll', 0], ['second', 0], ['secondReroll', 0],
	]));
	flush();
	expect(state.readCounterTotal('firstResult')).toBe(2);
	expect(state.readCounterTotal('secondResult')).toBe(2);
	expect(state.readCounterTotal('gold')).toBe(14);
	expect(state.readCounterTotal('silver')).toBe(1);
	expect(errors).not.toHaveBeenCalled();
});

test('reset clears the count and last applied amounts after the owner withdraws its lists, allowing reuse', () => {
	const roll = makeRoll('roll', 'gold', { gold: "bonus == 2 ? 'bad' : bonus + 2" });
	const reroll = addReroll(roll, 'reroll', { gold: 'bonus + 4' });
	const rollList = roll.contributions!;
	const rerollList = reroll.contributions!;
	setInput('gold', 9);
	activateReactivity();

	roll.results.push(1, 2, 3);
	roll.skips.push(undefined, reroll, undefined);
	roll.consideredResultPositions.push(0, 2);
	roll.rollClicks = 2;
	roll.rerollClicks = 1;
	roll.consideredSkips = 1;
	reroll.count = 1;
	applyContributions(roll);
	expect(state.readCounterTotal('gold')).toBe(20);

	// The reset caller first pauses evaluation and withdraws the owner's contributions, leaving other owners in place.
	pauseReactivity();
	for (const identity of [roll.resultContribution, rollList.identity, rerollList.identity]) {
		updateCounterContribution(state, identity, 'gold');
	}
	roll.results.length = 0;
	roll.skips.length = 0;
	roll.consideredResultPositions.length = 0;
	roll.rollClicks = 0;
	roll.rerollClicks = 0;
	roll.consideredSkips = 0;
	reroll.count = 0;
	for (const list of [rollList, rerollList]) {
		resetRollContributionList(list);
		expect(list.appliedCount).toBe(0);
		expect(list.appliedAmounts).toBeUndefined();
	}
	activateReactivity();
	expect(state.contributions.get('gold')).toEqual(new Map([[input.element, 9]]));
	setInput('bonus', 2);
	expect(state.readCounterTotal('gold')).toBe(9);
	expect(errors).not.toHaveBeenCalled();
	setInput('bonus');

	// Reapply exactly the previous counts and per-click amounts so a stale application record would suppress the writes.
	roll.results.push(1, 2, 3);
	roll.skips.push(undefined, reroll, undefined);
	roll.consideredResultPositions.push(0, 2);
	roll.rollClicks = 2;
	roll.rerollClicks = 1;
	roll.consideredSkips = 1;
	reroll.count = 1;
	applyContributions(roll);
	expect(state.readCounterTotal('gold')).toBe(20);
	setInput('bonus', 1);
	expect(state.readCounterTotal('gold')).toBe(23);
	expect(errors).not.toHaveBeenCalled();
});

test('disposal withdraws every amount in the list and releases its readers while other lists stay live', () => {
	const roll = makeRoll('roll', 'gold', { gold: 'bonus + 2' });
	const reroll = addReroll(roll, 'reroll', { gold: 'bonus + 2', silver: 'bonus + 4' });
	const rollList = roll.contributions!;
	const rerollList = reroll.contributions!;
	setInput('gold', 9);
	activateReactivity();
	roll.results.push(1, 2);
	roll.skips.push(reroll, undefined);
	roll.consideredResultPositions.push(1);
	roll.rollClicks = 1;
	roll.rerollClicks = 1;
	roll.consideredSkips = 1;
	reroll.count = 1;
	applyContributions(roll);
	const readers = () => state.expressionReaders.readers.get(state.expressionContext);
	expect(readers()?.get('bonus + 2')?.uses).toBe(2);
	expect(readers()?.get('bonus + 4')?.uses).toBe(1);
	expect(state.readCounterTotal('gold')).toBe(15);
	expect(state.readCounterTotal('silver')).toBe(4);

	disposeRollContributionList(state, rerollList);
	lists.delete(rerollList);
	flush();
	expect(state.contributions.get('gold')).toEqual(new Map<Element | RollCounterContribution, number>([
		[input.element, 9], [roll.resultContribution, 2], [rollList.identity, 2],
	]));
	expect(state.readCounterTotal('gold')).toBe(13);
	expect(state.contributions.has('silver')).toBe(false);
	expect(state.readCounterTotal('silver')).toBe(0);
	expect(readers()?.get('bonus + 2')?.uses).toBe(1);
	expect(readers()?.has('bonus + 4')).toBe(false);
	setInput('bonus', 3);
	expect(state.readCounterTotal('gold')).toBe(16);
	expect(state.readCounterTotal('silver')).toBe(0);

	disposeRollContributionList(state, rollList);
	lists.delete(rollList);
	flush();
	expect(readers()).toBeUndefined();
	expect(state.readCounterTotal('gold')).toBe(11);
	setInput('bonus', 4);
	expect(state.readCounterTotal('gold')).toBe(11);
	expect(errors).not.toHaveBeenCalled();
});
