import type { Page, JSHandle, Response } from 'playwright';
import { expect, test } from 'bun:test';
import { browserFixture, hash, monitor, compare } from '../fixtures/browser';

declare global {
	interface Window { fixtureSources: Map<string, Element>; }
}
interface DiagnosticMessage { type: string; args: JSHandle[] }
interface BrowserDiagnostic {
	source: Element;
	attributeName?: string;
	attributeValue?: string | null;
	offendingPart?: string;
	details?: { chain?: string[] };
}

const suite = browserFixture();
const { routes, expectedHash } = suite;
/** The fixture generator builds a finite supplied chain whose source IDs identify each branch and authored depth. */
function suppliedChain(tag: string, count: number, prefix: string, terminal = '<b data-terminal>Finite end</b>') {
	let content = terminal;
	// The authoring helper wraps the terminal from the deepest instance outward, preserving each direct replacement source.
	for (let depth = count; depth >= 1; depth -= 1) {
		const replacement = depth < count || terminal !== ''
			? `<r! for="body">\n${content}\n</r!>` : '';
		content = `<${tag} id="${prefix}-${depth}">\n${replacement}\n</${tag}>`;
	}
	return content;
}

/** The fixture generator supplies the same expansion and dynamic parameter inputs to both saved debug settings. */
function expansionMarkup(keep: boolean) {
	return `
<wic-debug data-initial-debug keep-configurations="${keep ? ' t ' : 'false'}"></wic-debug>
<template id="__first_area_choice_template"></template>
<template id="__second_area_choice_template"></template>
<template id="sample-choice" class="default" title="Default" data-default="saved" scope
	contributions="@points += 2" exclusive="@club" colors="warm: @points > 0" selectable="@ready"
	lock="@lock" force-select="@force" freeze="@freeze" hide="@hide">
	<header>
		<p? for="title"><b>First default</b></p?>
	</header>
	<footer>
		<p? for="title"><i>Second default</i></p?>
	</footer>
	<aside><p? for="empty">Empty default</p?></aside>
	<article id="@inner" scope wic-dynamic="id">
		<a href="#@target/@@target/@@@target" title="@literal" wic-dynamic=" href ; HREF ; missing ; ">Link @text</a>
	</article>
	<wic-show id="@counter" expression="@points" colors="warm: @points > 0" rounding="@rounding"></wic-show>
	<wic-cloner id="@cloner" location="#@target" template="@template" limit="2" mode="sibling" order="before"></wic-cloner>
	<wic-cloner-remover id="@remover" for="@cloner" order="first"></wic-cloner-remover>
	<wic-summary id="@summary" selector="#@target" mode="@mode"></wic-summary>
	<wic-reset id="@reset" mode="@mode"></wic-reset>
	<div id="@target" wic-dynamic="id"></div>
	<wic-clipboard id="@clipboard" expression-test="@points" contributions-test="@points += 1"
		exclusive-test="@club" colors-test="warm: @points > 0" mode="@mode">
		Clipboard text<b data-clipboard-child>Clipboard child</b>
	</wic-clipboard>
	<wic-debug data-copied-debug id="@debug" keep-configurations="${keep ? 'false' : 'true'}"
		scope wic-dynamic="id"></wic-debug>
	<template data-native scope wic-dynamic="id">
		<sample-choice id="@inert" scope></sample-choice>
		<wic-show expression="@@inert" scope></wic-show>
		<p? for="title">Inert default</p?>
	</template>
</template>
<section id="first-area" scope>
	<sample-choice id="@choice" class="authored" title="" contributions="" data-literal="@unchanged">
		<r! for="title"><b>Earlier source</b></r!>
		<div><r! for="title">Nested ignored source</r!></div>
		<r! for="title"><b data-copy="original">Supplied</b></r!>
		<r! for="empty"></r!>
	</sample-choice>
</section>
<section id="second-area" scope>
	<sample-choice id="@choice" data-literal="@unchanged"></sample-choice>
</section>`;
}

function controlMarkup(keep: boolean) {
	return `
<wic-debug keep-configurations="${keep}"></wic-debug>
<section id="controls" scope>
	<wic-cloner-remover data-source="paired-remover" id="@paired" for="@forward" order="first"></wic-cloner-remover>
	<wic-cloner data-source="forward-cloner" id="@forward" location="#controls > #@target" template="@Clone-Choice"
		limit=" 16 + @capacity " mode="sibling" order="before"></wic-cloner>
	<wic-summary data-source="forward-summary" selector="#@target"></wic-summary>
	<wic-cloner data-source="clipboard-child-cloner" location="[data-clipboard-target]" template="@Clone-Choice"></wic-cloner>
	<wic-cloner data-source="clipboard-wrapper-cloner" location="[data-reference-clipboard]"
		template="@Clone-Choice"></wic-cloner>
	<wic-cloner data-source="unmatched-cloner" location="#@no-match" template="@Clone-Choice"></wic-cloner>
	<wic-cloner data-source="missing-location" template="@Clone-Choice"></wic-cloner>
	<wic-cloner data-source="malformed-cloner" id="@malformed" location="#@target[" template="@Clone-Choice"></wic-cloner>
	<wic-cloner data-source="lock-dependent-cloner" location="#@paired.locked" template="@Clone-Choice"></wic-cloner>
	<wic-cloner data-source="error-dependent-cloner" location="#@malformed.error" template="@Clone-Choice"></wic-cloner>
	<wic-cloner data-source="rejected-cloner" location="#@target" template="@clone-choice"
		limit="'2'" mode="@mode" order="@order"></wic-cloner>
	<wic-cloner data-source="missing-template" location="#@target"></wic-cloner>
	<wic-cloner-remover data-source="wrong-target-remover" for="@target" order="@order"></wic-cloner-remover>
	<wic-cloner-remover data-source="missing-target-remover" for="@no-match"></wic-cloner-remover>
	<wic-cloner-remover data-source="unconfigured-remover"></wic-cloner-remover>
	<wic-summary data-source="unmatched-summary" selector="#@no-match"></wic-summary>
	<wic-summary data-source="ordinary-match-summary" selector="#@ordinary"></wic-summary>
	<wic-summary data-source="malformed-summary" selector="["></wic-summary>
	<wic-summary data-source="unconfigured-summary"></wic-summary>
	<wic-reset data-source="scoped-reset" selector="#@target"></wic-reset>
	<wic-reset data-source="malformed-reset" selector="#@target["></wic-reset>
	<wic-reset data-source="empty-reset" selector></wic-reset>
	<wic-clipboard data-reference-clipboard>
		<target-choice data-clipboard-target id="@discarded"></target-choice>
	</wic-clipboard>
	<target-choice id="@target"></target-choice>
	<div id="@ordinary" wic-dynamic="id"></div>
</section>
<template id="_controls_Clone-Choice"></template>
<template id="target-choice"><b>Expanded target</b></template>`;
}

/** Both debug modes exercise receiver validation and retention of reusable strings. */
function parsingMarkup(keep: boolean) {
	return `
<wic-debug keep-configurations="${keep}"></wic-debug>
<template id="parsing-choice" data-source="parsing-template" selectable="true" lock="unknown(@bad)" freeze="1 +"
	contributions="before += 1; bad_points += unknown(@bad); after += round(2.5); {other}"
	exclusive="club; gated: [1]; later: true; {other:exclusive-groups}"
	colors="warm: @points > 0; broken: @points.value; cool: false">
	<wic-show data-source="counter" expression="@points.value" colors="warm: true"></wic-show>
	<a data-parsing-link href="#@target" wic-dynamic="href">Prepared descendant</a>
</template>
<section id="parse-area" scope>
	<parsing-choice data-source="parsing-instance" id="@choice"></parsing-choice>
	<wic-clipboard data-source="clipboard" expression-valid="2 ^ 3 ^ 2"
		expression-bad="unknown(@bad)" contributions-bad="clipboard_points += unknown(@bad)"
		exclusive-bad="club; gated: [1]" colors-bad="broken: @points.value"
		contributions-valid="points += {other:contributions}" exclusive-valid="club; gated: true"
		colors-valid="warm: selected('other') &amp; true"></wic-clipboard>
	<wic-show data-parsing-later expression="{other:expression-value} + ceil(2.5)"></wic-show>
	<wic-clipboard id="other" expression-value="@points" exclusive-groups="imported"></wic-clipboard>
</section>`;
}

/** Both standalone copies and copies in expressions require literal addresses. */
function listCopyValue(attribute: string) {
	const separator = attribute.startsWith('contributions') ? '+=' : ':';
	const target = attribute.startsWith('contributions') ? 'contributions-list'
		: attribute.startsWith('exclusive') ? 'exclusive-list' : 'colors-list';
	return `before ${separator} 1; ({@target}); {'other':'bad name'}; `
		+ `{1:contributions}; {'other':false ? a : b}; {@rules:${target}}; `
		+ `dynamic ${separator} {@rules:@attribute}; after ${separator} true`;
}

const listCopyOwners: [string, string[]][] = [
	['copy-instance', ['contributions', 'exclusive', 'colors']],
	['copy-counter', ['colors']],
	['copy-clipboard', ['contributions-test', 'exclusive-test', 'colors-test']],
];
const invalidScalarCopy = '{@target, @attribute}';
const invalidCopy = 'Expected a copy address with an ID and an attribute name separated by one unquoted colon.';
// The balanced and unclosed invalid addresses must both preserve the valid contribution that follows.
const listCopyGeneric = String.raw`{'bad\xZ1':value}; {:value}; {other:bad;name}; {other:bad; after += 1`;
function listCopyMarkup(keep: boolean) {
	const attributes = (names: string[]) => names.map((name: string) => `${name}="${listCopyValue(name)}"`).join('\n\t');
	return `
<wic-debug keep-configurations="${keep}"></wic-debug>
<template id="copy-choice" data-source="copy-template" selectable="${invalidScalarCopy}"
	${attributes(listCopyOwners[0]![1]!)}>
	<wic-show data-source="copy-counter" expression="${invalidScalarCopy}"
		${attributes(listCopyOwners[1]![1]!)}></wic-show>
	<a data-copy-link href="#@target" wic-dynamic="href">Prepared descendant</a>
</template>
<template id="misc-copy"></template>
<section id="copy-area" scope>
	<copy-choice data-source="copy-instance" id="@choice"></copy-choice>
	<misc-copy id="misc-copies" contributions="{bad-rules:contributions-errors}"></misc-copy>
	<wic-clipboard id="bad-rules" data-source="copy-clipboard" expression-test="${invalidScalarCopy}"
		${attributes(listCopyOwners[2]![1]!)} contributions-errors="${listCopyGeneric}"></wic-clipboard>
	<wic-show data-copy-later expression="{@rules:expression-value}"></wic-show>
	<wic-clipboard id="@rules" expression-value="@points"
		contributions-list="before += 2; imported += 3" exclusive-list="before: false; imported"
		colors-list="before: false; imported: true"></wic-clipboard>
</section>`;
}

const wicFunctionLabels = [
	'selected', 'selectable', 'locked', 'forceSelected', 'frozen', 'hidden', 'round', 'floor', 'ceil',
];
const labelOwners: [string, [string, string][]][] = [
	['label-instance', [['contributions', 'contributions'], ['exclusive', 'groups'], ['colors', 'colors']]],
	['label-counter', [['colors', 'colors']]],
	['label-clipboard', [['contributions-test', 'contributions'], ['exclusive-test', 'groups'], ['colors-test', 'colors']]],
];

/** Shared authored cases keep exact public diagnostics aligned with each supported owner and list format. */
function labelItems(kind: string) {
	const item = (labelText: string, expressionText: string | null = '1', reason?: string) => ({ labelText, expressionText, reason });
	if (kind === 'colors') return [
		item('before'),
		...[
			["'sel\\x65cted'", 'selected'], ["'unselecta\\u0062le'", 'unselectable'],
			["'lo\\143ked'", 'locked'], ["'force\\u{53}elected'", 'forceSelected'], ['frozen', 'frozen'],
		].map(([label, name]) => item(label!, 'unknown(@bad)',
			`Color label "${name}" is reserved for an instance state.`)),
		item("'two'junk", 'unknown(@bad)', 'Invalid quoted color label.'),
		item("bad'quote'", 'unknown(@bad)', 'Invalid quoted color label.'),
		item('two words'), item("'quote\\'s'"), item("'control\\n\\t'"), item("'line\\\ncontinued'"),
		item('true'), item('false'), item('hidden'), item('selectable'), item('after', 'null + this'),
	];
	const invalid = [
		'9bad', "'quoted'", 'true', 'false', '@bad-name', '\\u0067old', '\\u{67}old', 'g\\u006Fld',
	].map((label, index) =>
		item(label!, kind === 'groups' && index === 0 ? null : 'unknown(@bad)'!,
			label === '\\u{67}old' ? invalidCopy
				: kind === 'groups' && label === "'quoted'" ? 'Unsupported function "unknown".' : 'Invalid WIC identifier label.'));
	return [
		item('before'), ...invalid,
		...(kind === 'groups' ? [
			item("'with;colon:'", 'false'), item("''", null), item("'  '", null), item("'@quoted'", null),
			item("'true'", null), item("'false'", null), item("'{source:exclusive}'", null),
			item("'two'junk", 'unknown(@bad)', 'Invalid quoted group label.'),
		] : []),
		...wicFunctionLabels.map(name => kind === 'groups' ? item(name, null)
			: item(name, 'unknown(@bad)', `Counter label "${name}" is reserved for a WIC function.`)),
		item('copy'),
		item('return'), item('class'), item('null', 'null'), item('this', 'this'), item('é'),
		item('after', 'null + this'),
	];
}

function labelAttributeValue(kind: string) {
	const separator = kind === 'contributions' ? '+=' : ':';
	return labelItems(kind).map(({ labelText, expressionText }) => expressionText === null ? labelText
		: `${labelText} ${separator} ${expressionText}`).join('; ');
}

function acceptedLabelValue(kind: string, scopePrefix = '') {
	const separator = kind === 'contributions' ? ' += ' : ': ';
	return labelItems(kind).filter(item => !item.reason).map(({ labelText, expressionText }) => {
		const value = expressionText === null ? labelText : labelText + separator + expressionText;
		return scopePrefix ? value.replaceAll('@', scopePrefix) : value;
	}).join('; ');
}

function labelMarkup(keep: boolean) {
	const attributes = (entries: [string, string][]) => entries.map(([name, kind]) => `${name}="${labelAttributeValue(kind)}"`).join('\n\t');
	return `
<wic-debug keep-configurations="${keep}"></wic-debug>
<template id="label-choice" data-source="label-template" selectable="null + this" ${attributes(labelOwners[0]![1]!)}>
	<wic-show data-source="label-counter" expression="null + this" ${attributes(labelOwners[1]![1]!)}></wic-show>
	<a data-label-link href="#@target" wic-dynamic="href">Prepared descendant</a>
</template>
<section id="label-area" scope>
	<label-choice data-source="label-instance" id="@choice"></label-choice>
	<wic-clipboard data-source="label-clipboard" ${attributes(labelOwners[2]![1]!)}></wic-clipboard>
	<wic-show data-label-later expression="null + this + @points"></wic-show>
</section>`;
}

/** Empty list spellings all supply zero entries, including when an instance has a template default. */
const emptyVariants = [
	{ name: 'bare', value: '' },
	{ name: 'empty', value: '' },
	{ name: 'whitespace', value: ' \t ' },
	{ name: 'separators', value: ' ; \t ;; ' },
].map(({ name, value }) => ({ name, value, suffix: name === 'bare' ? '' : `="${value}"` }));
function emptyConfigurationMarkup(keep: boolean) {
	return `
<wic-debug keep-configurations="${keep}"></wic-debug>
<template id="empty-choice" colors="warm: true"><b>Expanded empty configuration</b>
	<a data-empty-link href="#@target" wic-dynamic="href">Prepared link</a>
</template>
<template id="unconfigured-choice"></template>
<section id="empty-area" scope>
${emptyVariants.map(({ name, suffix }) => `
	<empty-choice data-source="empty-instance-${name}" id="@${name}"
		selectable${name === 'separators' ? '=" "' : suffix} contributions${suffix} exclusive${suffix} colors${suffix}></empty-choice>
	<wic-show data-source="empty-counter-${name}" expression="0" colors${suffix}></wic-show>
	<wic-clipboard data-source="empty-clipboard-${name}"
		contributions-test${suffix} exclusive-test${suffix} colors-test${suffix}></wic-clipboard>`).join('')}
	<empty-choice data-source="inherited-color-instance"></empty-choice>
	<unconfigured-choice data-source="empty-missing-instance"></unconfigured-choice>
	<wic-show data-source="empty-missing-counter"></wic-show>
	<wic-clipboard data-source="empty-missing-clipboard"></wic-clipboard>
	<empty-choice data-source="empty-malformed-instance" contributions="broken" exclusive=":" colors="broken"></empty-choice>
	<wic-show data-source="empty-malformed-counter" expression="0" colors="broken"></wic-show>
	<wic-clipboard data-source="empty-malformed-clipboard"
		contributions-test="broken" exclusive-test=":" colors-test="broken"></wic-clipboard>
</section>`;
}

const fixtures = [
	{ name: 'labels-cleanup', markup: labelMarkup(false) },
	{ name: 'labels-keep', markup: labelMarkup(true) },
	{ name: 'list-copies-cleanup', markup: listCopyMarkup(false) },
	{ name: 'list-copies-keep', markup: listCopyMarkup(true) },
	{ name: 'empty-configurations-cleanup', markup: emptyConfigurationMarkup(false) },
	{ name: 'empty-configurations-keep', markup: emptyConfigurationMarkup(true) },
	{ name: 'parsing-cleanup', markup: parsingMarkup(false) },
	{ name: 'parsing-keep', markup: parsingMarkup(true) },
	{ name: 'expansion-cleanup', markup: expansionMarkup(false) },
	{ name: 'expansion-keep', markup: expansionMarkup(true) },
	{ name: 'controls-cleanup', markup: controlMarkup(false) },
	{ name: 'controls-keep', markup: controlMarkup(true) },
	{
		name: 'template-element-names',
		markup: `
<wic-debug keep-configurations></wic-debug>
<template id="syntax-choice">
	<header><p? for="title">Default title</p?></header>
	<aside><p? for="fallback"><i>Default content</i></p?></aside>
	<section><p? class="without-for">Unchanged</p?></section>
	<footer><placeholder for="title"><b>Ordinary markup</b></placeholder></footer>
</template>
<syntax-choice id="syntax-current">
	<replacement for="title">Old source</replacement>
	<r!>Unnamed source</r!>
	<r! for="title">First source</r!>
	<r! for="title" data-source="syntax-replacement"><strong>Last source</strong></r!>
</syntax-choice>
<syntax-choice id="syntax-legacy"><replacement for="title">Old source</replacement></syntax-choice>`,
	},
	{
		name: 'forwarded-arguments',
		markup: `
<template id="priced-label" arguments="cost" inherit="base-label">
	<arguments amount="cost + 1"></arguments>
</template>
<template id="base-label" unwrap arguments="amount;target">
	<inner-label id="target">
		<arguments value="amount"></arguments>
		<r! for="note"><p? for="note"></p?></r!>
	</inner-label>
</template>
<template id="inner-label" arguments="value">
	<wic-show expression="value"></wic-show><p? for="note"></p?>
</template>
<section id="trip" scope index>
	<priced-label>
		<arguments cost="2" target="@label$"></arguments>
		<r! for="note"><b title="amount">amount</b></r!>
	</priced-label>
</section>`,
	},
	{
		name: 'forwarded-placeholders',
		markup: `
<template id="forward-parent" scope>
	<forward-child id="@child" scope>
		<r! for="body">
			<p? for="forwarded">Parent default</p?>
		</r!>
	</forward-child>
</template>
<template id="forward-child">
	<main><p? for="body">Child default</p?></main>
</template>
<section id="outer-area" scope>
	<forward-parent id="@parent">
		<r! for="forwarded">
			<p? for="body"><a id="@target" href="#@@target" wic-dynamic="id;href">Supplied @text</a></p?>
		</r!>
		<r! for="body"><b>Must not replace supplied placeholder</b></r!>
	</forward-parent>
</section>`,
	},
	{
		name: 'discovery-and-discarded-branches',
		markup: `
<rescued-choice id="rescued"></rescued-choice>
<ordinary-choice id="ordinary"></ordinary-choice>
<native-only data-native-outside></native-only>
<div>
	<template id="Ordinary-Choice"><b>Ordinary declaration</b></template>
</div>
<template id="discard-shell">
	<p? for="body"><unused-cycle></unused-cycle></p?>
</template>
<template id="unused-cycle"><unused-cycle></unused-cycle></template>
<discard-shell id="shell">
	<r! for="unused">
		<template id="ReScUeD-Choice" title="Saved before discard"><b>Rescued declaration</b></template>
	</r!>
	<r! for="body"><strong>Surviving replacement</strong></r!>
</discard-shell>
<rescued-choice id="rescued-after"></rescued-choice>
<template data-native-container>
	<template id="native-only" title="Never discovered"><b>Native declaration</b></template>
	<unused-cycle scope contributions="@@inert"></unused-cycle>
	<a href="#@inert" wic-dynamic="href">Inert link</a>
</template>`,
	},
	{
		name: 'finite-depth-100',
		markup: `
<wic-debug keep-configurations></wic-debug>
<template id="finite-choice" selectable="true">
	<p? for="body">
		<finite-choice>
			<r! for="body">
				<p? for="rest"><b data-terminal>Default end</b></p?>
			</r!>
		</finite-choice>
	</p?>
</template>
${suppliedChain('finite-choice', 99, 'finite', '')}`,
	},
	{
		name: 'finite-depth-101-distinct',
		markup: `<wic-debug keep-configurations></wic-debug><step-1></step-1>\n` + Array.from({ length: 101 }, (_, index) => {
			const depth = 101 - index;
			const child = depth === 100 ? `
	<step-101 scope contributions="@untouched">
		<wic-show expression="@untouched" scope></wic-show>
		<a href="#@untouched" wic-dynamic="href">Untouched</a>
	</step-101>` : depth < 101 ? `\n\t<step-${depth + 1}></step-${depth + 1}>` : '\n\t<b>Finite end</b>';
			return `<template id="StEp-${depth}" title="Saved" selectable="true">${child}\n</template>`;
		}).join('\n'),
	},
	{
		name: 'direct-and-growing-recursion',
		markup: `
<wic-debug keep-configurations></wic-debug>
<template id="direct-choice" selectable="true">
	<p>Started</p>
	<direct-choice contributions="points += 1"><b>Authored refusal content</b></direct-choice>
</template>
<template id="growing-choice" selectable="true">
	<growing-choice>
		<r! for="body">
			<div>
				<p? for="body"><b>Seed</b></p?>
			</div>
		</r!>
	</growing-choice>
</template>
<direct-choice data-root="direct"></direct-choice>
<growing-choice data-root="growing"></growing-choice>`,
	},
	{
		name: 'alternating-recursion',
		markup: `
<template id="choice-a" selectable="true">
	<h2>A</h2>
	<choice-b class="authored"><b>Unexpanded</b></choice-b>
</template>
<template id="choice-b" contributions="points += 1">
	<h3>B</h3>
	<choice-a class="authored"><b>Unexpanded</b></choice-a>
</template>
<choice-a data-root="alternating"></choice-a>`,
	},
	{
		name: 'sibling-and-independent-branches',
		markup: `
<wic-debug keep-configurations></wic-debug>
<template id="branch-choice" selectable="true"><p? for="body">Default end</p?></template>
<branch-choice id="parent">
	<r! for="body">
		<section>
${suppliedChain('branch-choice', 100, 'left')}
		</section>
		<section>
${suppliedChain('branch-choice', 100, 'right')}
		</section>
	</r!>
</branch-choice>
${suppliedChain('branch-choice', 100, 'later')}`,
	},
	{
		name: 'scope-diagnostics',
		markup: `
<template id="diagnostic-choice" contributions="@tokens += 1"><b>Expanded despite errors</b></template>
<a data-source="ordinary" id="original-link" scope=" ignored " href="#@@missing/@also"
	wic-dynamic="href;HREF;missing">Original link</a>
<diagnostic-choice data-source="instance" id="@choice"></diagnostic-choice>
<section data-source="valued" scope=" "><b>Automatic scope ID</b></section>
<section id="valid-area" scope>
	<diagnostic-choice id="@valid"></diagnostic-choice>
	<a data-valid href="#@valid" title="@literal" wic-dynamic="href">Valid</a>
</section>
<section id="" scope>
	<a data-empty href="#@valid" wic-dynamic="href">Empty scope</a>
</section>`,
	},
];

/** Each fixture includes an ordinary completion marker after its authored content to expose the end of preparation. */
function fixtureHtml(fixture: typeof fixtures[number]) {
	return `<!doctype html>
<html lang="en">
<head>
	<meta charset="utf-8" />
	<link rel="icon" href="data:," />
	<title>WIC preparation: ${fixture.name}</title>
	<script defer src="/wic.min.js"></script>
</head>
<body>
${fixture.markup}
<script>
	window.fixtureSources = new Map(Array.from(document.querySelectorAll('[data-source]'),
		element => [element.getAttribute('data-source'), element]));
</script>
<section id="completion-scope" scope>
	<span data-completion data-ready="@done" wic-dynamic="data-ready"></span>
</section>
</body>
</html>`;
}

/** The observer checks public DOM results without importing product modules or exposing a production test API. */
async function observe(page: Page, name: string) {
	return page.evaluate(({ name, labelValues, copyClipboardValues, emptyClipboardValues }) => {
		// Keep only the first mismatch. Several fields can share a public behavior label.
		let evaluated = 0;
		let mismatch: { label: string; actual: unknown; expected: unknown } | undefined;
		const check = (label: string, actual: unknown, ...target: [unknown] | []) => {
			evaluated++;
			const expected = target.length ? target[0] : true;
			const value = target.length ? actual : Boolean(actual);
			if (value !== expected) mismatch ??= { label, actual: value, expected };
		};
		const attr = (element: Element | null | undefined, name: string) => element?.getAttribute(name);
		const retained = (element: Element | null | undefined, attribute: string, expected: string, keep: boolean) =>
			attr(element, attribute) === (keep ? expected : null);
		const all = (selector: string) => [...document.querySelectorAll(selector)];
		if (name === 'template-element-names') {
			const template = document.querySelector<HTMLTemplateElement>('template#syntax-choice')!;
			const placeholder = template.content.querySelector('p\\?[for="title"]');
			const source = window.fixtureSources.get('syntax-replacement');
			const current = document.getElementById('syntax-current')!;
			const legacy = document.getElementById('syntax-legacy')!;
			check('nativePlaceholderLocalName', placeholder?.localName, 'p?');
			check('nativeReplacementLocalName', source?.localName, 'r!');
			check('escapedReplacementSelector', source?.matches('r\\![for]'));
			check('lastDirectReplacement', current.querySelector('header strong')?.textContent, 'Last source');
			check('fallbackContent', current.querySelector('aside i')?.textContent, 'Default content');
			check('missingForRetained', current.querySelector('section > p\\?')?.textContent, 'Unchanged');
			check('oldPlaceholderIsOrdinaryMarkup', current.querySelector('footer > placeholder b')?.textContent, 'Ordinary markup');
			check('oldReplacementIsIgnored', legacy.querySelector('header')?.textContent, 'Default title');
		} else if (name === 'expansion-cleanup' || name === 'expansion-keep') {
			const keep = name === 'expansion-keep';
			const first = document.querySelector('section#first-area > sample-choice');
			const second = document.querySelector('section#second-area > sample-choice');
			check('resolvedInstanceIds', first!.id, '_first_area_choice');
			check('resolvedInstanceIds', second!.id, '_second_area_choice');
			check('defaultsAndEmptyOverrides first@class', attr(first, 'class'), 'authored unselectable');
			check('defaultsAndEmptyOverrides first@title', attr(first, 'title'), '');
			check('defaultsAndEmptyOverrides first@contributions', attr(first, 'contributions'), keep ? '' : null);
			check('defaultsAndEmptyOverrides first@data-default', attr(first, 'data-default'), 'saved');
			check('defaultsAndEmptyOverrides second@class', attr(second, 'class'), 'default unselectable');
			check('defaultsAndEmptyOverrides second@title', attr(second, 'title'), 'Default');
			check('defaultsAndEmptyOverrides second@contributions',
				attr(second, 'contributions'), keep ? '_second_area_points += 2' : null);
			check('directLastReplacementWins', first!.querySelector('header b')?.textContent, 'Supplied');
			check('directLastReplacementWins', first!.querySelector('footer b')?.textContent, 'Supplied');
			check('distinctDefaultsAndEmptySource', second!.querySelector('header b')?.textContent, 'First default');
			check('distinctDefaultsAndEmptySource', second!.querySelector('footer i')?.textContent, 'Second default');
			check('distinctDefaultsAndEmptySource', first!.querySelector('aside')?.textContent, '');
			check('distinctDefaultsAndEmptySource', second!.querySelector('aside')?.textContent, 'Empty default');
			for (const [instance, outer] of [[first!, 'first_area'], [second!, 'second_area']] as const) {
				const outerPrefix = `_${outer}_`;
				const instancePrefix = `__${outer}_choice_`;
				const innerId = `${instancePrefix}inner`;
				const article = instance!.querySelector('article');
				const link = article!.querySelector('a');
				check(`${outer}:nestedScopes`, article!.id, innerId);
				check(`${outer}:nestedScopes`,
					attr(link, 'href'), `#_${innerId}_target/${instancePrefix}target/${outerPrefix}target`);
				check(`${outer}:ordinaryOptIn`, attr(link, 'title'), '@literal');
				check(`${outer}:ordinaryOptIn`, link!.textContent, 'Link @text');
				check(`${outer}:ordinaryOptIn`, attr(instance, 'data-literal'), '@unchanged');
				check(`${outer}:instanceSurfaces`, ['selectable', 'lock', 'force-select', 'freeze', 'hide']
					.every(attribute => retained(instance, attribute, `${outerPrefix}${attribute === 'selectable' ? 'ready'
						: attribute === 'force-select' ? 'force' : attribute}`, keep)));
				check(`${outer}:instanceSurfaces`, attr(instance, 'exclusive'), keep ? `${outerPrefix}club` : null);
				check(`${outer}:instanceSurfaces`, attr(instance, 'colors'), keep ? `warm: ${outerPrefix}points > 0` : null);
				const counter = instance!.querySelector('wic-show');
				const cloner = instance!.querySelector('wic-cloner');
				const remover = instance!.querySelector('wic-cloner-remover');
				const summary = instance!.querySelector('wic-summary');
				const reset = instance!.querySelector('wic-reset');
				const clipboard = instance!.querySelector('wic-clipboard');
				check(`${outer}:providedIds`, ([
					[counter, 'counter'], [cloner, 'cloner'], [remover, 'remover'],
					[summary, 'summary'], [reset, 'reset'],
				] as const).every(([element, suffix]) => element!.id === `${instancePrefix}${suffix}`));
				check(`${outer}:providedDynamicSurfaces`,
					attr(counter, 'expression'), keep ? `${instancePrefix}points` : null);
				check(`${outer}:providedDynamicSurfaces`,
					attr(counter, 'colors'), keep ? `warm: ${instancePrefix}points > 0` : null);
				check(`${outer}:providedDynamicSurfaces`, attr(cloner, 'location'), keep ? `#${instancePrefix}target` : null);
				check(`${outer}:providedDynamicSurfaces`, attr(cloner, 'template'), keep ? `${instancePrefix}template` : null);
				check(`${outer}:providedDynamicSurfaces`, attr(remover, 'for'), keep ? `${instancePrefix}cloner` : null);
				check(`${outer}:providedDynamicSurfaces`, attr(summary, 'selector'), keep ? `#${instancePrefix}target` : null);
				check(`${outer}:clipboardPresentation`, keep ? clipboard?.id === `${instancePrefix}clipboard`
					&& attr(clipboard, 'expression-test') === '@points'
					&& attr(clipboard, 'contributions-test') === '@points += 1'
					&& attr(clipboard, 'exclusive-test') === '@club'
					&& attr(clipboard, 'colors-test') === 'warm: @points > 0'
					&& attr(clipboard, 'mode') === '@mode'
					&& clipboard.childNodes.length === 0 : !clipboard);
				check(`${outer}:clipboardChildrenDiscarded`, !instance!.querySelector('[data-clipboard-child]'));
				check(`${outer}:clipboardChildrenDiscarded`, !instance!.textContent.includes('Clipboard text'));
				check(`${outer}:providedFixedSettings`, attr(cloner, 'limit'), keep ? '2' : null);
				check(`${outer}:providedFixedSettings`, attr(cloner, 'mode'), keep ? 'sibling' : null);
				check(`${outer}:providedFixedSettings`, attr(cloner, 'order'), keep ? 'before' : null);
				check(`${outer}:providedFixedSettings`, attr(remover, 'order'), keep ? 'first' : null);
				check(`${outer}:excludedValues`, attr(counter, 'rounding'), '@rounding');
				check(`${outer}:excludedValues`, [summary, reset].every(element => attr(element, 'mode') === '@mode'));
				check(`${outer}:processedDirectivePolicy`, [instance, article ].every(element => element!.hasAttribute('scope') === keep));
				check(`${outer}:processedDirectivePolicy`, link!.hasAttribute('wic-dynamic'), keep);
				check(`${outer}:processedDirectivePolicy`, article!.hasAttribute('wic-dynamic'), keep);
				const debug = instance!.querySelector('[data-copied-debug]');
				check(`${outer}:copiedDebugIsNotEvaluated`, debug!.id, '@debug');
				check(`${outer}:copiedDebugIsNotEvaluated`, attr(debug, 'keep-configurations'), (keep ? 'false' : 'true'));
				check(`${outer}:copiedDebugIsNotEvaluated`, attr(debug, 'wic-dynamic'), 'id');
				check(`${outer}:copiedDebugIsNotEvaluated`, debug!.hasAttribute('scope'), keep);
				const native = instance!.querySelector<HTMLTemplateElement>('template[data-native]');
				const inert = native!.content.querySelector('sample-choice');
				check(`${outer}:nativeContentInert`, native!.hasAttribute('scope'));
				check(`${outer}:nativeContentInert`, attr(native, 'wic-dynamic'), 'id');
				check(`${outer}:nativeContentInert`, inert!.id, '@inert');
				check(`${outer}:nativeContentInert`, inert!.hasAttribute('scope'));
				check(`${outer}:nativeContentInert`, !inert!.hasAttribute('class'));
				check(`${outer}:nativeContentInert`, attr(native!.content.querySelector('wic-show'), 'expression'), '@@inert');
				check(`${outer}:nativeContentInert`, native!.content.querySelector('p\\?')?.textContent, 'Inert default');
				check(`${outer}:consumedWrappersRemoved`, !instance!.querySelector('r\\!, p\\?'));
			}
			check('initialDebugSettingSaved', all('[data-initial-debug]').length, Number(keep));
			check('initialDebugSettingSaved', all('[data-copied-debug]').length, 2);
			check('initialDebugSettingSaved', all('#first-area, #second-area').every(element => element.hasAttribute('scope') === keep));
			// The page changes one supplied clone so the harness can observe independence from its sibling and saved declaration.
			first!.querySelector('header b')!.textContent = 'Changed';
			first!.querySelector('header b')!.setAttribute('data-copy', 'changed');
			const declaration = document.querySelector<HTMLTemplateElement>('template#sample-choice');
			check('independentContentCopies', first!.querySelector('footer b')?.textContent, 'Supplied');
			check('independentContentCopies first.querySelector(footer b@data-copy',
				attr(first!.querySelector('footer b'), 'data-copy'), 'original');
			check('independentContentCopies', second!.querySelector('header b')?.textContent, 'First default');
			check('independentContentCopies', !keep || declaration?.content.querySelector('header p\\? b')?.textContent === 'First default');
			check('savedDeclarationPresentation', keep ? attr(declaration, 'contributions') === '@points += 2'
				&& declaration!.content.querySelector('article')!.id === '@inner'
				&& attr(declaration!.content.querySelector('article a'), 'href') === '#@target/@@target/@@@target'
				: declaration === null);
		} else if (name === 'controls-cleanup' || name === 'controls-keep') {
			const keep = name === 'controls-keep';
			const source = (marker: string) => document.querySelector(`[data-source="${marker}"]`);
			const isLocked = (marker: string) => source(marker)!.classList.contains('locked');
			const hasError = (marker: string) => source(marker)!.classList.contains('error');
			const forward = source('forward-cloner');
			const target = document.getElementById('_controls_target');
			check('forwardReferencesUseFinalIdsAndSavedDeclaration', forward!.id, '_controls_forward');
			check('forwardReferencesUseFinalIdsAndSavedDeclaration', target?.querySelector('b')?.textContent, 'Expanded target');
			check('forwardReferencesUseFinalIdsAndSavedDeclaration', Boolean(document.getElementById('_controls_Clone-Choice')), keep);
			check('forwardReferencesUseFinalIdsAndSavedDeclaration', !isLocked('forward-cloner'));
			check('forwardReferencesUseFinalIdsAndSavedDeclaration', !hasError('forward-cloner'));
			check('forwardReferencesUseFinalIdsAndSavedDeclaration paired-remover@for',
				attr(source('paired-remover'), 'for'), keep ? '_controls_forward' : null);
			check('forwardReferencesUseFinalIdsAndSavedDeclaration forward-summary@selector',
				attr(source('forward-summary'), 'selector'), keep ? '#_controls_target' : null);
			check('referencesResolveAfterClipboardCleanup', hasError('clipboard-child-cloner'));
			check('referencesResolveAfterClipboardCleanup', hasError('clipboard-wrapper-cloner'), !keep);
			check('referencesResolveAfterClipboardCleanup', !isLocked('clipboard-child-cloner'));
			check('referencesResolveAfterClipboardCleanup', !isLocked('clipboard-wrapper-cloner'));
			check('referencesResolveAfterClipboardCleanup', !document.querySelector('[data-clipboard-target]'));
			check('referencesResolveAfterClipboardCleanup', Boolean(document.querySelector('[data-reference-clipboard]')), keep);
			check('referencesResolveBeforeLockAndErrorClassesAreApplied', isLocked('paired-remover'));
			check('referencesResolveBeforeLockAndErrorClassesAreApplied', hasError('malformed-cloner'));
			check('referencesResolveBeforeLockAndErrorClassesAreApplied', !isLocked('malformed-cloner'));
			check('referencesResolveBeforeLockAndErrorClassesAreApplied', hasError('lock-dependent-cloner'));
			check('referencesResolveBeforeLockAndErrorClassesAreApplied', hasError('error-dependent-cloner'));
			check('referencesResolveBeforeLockAndErrorClassesAreApplied', !isLocked('lock-dependent-cloner'));
			check('referencesResolveBeforeLockAndErrorClassesAreApplied', !isLocked('error-dependent-cloner'));
			check('referencesResolveBeforeLockAndErrorClassesAreApplied lock-dependent-cloner@location',
				attr(source('lock-dependent-cloner'), 'location'), keep ? '#_controls_paired.locked' : null);
			check('referencesResolveBeforeLockAndErrorClassesAreApplied error-dependent-cloner@location',
				attr(source('error-dependent-cloner'), 'location'), keep ? '#_controls_malformed.error' : null);
			check('acceptedSettingsFollowRetention', Object.entries({
				location: '#controls > #_controls_target', template: '_controls_Clone-Choice', limit: '16 + _controls_capacity',
				mode: 'sibling', order: 'before',
			}).every(([attribute, value]) => retained(forward, attribute, value, keep)));
			check('acceptedSettingsFollowRetention paired-remover@order',
				attr(source('paired-remover'), 'order'), keep ? 'first' : null);
			check('acceptedSettingsFollowRetention scoped-reset@selector',
				attr(source('scoped-reset'), 'selector'), keep ? '#_controls_target' : null);
			check('acceptedSettingsFollowRetention empty-reset@selector',
				attr(source('empty-reset'), 'selector'), keep ? '' : null);
			check('wellFormedSelectorsWithoutEligibleMatchesAreRetained', hasError('unmatched-cloner'));
			check('wellFormedSelectorsWithoutEligibleMatchesAreRetained', !isLocked('unmatched-cloner'));
			check('wellFormedSelectorsWithoutEligibleMatchesAreRetained', !hasError('unmatched-summary'));
			check('wellFormedSelectorsWithoutEligibleMatchesAreRetained', !hasError('ordinary-match-summary'));
			check('wellFormedSelectorsWithoutEligibleMatchesAreRetained unmatched-cloner@location',
				attr(source('unmatched-cloner'), 'location'), keep ? '#_controls_no-match' : null);
			check('wellFormedSelectorsWithoutEligibleMatchesAreRetained unmatched-summary@selector',
				attr(source('unmatched-summary'), 'selector'), keep ? '#_controls_no-match' : null);
			check('wellFormedSelectorsWithoutEligibleMatchesAreRetained ordinary-match-summary@selector',
				attr(source('ordinary-match-summary'), 'selector'), keep ? '#_controls_ordinary' : null);
			check('missingLocationAndTemplateMarkClonersAsErrors', hasError('missing-location'));
			check('missingLocationAndTemplateMarkClonersAsErrors', !isLocked('missing-location'));
			check('missingLocationAndTemplateMarkClonersAsErrors', !source('missing-location')!.hasAttribute('location'));
			check('missingLocationAndTemplateMarkClonersAsErrors', hasError('missing-template'));
			check('missingLocationAndTemplateMarkClonersAsErrors', !isLocked('missing-template'));
			check('missingLocationAndTemplateMarkClonersAsErrors', !source('missing-template')!.hasAttribute('template'));
			check('malformedSelectorsAreRemoved', !source('malformed-cloner')!.hasAttribute('location'));
			check('malformedSelectorsAreRemoved', !source('malformed-reset')!.hasAttribute('selector'));
			check('malformedSelectorsAreRemoved', hasError('malformed-summary'));
			check('malformedSelectorsAreRemoved', !source('malformed-summary')!.hasAttribute('selector'));
			check('malformedSelectorsAreRemoved', hasError('unconfigured-summary'));
			check('malformedSelectorsAreRemoved', !source('unconfigured-summary')!.hasAttribute('selector'));
			check('rejectedClonerSettingsAreRemoved', hasError('rejected-cloner'));
			check('rejectedClonerSettingsAreRemoved', !isLocked('rejected-cloner'));
			check('rejectedClonerSettingsAreRemoved rejected-cloner@location',
				attr(source('rejected-cloner'), 'location'), keep ? '#_controls_target' : null);
			check('rejectedClonerSettingsAreRemoved', ['template', 'mode', 'order'].every(attribute => !source('rejected-cloner')!.hasAttribute(attribute)));
			check('invalidLimitResultRetainsAcceptedExpression rejected-cloner@limit',
				attr(source('rejected-cloner'), 'limit'), keep ? "'2'" : null);
			check('pairedRemoverWithNoClonesIsLocked', isLocked('paired-remover'));
			check('unpairedRemoversHaveErrors', ['wrong-target-remover', 'missing-target-remover', 'unconfigured-remover']
				.every(marker => hasError(marker) && !isLocked(marker)
					&& !source(marker)!.hasAttribute('for') && !source(marker)!.hasAttribute('order')));
			check('internalDefaultsAreNotPublished', ['limit', 'mode', 'order']
				.every(attribute => !source('clipboard-wrapper-cloner')!.hasAttribute(attribute)));
		} else if (name === 'empty-configurations-cleanup' || name === 'empty-configurations-keep') {
			const keep = name === 'empty-configurations-keep';
			for (const [variant, saved] of emptyClipboardValues) {
				const instance = document.querySelector(`[data-source="empty-instance-${variant}"]`);
				const counter = document.querySelector(`[data-source="empty-counter-${variant}"]`);
				const clipboard = document.querySelector(`[data-source="empty-clipboard-${variant}"]`);
				check(`${variant}:presenceOnlySelectablePresentation`, attr(instance, 'selectable'), keep ? '' : null);
				check(`${variant}:emptyListPresentation`, ['contributions', 'exclusive', 'colors']
					.every(attribute => retained(instance, attribute, '', keep)));
				check(`${variant}:emptyListPresentation`, attr(counter, 'colors'), keep ? '' : null);
				check(`${variant}:clipboardKeepsSavedStrings`, keep ? ['contributions-test', 'exclusive-test', 'colors-test']
					.every(attribute => attr(clipboard, attribute) === saved) : !clipboard);
				check(`${variant}:emptyColorsOverrideDefault`, !instance!.classList.contains('warm'));
				check(`${variant}:preparationContinues`, instance!.id, `_empty_area_${variant}`);
				check(`${variant}:preparationContinues`, instance!.querySelector('b')?.textContent, 'Expanded empty configuration');
				check(`${variant}:preparationContinues`,
					attr(instance!.querySelector('[data-empty-link]'), 'href'), '#_empty_area_target');
				check(`${variant}:preparationContinues`, instance!.querySelector('[data-empty-link]')!.hasAttribute('wic-dynamic'), keep);
			}
			const inherited = document.querySelector('[data-source="inherited-color-instance"]');
			check('absentColorsInheritDefault', inherited!.classList.contains('warm'));
			check('absentColorsInheritDefault inherited@colors',
				attr(inherited, 'colors'), keep ? 'warm: true' : null);
			check('missingConfigurationsStayAbsent', all('[data-source^="empty-missing-"]').length, (keep ? 3 : 2));
			check('missingConfigurationsStayAbsent', all('[data-source^="empty-missing-"]').every(element =>
					['selectable', 'lock', 'contributions', 'exclusive', 'colors', 'expression',
						'contributions-test', 'exclusive-test', 'colors-test']
						.every(attribute => !element.hasAttribute(attribute))));
			check('savedDebugPolicyStillApplies', document.getElementById('empty-area')!.hasAttribute('scope'), keep);
			check('savedDebugPolicyStillApplies', document.querySelectorAll('wic-debug').length, Number(keep));
		} else if (name === 'labels-cleanup' || name === 'labels-keep') {
			const keep = name === 'labels-keep';
			const instance = document.querySelector('[data-source="label-instance"]');
			const counter = instance!.querySelector('[data-source="label-counter"]');
			const link = instance!.querySelector('[data-label-link]');
			for (const { owner, attribute, value } of labelValues) {
				const element = document.querySelector(`[data-source="${owner}"]`);
				check(`${owner}:${attribute}:attributePresentation`, element ? retained(element, attribute, value, keep) : !keep && owner !== 'label-instance' && owner !== 'label-counter');
			}
			check('nullAndThisScalarExpressionsAccepted instance@selectable',
				attr(instance, 'selectable'), keep ? 'null + this' : null);
			check('nullAndThisScalarExpressionsAccepted counter@expression',
				attr(counter, 'expression'), keep ? 'null + this' : null);
			check('descendantsAndLaterOwnersPreparedAfterLabelErrors', instance!.id, '_label_area_choice');
			check('descendantsAndLaterOwnersPreparedAfterLabelErrors link@href',
				attr(link, 'href'), '#_label_area_target');
			check('descendantsAndLaterOwnersPreparedAfterLabelErrors', link!.hasAttribute('wic-dynamic'), keep);
			check('descendantsAndLaterOwnersPreparedAfterLabelErrors',
				attr(document.querySelector('[data-label-later]'), 'expression'), keep ? 'null + this + _label_area_points' : null);
			check('savedDebugPolicyStillApplies', document.getElementById('label-area')!.hasAttribute('scope'), keep);
			check('savedDebugPolicyStillApplies', document.querySelectorAll('wic-debug').length, Number(keep));
		} else if (name === 'list-copies-cleanup' || name === 'list-copies-keep') {
			const keep = name === 'list-copies-keep';
			const instance = document.querySelector('[data-source="copy-instance"]');
			const counter = instance!.querySelector('[data-source="copy-counter"]');
			const clipboard = document.querySelector('[data-source="copy-clipboard"]');
			const link = instance!.querySelector('[data-copy-link]');
			check('invalidScalarCopiesRemoved', !instance!.hasAttribute('selectable'));
			check('invalidScalarCopiesRemoved', !counter!.hasAttribute('expression'));
			check('providedReceiverShowsCopyError', counter!.classList.contains('error'));
			const sameEntries = (element: Element | null | undefined, attribute: string, expected: string) => {
				const value = attr(element, attribute);
				return keep ? value != null && value.split('; ').sort().join('; ') === expected.split('; ').sort().join('; ')
					: value === null;
			};
			for (const [attribute, expected] of [
				['contributions', 'before += 2; imported += 3; after += true'],
				['exclusive', 'before: false; imported; after: true'],
				['colors', 'before: false; imported: true; after: true'],
			]) check(`receiver:${attribute}:copyResolved`, sameEntries(instance, attribute!, expected!));
			check('counterListCopyResolved', sameEntries(counter, 'colors', 'before: false; imported: true; after: true'));
			check('clipboardKeepsSavedStrings', keep
				? copyClipboardValues.every(([attribute, value]) => attr(clipboard, attribute!) === value) : !clipboard);
			check('malformedAddressesInCopiedListPreserveValidItem',
				retained(document.getElementById('misc-copies'), 'contributions', 'after += 1', keep));
			check('descendantsAndLaterOwnersPreparedAfterCopyErrors', instance!.id, '_copy_area_choice');
			check('descendantsAndLaterOwnersPreparedAfterCopyErrors link@href',
				attr(link, 'href'), '#_copy_area_target');
			check('descendantsAndLaterOwnersPreparedAfterCopyErrors', link!.hasAttribute('wic-dynamic'), keep);
			check('descendantsAndLaterOwnersPreparedAfterCopyErrors',
				attr(document.querySelector('[data-copy-later]'), 'expression'), keep ? '_copy_area_points' : null);
			check('savedDebugPolicyStillApplies', document.getElementById('copy-area')!.hasAttribute('scope'), keep);
			check('savedDebugPolicyStillApplies', document.querySelectorAll('wic-debug').length, Number(keep));
		} else if (name === 'parsing-cleanup' || name === 'parsing-keep') {
			const keep = name === 'parsing-keep';
			const instance = document.querySelector('[data-source="parsing-instance"]');
			const counter = instance!.querySelector('[data-source="counter"]');
			const clipboard = document.querySelector('[data-source="clipboard"]');
			const link = instance!.querySelector('[data-parsing-link]');
			check('onlyAcceptedConfigurationsRemain', instance!.id, '_parse_area_choice');
			check('onlyAcceptedConfigurationsRemain', !instance!.hasAttribute('lock'));
			check('onlyAcceptedConfigurationsRemain', !instance!.hasAttribute('freeze'));
			check('onlyAcceptedConfigurationsRemain instance@contributions',
				attr(instance, 'contributions'), keep ? 'before += 1; after += round(2.5)' : null);
			check('onlyAcceptedConfigurationsRemain instance@exclusive',
				attr(instance, 'exclusive'), keep ? 'club; later: true; imported' : null);
			check('onlyAcceptedConfigurationsRemain instance@colors',
				attr(instance, 'colors'), keep ? 'warm: _parse_area_points > 0; cool: false' : null);
			check('descendantsPreparedAfterOwnerErrors', !counter!.hasAttribute('expression'));
			check('descendantsPreparedAfterOwnerErrors link@href', attr(link, 'href'), '#_parse_area_target');
			check('descendantsPreparedAfterOwnerErrors', link!.hasAttribute('wic-dynamic'), keep);
			check('clipboardKeepsSavedStrings', keep ? attr(clipboard, 'expression-bad') === 'unknown(@bad)'
				&& attr(clipboard, 'contributions-bad') === 'clipboard_points += unknown(@bad)'
				&& attr(clipboard, 'exclusive-bad') === 'club; gated: [1]'
				&& attr(clipboard, 'colors-bad') === 'broken: @points.value' && attr(clipboard, 'expression-valid') === '2 ^ 3 ^ 2'
				&& attr(clipboard, 'contributions-valid') === 'points += {other:contributions}'
				&& attr(clipboard, 'exclusive-valid') === 'club; gated: true'
				&& attr(clipboard, 'colors-valid') === "warm: selected('other') & true" : !clipboard);
			check('validConfigurationsAndLaterOwnersRemain instance@selectable',
				attr(instance, 'selectable'), keep ? 'true' : null);
			check('validConfigurationsAndLaterOwnersRemain',
				attr(document.querySelector('[data-parsing-later]'), 'expression'), keep ? '_parse_area_points + ceil(2.5)' : null);
			check('savedDebugPolicyStillApplies', document.getElementById('parse-area')!.hasAttribute('scope'), keep);
			check('savedDebugPolicyStillApplies', document.querySelectorAll('wic-debug').length, Number(keep));
		} else if (name === 'forwarded-arguments') {
			const label = document.getElementById('_trip_label0');
			check('promotedScopedId', label?.matches('#trip > inner-label'));
			check('promotedScopedId', !document.querySelector('priced-label'));
			check('nestedValue', label?.querySelector('wic-show')?.textContent, '3');
			const note = label?.querySelector('b');
			check('suppliedAttributeOnly note@title', attr(note, 'title'), '2 + 1');
			check('suppliedAttributeOnly', note?.textContent, 'amount');
		} else if (name === 'forwarded-placeholders') {
			const parent = document.querySelector('forward-parent');
			const child = parent!.querySelector('forward-child');
			const supplied = child!.querySelector('main > p\\?');
			const link = supplied?.querySelector('a');
			check('forwardedScopeIds', parent!.id, '_outer_area_parent');
			check('forwardedScopeIds', child!.id, '__outer_area_parent_child');
			check('suppliedPlaceholderRetained supplied@for', attr(supplied, 'for'), 'body');
			check('suppliedPlaceholderRetained', link?.textContent, 'Supplied @text');
			check('suppliedPlaceholderRetained', child!.querySelectorAll('p\\?').length, 1);
			check('forwardedDynamicContent', link?.id, '___outer_area_parent_child_target');
			check('forwardedDynamicContent link@href', attr(link, 'href'), '#__outer_area_parent_target');
			check('forwardingWrappersConsumed', !parent!.querySelector('r\\!'));
			check('forwardingWrappersConsumed', !parent!.querySelector('b'));
			check('forwardingWrappersConsumed', !parent!.hasAttribute('scope'));
			check('forwardingWrappersConsumed', !child!.hasAttribute('scope'));
			check('forwardingWrappersConsumed', !link!.hasAttribute('wic-dynamic'));
		} else if (name === 'discovery-and-discarded-branches') {
			check('initialDeclarationsSaved', document.querySelector('#rescued b')?.textContent, 'Rescued declaration');
			check('initialDeclarationsSaved #rescued@title',
				attr(document.querySelector('#rescued'), 'title'), 'Saved before discard');
			check('initialDeclarationsSaved', document.querySelector('#rescued-after b')?.textContent, 'Rescued declaration');
			check('initialDeclarationsSaved',
				attr(document.querySelector('#rescued-after'), 'title'), 'Saved before discard');
			check('initialDeclarationsSaved', document.querySelector('#ordinary b')?.textContent, 'Ordinary declaration');
			check('unusedAndDiscardedCyclesNotReached', document.querySelector('#shell strong')?.textContent, 'Surviving replacement');
			check('unusedAndDiscardedCyclesNotReached', !document.querySelector('#shell unused-cycle, #shell r\\!, #shell template'));
			check('unusedAndDiscardedCyclesNotReached', !document.querySelector<HTMLTemplateElement>('template#ReScUeD-Choice'));
			const native = document.querySelector<HTMLTemplateElement>('template[data-native-container]');
			const cyclic = native!.content.querySelector('unused-cycle');
			check('nativeDeclarationsUndiscovered', !document.querySelector('[data-native-outside]')!.hasAttribute('id'));
			check('nativeDeclarationsUndiscovered', !document.querySelector('[data-native-outside]')!.hasAttribute('title'));
			check('nativeDeclarationsUndiscovered', native!.content.querySelector<HTMLTemplateElement>('template#native-only')!.content.querySelector('b')?.textContent, 'Native declaration');
			check('nativeInstancesAndDirectivesInert', !cyclic!.hasAttribute('id'));
			check('nativeInstancesAndDirectivesInert', cyclic!.hasAttribute('scope'));
			check('nativeInstancesAndDirectivesInert cyclic@contributions', attr(cyclic, 'contributions'), '@@inert');
			check('nativeInstancesAndDirectivesInert native.content.querySelector(a@href',
				attr(native!.content.querySelector('a'), 'href'), '#@inert');
			check('nativeInstancesAndDirectivesInert', native!.content.querySelector('a')!.hasAttribute('wic-dynamic'));
		} else if (name === 'finite-depth-100') {
			const instances = all('body finite-choice');
			check('exactly100Accepted', instances.length, 100);
			check('exactly100Accepted', instances.every(element => element.hasAttribute('id') && element.hasAttribute('selectable')));
			check('finiteDefaultTerminates', instances[99]?.querySelector('[data-terminal]')?.textContent, 'Default end');
			check('finiteDefaultTerminates', !document.querySelector('body r\\!, body p\\?'));
			check('suppliedPathPreserved', instances.slice(0, 99)
				.every((element, index) => element.id === `finite-${index + 1}`));
		} else if (name === 'finite-depth-101-distinct') {
			const instances = all('body *').filter(element => /^step-\d+$/.test(element.localName));
			check('100DistinctInvocationsAccepted', instances.length, 101);
			check('100DistinctInvocationsAccepted', instances.slice(0, 100).every(element => element.hasAttribute('id')
					&& attr(element, 'title') === 'Saved' && element.hasAttribute('selectable')));
			const refused = document.querySelector('step-101');
			check('refusalPrecedesAllPreparation', !refused!.hasAttribute('id'));
			check('refusalPrecedesAllPreparation', !refused!.hasAttribute('title'));
			check('refusalPrecedesAllPreparation', !refused!.hasAttribute('selectable'));
			check('refusalPrecedesAllPreparation', refused!.hasAttribute('scope'));
			check('refusalPrecedesAllPreparation refused@contributions', attr(refused, 'contributions'), '@untouched');
			check('refusalPrecedesAllPreparation refused.querySelector(wic-show@expression',
				attr(refused!.querySelector('wic-show'), 'expression'), '@untouched');
			check('refusalPrecedesAllPreparation', refused!.querySelector('wic-show')!.hasAttribute('scope'));
			check('refusalPrecedesAllPreparation refused.querySelector(a@href',
				attr(refused!.querySelector('a'), 'href'), '#@untouched');
			check('refusalPrecedesAllPreparation', refused!.querySelector('a')!.hasAttribute('wic-dynamic'));
		} else if (name === 'direct-and-growing-recursion') {
			for (const tag of ['direct-choice', 'growing-choice']) {
				const instances = all(`body ${tag}`);
				const refused = instances[100];
				check(`${tag}:100Accepted`, instances.length, 101);
				check(`${tag}:100Accepted`, instances.slice(0, 100).every(element => element.hasAttribute('id') && element.hasAttribute('selectable')));
				check(`${tag}:refusedUntouched`, refused);
				check(`${tag}:refusedUntouched`, !refused!.hasAttribute('id'));
				check(`${tag}:refusedUntouched`, !refused!.hasAttribute('selectable'));
				if (tag === 'direct-choice') {
					check('directAuthoredRefusalPreserved refused@contributions',
						attr(refused, 'contributions'), 'points += 1');
					check('directAuthoredRefusalPreserved', refused!.querySelector('b')?.textContent, 'Authored refusal content');
					check('directAuthoredRefusalPreserved', instances.slice(0, 100).every(element => element.firstElementChild?.textContent === 'Started'));
				} else {
					check('replacementGrowthBounded', refused!.querySelectorAll('r\\! > div').length, 1);
					check('replacementGrowthBounded', refused!.querySelectorAll('div').length, 100);
					check('replacementGrowthBounded', refused!.querySelector('b')?.textContent, 'Seed');
				}
			}
		} else if (name === 'alternating-recursion') {
			const instances = all('body choice-a, body choice-b');
			const refused = instances[100];
			check('shared100Allowance', instances.length, 101);
			check('shared100Allowance', instances.slice(0, 100).every((element, index) => element.hasAttribute('id')
					&& element.localName === (index % 2 === 0 ? 'choice-a' : 'choice-b')));
			check('shared100Allowance', instances.slice(0, 100).filter(element => element.localName === 'choice-a').length, 50);
			check('shared100Allowance', instances.slice(0, 100).filter(element => element.localName === 'choice-b').length, 50);
			check('alternatingRefusalUntouched', refused?.localName, 'choice-a');
			check('alternatingRefusalUntouched', !refused!.hasAttribute('id'));
			check('alternatingRefusalUntouched', !refused!.hasAttribute('selectable'));
			check('alternatingRefusalUntouched refused@class', attr(refused, 'class'), 'authored');
			check('alternatingRefusalUntouched', refused!.querySelector('b')?.textContent, 'Unexpanded');
		} else if (name === 'sibling-and-independent-branches') {
			for (const branch of ['left', 'right']) {
				const instances = all(`#parent branch-choice[id^="${branch}-"]`);
				const refused = document.getElementById(`${branch}-100`);
				check(`${branch}:ancestorConsumesOneSlot`, instances.length, 100);
				check(`${branch}:ancestorConsumesOneSlot`, instances.slice(0, 99).every(element => element.hasAttribute('selectable')));
				check(`${branch}:ancestorConsumesOneSlot`, !refused!.hasAttribute('selectable'));
				check(`${branch}:ancestorConsumesOneSlot`, refused!.querySelector('r\\! b')?.textContent, 'Finite end');
			}
			const later = all('#later-1, #later-1 branch-choice');
			check('independentRootRetainsFullAllowance', later.length, 100);
			check('independentRootRetainsFullAllowance', later.every(element => element.hasAttribute('selectable')));
			check('independentRootRetainsFullAllowance', document.querySelector('#later-100 > b')?.textContent, 'Finite end');
			check('independentRootRetainsFullAllowance', !document.querySelector('#later-1 r\\!'));
			check('activeAncestorRetained', document.getElementById('parent')!.hasAttribute('selectable'));
		} else if (name === 'scope-diagnostics') {
			const ordinary = document.querySelector('[data-source="ordinary"]');
			const instance = document.querySelector('[data-source="instance"]');
			const valued = document.querySelector('[data-source="valued"]');
			check('scopeAndOrdinaryDirectivesRemoved', !ordinary!.hasAttribute('scope'));
			check('scopeAndOrdinaryDirectivesRemoved', !ordinary!.hasAttribute('wic-dynamic'));
			check('scopeAndOrdinaryDirectivesRemoved', !valued!.hasAttribute('scope'));
			check('missingDepthUsesEmptyPrefix ordinary@href', attr(ordinary, 'href'), '#__missing/__also');
			check('missingDepthUsesEmptyPrefix', instance!.id, '__choice');
			check('missingDepthUsesEmptyPrefix', !instance!.hasAttribute('contributions'));
			check('valuedScopeStillAllocatesId', /^section_\d+$/.test(valued!.id));
			check('unrelatedValidMarkupPrepared', document.getElementById('_valid_area_valid')?.querySelector('b')?.textContent, 'Expanded despite errors');
			check('unrelatedValidMarkupPrepared',
				attr(document.querySelector('[data-valid]'), 'href'), '#_valid_area_valid');
			check('unrelatedValidMarkupPrepared', attr(document.querySelector('[data-valid]'), 'title'), '@literal');
			check('emptyAuthoredScopeIdIsValid', attr(document.querySelector('[data-empty]'), 'href'), '#__valid');
			check('emptyAuthoredScopeIdIsValid', document.querySelector('[data-empty]')!.parentElement!.hasAttribute('id'));
			check('emptyAuthoredScopeIdIsValid', document.querySelector('[data-empty]')!.parentElement!.id, '');
		}
		if (!evaluated) throw new Error('Missing DOM assertions for ' + name);
		return mismatch;
	}, {
		name,
		emptyClipboardValues: emptyVariants.map(({ name, value }) => [name, value]),
		copyClipboardValues: name.startsWith('list-copies-') ? [
			['expression-test', invalidScalarCopy],
			...listCopyOwners[2]![1]!.map((attribute: string) => [attribute, listCopyValue(attribute)]),
			['contributions-errors', listCopyGeneric],
		] : [],
		labelValues: name.startsWith('labels-') ? labelOwners.flatMap(([owner, attributes]) =>
			attributes!.map(([attribute, kind]) => ({ owner, attribute,
				value: owner === 'label-clipboard' ? labelAttributeValue(kind) : acceptedLabelValue(kind, '_label_area_'),
			}))).concat(labelOwners[0]![1]!.map(([attribute, kind]) => ({
				owner: 'label-template', attribute, value: labelAttributeValue(kind),
			}))) : [],
	});
}

/** The expected diagnostics identify source selectors and complete payload fields for comparison with live elements. */
function expectedDiagnostics(name: string) {
	const guard = (selector: string, templateId: string) => ({
		type: 'error', selector, payload: { reason: 'Template nesting limit exceeded.', details: { templateId, limit: 100 } },
	});
	if (name === 'finite-depth-101-distinct') return [guard('body step-100', 'StEp-101')];
	if (name === 'direct-and-growing-recursion') return [
		guard('body direct-choice[id]:not(:has(direct-choice[id]))', 'direct-choice'),
		guard('body growing-choice[id]:not(:has(growing-choice[id]))', 'growing-choice'),
	];
	if (name === 'alternating-recursion') return [guard('body choice-b[id]:not(:has(choice-a[id]))', 'choice-a')];
	if (name === 'sibling-and-independent-branches') return [
		guard('#left-99', 'branch-choice'), guard('#right-99', 'branch-choice'),
	];
	const listError = (selector: string, attributeName: string, attributeValue: string | null, reason?: string) => ({
		type: 'error', selector, payload: { attributeName, attributeValue, offendingPart: attributeValue, reason },
	});
	if (name === 'expansion-cleanup' || name === 'expansion-keep') return [];
	if (name === 'controls-cleanup' || name === 'controls-keep') {
		const controlError = (marker: string, attributeName: string, attributeValue: string | null, reason?: string, resolvedValue?: string) => ({
			type: 'error', selector: `[data-source="${marker}"]`, payload: {
				attributeName, attributeValue, reason,
				...(attributeValue === null ? {} : { offendingPart: attributeValue }),
				...(resolvedValue === undefined ? {} : { details: { resolvedValue } }),
			},
		});
		return [
			controlError('missing-location', 'location', null, 'The wic-cloner element requires the location attribute.'),
			controlError('rejected-cloner', 'template', '@clone-choice',
				'The wic-cloner template attribute must name a saved template.', '_controls_clone-choice'),
			controlError('rejected-cloner', 'mode', '@mode', 'The wic-cloner mode attribute must be "child" or "sibling".'),
			controlError('rejected-cloner', 'order', '@order', 'The wic-cloner order attribute must be "after" or "before".'),
			controlError('missing-template', 'template', null, 'The wic-cloner element requires the template attribute.'),
			controlError('wrong-target-remover', 'order', '@order', 'The wic-cloner-remover order attribute must be "last" or "first".'),
			controlError('unconfigured-remover', 'for', null, 'The wic-cloner-remover element requires the for attribute.'),
			controlError('unconfigured-summary', 'selector', null, 'The wic-summary element requires the selector attribute.'),
			controlError('malformed-cloner', 'location', '#@target[',
				'The wic-cloner location attribute must be a valid CSS selector.', '#_controls_target['),
			controlError('wrong-target-remover', 'for', '@target',
				'The wic-cloner-remover for attribute must name a live wic-cloner.', '_controls_target'),
			controlError('missing-target-remover', 'for', '@no-match',
				'The wic-cloner-remover for attribute must name a live wic-cloner.', '_controls_no-match'),
			controlError('malformed-summary', 'selector', '[', 'The wic-summary selector attribute must be a valid CSS selector.'),
			controlError('malformed-reset', 'selector', '#@target[',
				'The wic-reset selector attribute must be a valid CSS selector.', '#_controls_target['),
			{
				type: 'error', selector: '[data-source="rejected-cloner"]', payload: {
					attributeName: 'limit', attributeValue: "'2'", offendingPart: "'2'",
					reason: 'The wic-cloner limit expression must return an integer.', details: { value: '2' },
				},
			},
		];
	}
	if (name === 'empty-configurations-cleanup' || name === 'empty-configurations-keep') {
		const expected = [];
		const owners = [
			['instance', ['contributions', 'exclusive', 'colors']],
			['counter', ['colors']],
		];
		expected.push({
			type: 'error', selector: '[data-source="empty-missing-counter"]', payload: {
				attributeName: 'expression', attributeValue: null,
				reason: 'The wic-show element requires the expression attribute.',
			},
		});
		for (const [owner, attributes] of owners) {
			for (const attribute of attributes!) {
				const group = attribute.startsWith('exclusive');
				const separator = attribute.startsWith('contributions') ? '+=' : ':';
				const reason = group ? 'Expected a nonempty label and expression on either side of the list separator.'
					: `Expected a label followed by ${separator} and an expression.`;
				expected.push(listError(`[data-source="empty-malformed-${owner}"]`, attribute, group ? ':' : 'broken',
					reason));
			}
		}
		return expected;
	}
	const syntaxError = (owner: string, attributeName: string, attributeValue: string | null, offendingPart: string, reason?: string, details?: object) => ({
		type: 'error', selector: `[data-source="${owner}"]`, payload: {
			attributeName, attributeValue, offendingPart, reason, ...(details && { details }),
		},
	});
	const unknown = 'Unsupported function "unknown".';
	const unknownDetails = { node: { type: 'Identifier', name: 'unknown' } };
	const copyError = (owner: string, attribute: string, value: string, address: string, reason = invalidCopy) => ({
		...syntaxError(owner!, attribute!, value, address, reason), copyFailure: true,
	});
	if (name === 'labels-cleanup' || name === 'labels-keep') {
		const owners = labelOwners.filter(([owner]) => owner !== 'label-clipboard');
		return owners.flatMap(([owner, attributes]) => attributes!.flatMap(([attributeName, kind]) =>
			labelItems(kind).filter(item => item.reason).map(({ labelText, expressionText, reason }) => {
				// Copying rejects the unquoted brace sequence in the label before label validation runs.
				if (reason === invalidCopy) return copyError(owner, attributeName, labelAttributeValue(kind), '{67}');
				const separator = kind === 'contributions' ? ' += ' : reason === unknown ? ': ' : ' : ';
				const item = (expressionText === null ? labelText : labelText + separator + expressionText)
					.replaceAll('@', '_label_area_');
				return syntaxError(owner, attributeName, labelAttributeValue(kind), item, reason,
					reason === unknown ? unknownDetails : undefined);
			})));
	}
	if (name === 'list-copies-cleanup' || name === 'list-copies-keep') {
		const scalarAttributes = ['selectable', 'expression'];
		const expected = [];
		for (const [index, [owner, attributes]] of listCopyOwners.slice(0, 2).entries()) {
			expected.push(copyError(owner, scalarAttributes[index]!, invalidScalarCopy, invalidScalarCopy));
			for (const attribute of attributes!) {
				for (const [address, reason] of [
					['{@target}', invalidCopy],
					["{'other':'bad name'}", 'Invalid HTML attribute name in copy address.'],
					['{1:contributions}', 'Copy target is missing. (1.contributions)'],
					["{'other':false ? a : b}", invalidCopy],
					['{@rules:@attribute}', 'Copy target attribute is missing. (_copy_area_rules._copy_area_attribute)'],
				]) expected.push(copyError(owner!, attribute!, listCopyValue(attribute!), address!, reason));
			}
		}
		for (const [address, reason] of [
			[String.raw`{'bad\xZ1':value}`, 'Invalid quoted string in copy address.'],
			['{:value}', invalidCopy], ['{other:bad;name}', invalidCopy], ['{other:bad', invalidCopy],
		]) {
			expected.push(copyError('copy-clipboard', 'contributions-errors', listCopyGeneric, address!, reason));
		}
		return expected;
	}
	if (name === 'parsing-cleanup' || name === 'parsing-keep') {
		const member = 'Unsupported expression node "MemberExpression".';
		const array = 'Unsupported expression node "ArrayExpression".';
		const memberDetails = {
			node: {
				type: 'MemberExpression', computed: false,
				object: { type: 'Identifier', name: '_parse_area_points' },
				property: { type: 'Identifier', name: 'value' },
			},
		};
		const contributions = 'before += 1; bad_points += unknown(@bad); after += round(2.5); {other}';
		return [
			syntaxError('parsing-instance', 'lock', 'unknown(@bad)', 'unknown(_parse_area_bad)', unknown, unknownDetails),
			syntaxError('parsing-instance', 'freeze', '1 +', '1 +',
				'Unable to parse expression: Expected expression after + at character 3'),
			syntaxError('parsing-instance', 'contributions', contributions,
				'bad_points += unknown(_parse_area_bad)', unknown, unknownDetails),
			copyError('parsing-instance', 'contributions', contributions, '{other}'),
			syntaxError('parsing-instance', 'exclusive', 'club; gated: [1]; later: true; {other:exclusive-groups}',
				'gated: [1]', array, { node: { type: 'ArrayExpression', elements: [{ type: 'Literal', value: 1, raw: '1' }] } }),
			syntaxError('parsing-instance', 'colors', 'warm: @points > 0; broken: @points.value; cool: false',
				'broken: _parse_area_points.value', member, memberDetails),
			syntaxError('counter', 'expression', '@points.value', '_parse_area_points.value', member, memberDetails),
		];
	}
	if (name !== 'scope-diagnostics') return [];
	const depth = (selector: string, attributeName: string, attributeValue: string | null, offendingPart: string, requestedDepth: number) => ({
		type: 'error', selector, payload: {
			attributeName, attributeValue, offendingPart,
			reason: 'Dynamic parameter scope depth exceeds the available ancestor scopes.',
			details: { requestedDepth, availableDepth: 0 },
		},
	});
	return [
		{ type: 'warning', selector: '[data-source="ordinary"]', payload: {
			attributeName: 'scope', attributeValue: ' ignored ', reason: 'The scope attribute ignores its value.',
		} },
		depth('[data-source="ordinary"]', 'href', '#@@missing/@also', '@@', 2),
		depth('[data-source="ordinary"]', 'href', '#@@missing/@also', '@', 1),
		depth('[data-source="instance"]', 'id', '@choice', '@', 1),
		{ type: 'warning', selector: '[data-source="valued"]', payload: {
			attributeName: 'scope', attributeValue: ' ', reason: 'The scope attribute ignores its value.',
		} },
		depth('[data-source="instance"]', 'contributions', '@tokens += 1', '@', 1),
	];
}

/** Pairs receiver diagnostics by source and offending text when their emission order can vary. */
async function pairReceiverDiagnostics(diagnostics: DiagnosticMessage[], expected: ReturnType<typeof expectedDiagnostics>) {
	const remaining = await Promise.all(diagnostics.map(async message => ({
		message, summary: await message.args[1]?.evaluate((payload: BrowserDiagnostic) => ({
			// Clipboard cleanup removes all saved strings, including the fixture's data-source attribute.
			marker: payload?.source?.getAttribute('data-source') ??
				[...window.fixtureSources].find(([, element]) => element === payload?.source)?.[0],
			attributeName: payload?.attributeName, attributeValue: payload?.attributeValue,
			offendingPart: payload?.offendingPart,
		})),
	})));
	return expected.map(({ selector, payload }) => {

		if (!('attributeName' in payload && 'attributeValue' in payload)) return undefined;
		const index = remaining.findIndex(({ summary }) => summary
			&& selector === `[data-source="${summary.marker}"]`
			&& payload.attributeName === summary.attributeName && payload.attributeValue === summary.attributeValue
			&& ('offendingPart' in payload ? payload.offendingPart : undefined) === summary.offendingPart);
		if (index < 0) return undefined;
		return remaining.splice(index, 1)[0]!.message;
	});
}

/** The inspector compares a live diagnostic with its actual source before serializing the remaining public fields. */
async function inspectDiagnostic(
	message: DiagnosticMessage, source: JSHandle, expected: ReturnType<typeof expectedDiagnostics>[number], edited = false,
) {
	const warning = expected.type === 'warning';
	const label = expected.selector + ('attributeName' in expected.payload ? ' ' + expected.payload.attributeName : '');
	expect(message.args.length, label).toBe(warning ? 2 : 3);
	const prefix = await message.args[0]!.jsonValue();
	const observed = await message.args[1]!.evaluate((payload: BrowserDiagnostic, source: Element) => {
		// The browser performs the identity comparison while both values are still actual DOM objects.
		const sourceIdentity = source instanceof Element && payload.source === source;
		const { source: ignored, ...fields } = payload;
		return { sourceIdentity, fields, sourceKeyPresent: Object.hasOwn(payload, 'source') };
	}, source);
	const { details, ...configurationFields } = observed.fields;
	expect(observed.sourceIdentity, label + ' source identity').toBe(true);
	expect(observed.sourceKeyPresent, label + ' own source key').toBe(true);
	if (!edited) {
		expect(message.type, label).toBe(expected.type);
		expect(prefix, label).toBe(warning ? '[WIC] Configuration warning:' : '[WIC] Configuration error:');
	}
	const copyFailure = 'copyFailure' in expected && expected.copyFailure;
	if (copyFailure) expect(Array.isArray(details?.chain), label + ' copy chain').toBe(true);
	compare(label, copyFailure ? configurationFields : observed.fields, expected.payload);
	if (!warning) compare(label + ' readable reason', await message.args[2]!.jsonValue(), expected.payload.reason);
}

/**
 * Each case loads the distribution in an isolated page and checks its prepared DOM and exact diagnostics.
 * The case retains original console and source handles until every identity comparison has completed.
 */
for (const fixture of fixtures) {
	const body = fixtureHtml(fixture);
	routes.set(`/${fixture.name}.html`, { type: 'text/html; charset=utf-8', body });
	test(fixture.name, async () => {
		const requests: string[] = [];
		const responses: number[] = [];
		const { origin } = suite;
		const page = await suite.browser.newPage({ serviceWorkers: 'block' });
		let scriptResponse: Response | undefined;
		const messages: DiagnosticMessage[] = [];
		const sources: JSHandle[] = [];
		const expected = expectedDiagnostics(fixture.name);
		try {
			const errors = await monitor(page, origin);
			page.on('console', message => {
				// The harness retains the original console arguments until it has compared every diagnostic's Element source.
				messages.push({ type: message.type(), args: message.args() });
			});
			page.on('request', request => requests.push(request.url()));
			page.on('response', response => {
				responses.push(response.status());
				if (response.url() === `${origin}/wic.min.js`) scriptResponse = response;
			});

			// The fixture uses a normal deferred classic script and exposes completion through the last prepared DOM attribute.
			await page.goto(`${origin}/${fixture.name}.html`, { waitUntil: 'load' });
			await page.waitForFunction(() =>
				document.querySelector('[data-completion]')?.getAttribute('data-ready') === '_completion_scope_done');
			if (!scriptResponse) throw new Error('The fixture did not receive the distributed script response.');
			expect(scriptResponse.status()).toBe(200);
			compare('served bundle', hash(await scriptResponse.body()), expectedHash);
			const mismatch = await observe(page, fixture.name);
			if (mismatch) compare(mismatch.label, mismatch.actual, mismatch.expected);

			// The harness compares each expected console object with the real reached source Element and its full public payload.
			const diagnostics = messages.filter(message => message.type === 'error' || message.type === 'warning');
			const receiverDiagnostics = ['parsing-', 'list-copies-', 'labels-'].some(prefix => fixture.name.startsWith(prefix));
			const pairedDiagnostics = receiverDiagnostics ? await pairReceiverDiagnostics(diagnostics, expected) : diagnostics;
			compare('diagnostic count', diagnostics.length, expected.length);
			for (const [index, item] of expected.entries()) {

				const source = await page.evaluateHandle(selector => {
					const marker = /^\[data-source="([^"]+)"\]$/.exec(selector)?.[1];
					return document.querySelector(selector) ?? window.fixtureSources.get(marker!);
				}, item.selector);
				sources.push(source);
				const message = pairedDiagnostics[index];
				expect(message, item.selector).toBeDefined();
				await inspectDiagnostic(message!, source, item);
			}

			if (fixture.name === 'scope-diagnostics' || fixture.name.startsWith('parsing-')
				|| fixture.name.startsWith('empty-configurations-') || fixture.name.startsWith('list-copies-')
				|| fixture.name.startsWith('labels-')) {
				// The page changes and removes the actual sources while retained diagnostic objects must preserve their references.
				await page.evaluate(() => {
					for (const element of new Set([...window.fixtureSources.values(), ...document.querySelectorAll('[data-source]')])) {
						element.id = 'deliberately-edited';
						element.setAttribute('scope', 'edited');
						element.setAttribute('href', 'edited');
						element.setAttribute('contributions', 'edited');
						for (const attribute of [...element.attributes]) element.setAttribute(attribute.name, 'edited');
						element.remove();
					}
				});
				for (const [index, item] of expected.entries()) {
					await inspectDiagnostic(pairedDiagnostics[index]!, sources[index]!, item, true);
				}
			}
			if (fixture.name === 'expansion-cleanup') {
				// The page adds ordinary lookalike markup after startup without calling an internal preparation operation.
				await page.evaluate(() => {
					const later = document.createElement('sample-choice');
					later.setAttribute('data-later', '');
					later.setAttribute('scope', '');
					later.setAttribute('contributions', '@later');
					later.innerHTML = '<r! for="title"><b>Later authored content</b></r!>';
					document.getElementById('first-area')!.append(later);
				});
				await page.evaluate(() => new Promise<void>(resolve => {
					const channel = new MessageChannel();
					channel.port1.onmessage = () => {
						channel.port1.close();
						channel.port2.close();
						resolve();
					};
					channel.port2.postMessage(null);
				}));
				expect(await page.evaluate(() => {
					const later = document.querySelector('[data-later]');
					return !later!.hasAttribute('id') && !later!.hasAttribute('class') && later!.hasAttribute('scope')
						&& later!.getAttribute('contributions') === '@later'
						&& later!.querySelector('r\\! b')?.textContent === 'Later authored content';
				}), 'later lookalike remains uninitialized').toBe(true);
			}
			expect(requests.length, 'only fixture and script').toBe(2);
			compare('HTTP responses', responses, [200, 200]);
			expect(errors[0]).toBeUndefined();
		} finally {
			await page.close();
		}
		const late = messages.filter(message => message.type === 'error' || message.type === 'warning');
		expect(late.length, 'diagnostic count after cleanup').toBe(expected.length);
	}, 60000);
}
