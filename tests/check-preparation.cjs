const { chromium } = require('playwright');
const { CHROME_VERSION, ensureChrome } = require('./fixtures/setup-chrome.cjs');
const { printBrowserReport } = require('./fixtures/browser-report.cjs');
const { createServer } = require('node:http');
const { mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');

// The harness serves the actual distributed artifact and keeps its fixtures, profile and report outside the checkout.
const repo = resolve(__dirname, '..');
const root = mkdtempSync(join(tmpdir(), 'wic-check-preparation-'));
const bundlePath = join(repo, 'dist/wic.min.js');
const hash = value => createHash('sha256').update(value).digest('hex');
const routes = new Map();
const serverRequests = [];
const launchArgs = [
	'--headless=new', '--remote-debugging-pipe', '--no-startup-window',
	`--user-data-dir=${join(root, 'profile')}`,
	'--enable-automation', '--no-first-run', '--no-default-browser-check',
	'--disable-background-networking', '--disable-component-update', '--disable-default-apps',
	'--disable-extensions', '--disable-sync', '--disable-dev-shm-usage',
];
const report = {
	outputDirectory: root, bundlePath, launchArgs,
	playwright: require('playwright/package.json').version,
	cases: [], cleanupErrors: [], serverErrors: [],
};
let browser;
let context;
let expectedHash;

/** The fixture generator builds a finite supplied chain whose source IDs identify each branch and authored depth. */
function suppliedChain(tag, count, prefix, terminal = '<b data-terminal>Finite end</b>') {
	let content = terminal;
	// The authoring helper wraps the terminal from the deepest instance outward, preserving each direct replacement source.
	for (let depth = count; depth >= 1; depth -= 1) {
		const replacement = depth < count || terminal !== ''
			? `<replacement for="body">\n${content}\n</replacement>` : '';
		content = `<${tag} id="${prefix}-${depth}">\n${replacement}\n</${tag}>`;
	}
	return content;
}

/** The fixture generator supplies the same expansion and dynamic parameter inputs to both saved debug settings. */
function expansionMarkup(keep) {
	return `
<wic-debug data-initial-debug keep-configurations="${keep ? ' t ' : 'false'}"></wic-debug>
<template id="__first_area_choice_template"></template>
<template id="__second_area_choice_template"></template>
<template id="sample-choice" class="default" title="Default" data-default="saved" scope
	contributions="@points += 2" exclusive="@club" colors="warm: @points > 0" selectable="@ready"
	lock="@lock" force-select="@force" freeze="@freeze" hide="@hide">
	<header>
		<placeholder for="title"><b>First default</b></placeholder>
	</header>
	<footer>
		<placeholder for="title"><i>Second default</i></placeholder>
	</footer>
	<aside><placeholder for="empty">Empty default</placeholder></aside>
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
		<placeholder for="title">Inert default</placeholder>
	</template>
</template>
<section id="first-area" scope>
	<sample-choice id="@choice" class="authored" title="" contributions="" data-literal="@unchanged">
		<replacement for="title"><b>Earlier source</b></replacement>
		<div><replacement for="title">Nested ignored source</replacement></div>
		<replacement for="title"><b data-copy="original">Supplied</b></replacement>
		<replacement for="empty"></replacement>
	</sample-choice>
</section>
<section id="second-area" scope>
	<sample-choice id="@choice" data-literal="@unchanged"></sample-choice>
</section>`;
}

function controlMarkup(keep) {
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
function parsingMarkup(keep) {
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
function listCopyValue(attribute) {
	const separator = attribute.startsWith('contributions') ? '+=' : ':';
	const target = attribute.startsWith('contributions') ? 'contributions-list'
		: attribute.startsWith('exclusive') ? 'exclusive-list' : 'colors-list';
	return `before ${separator} 1; ({@target}); {'other':'bad name'}; `
		+ `{1:contributions}; {'other':false ? a : b}; {@rules:${target}}; `
		+ `dynamic ${separator} {@rules:@attribute}; after ${separator} true`;
}

const listCopyOwners = [
	['copy-instance', ['contributions', 'exclusive', 'colors']],
	['copy-counter', ['colors']],
	['copy-clipboard', ['contributions-test', 'exclusive-test', 'colors-test']],
];
const invalidScalarCopy = '{@target, @attribute}';
const invalidCopy = 'Expected a copy address with an ID and an attribute name separated by one unquoted colon.';
// The balanced and unclosed invalid addresses must both preserve the valid contribution that follows.
const listCopyGeneric = String.raw`{'bad\xZ1':value}; {:value}; {other:bad;name}; {other:bad; after += 1`;
function listCopyMarkup(keep) {
	const attributes = names => names.map(name => `${name}="${listCopyValue(name)}"`).join('\n\t');
	return `
<wic-debug keep-configurations="${keep}"></wic-debug>
<template id="copy-choice" data-source="copy-template" selectable="${invalidScalarCopy}"
	${attributes(listCopyOwners[0][1])}>
	<wic-show data-source="copy-counter" expression="${invalidScalarCopy}"
		${attributes(listCopyOwners[1][1])}></wic-show>
	<a data-copy-link href="#@target" wic-dynamic="href">Prepared descendant</a>
</template>
<template id="misc-copy"></template>
<section id="copy-area" scope>
	<copy-choice data-source="copy-instance" id="@choice"></copy-choice>
	<misc-copy id="misc-copies" contributions="{bad-rules:contributions-errors}"></misc-copy>
	<wic-clipboard id="bad-rules" data-source="copy-clipboard" expression-test="${invalidScalarCopy}"
		${attributes(listCopyOwners[2][1])} contributions-errors="${listCopyGeneric}"></wic-clipboard>
	<wic-show data-copy-later expression="{@rules:expression-value}"></wic-show>
	<wic-clipboard id="@rules" expression-value="@points"
		contributions-list="before += 2; imported += 3" exclusive-list="before: false; imported"
		colors-list="before: false; imported: true"></wic-clipboard>
</section>`;
}

const wicFunctionLabels = [
	'selected', 'selectable', 'locked', 'forceSelected', 'frozen', 'hidden', 'round', 'floor', 'ceil',
];
const labelOwners = [
	['label-instance', [['contributions', 'contributions'], ['exclusive', 'groups'], ['colors', 'colors']]],
	['label-counter', [['colors', 'colors']]],
	['label-clipboard', [['contributions-test', 'contributions'], ['exclusive-test', 'groups'], ['colors-test', 'colors']]],
];

/** Shared authored cases keep exact public diagnostics aligned with each supported owner and list format. */
function labelItems(kind) {
	const item = (labelText, expressionText = '1', reason) => ({ labelText, expressionText, reason });
	if (kind === 'colors') return [
		item('before'),
		...[
			["'sel\\x65cted'", 'selected'], ["'unselecta\\u0062le'", 'unselectable'],
			["'lo\\143ked'", 'locked'], ["'force\\u{53}elected'", 'forceSelected'], ['frozen', 'frozen'],
		].map(([label, name]) => item(label, 'unknown(@bad)',
			`Color label "${name}" is reserved for an instance state.`)),
		item("'two'junk", 'unknown(@bad)', 'Invalid quoted color label.'),
		item("bad'quote'", 'unknown(@bad)', 'Invalid quoted color label.'),
		item('two words'), item("'quote\\'s'"), item("'control\\n\\t'"), item("'line\\\ncontinued'"),
		item('true'), item('false'), item('hidden'), item('selectable'), item('after', 'null + this'),
	];
	const invalid = [
		'9bad', "'quoted'", 'true', 'false', '@bad-name', '\\u0067old', '\\u{67}old', 'g\\u006Fld',
	].map((label, index) =>
		item(label, kind === 'groups' && index === 0 ? null : 'unknown(@bad)',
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

function labelAttributeValue(kind) {
	const separator = kind === 'contributions' ? '+=' : ':';
	return labelItems(kind).map(({ labelText, expressionText }) => expressionText === null ? labelText
		: `${labelText} ${separator} ${expressionText}`).join('; ');
}

function acceptedLabelValue(kind, scopePrefix = '') {
	const separator = kind === 'contributions' ? ' += ' : ': ';
	return labelItems(kind).filter(item => !item.reason).map(({ labelText, expressionText }) => {
		const value = expressionText === null ? labelText : labelText + separator + expressionText;
		return scopePrefix ? value.replaceAll('@', scopePrefix) : value;
	}).join('; ');
}

function labelMarkup(keep) {
	const attributes = entries => entries.map(([name, kind]) => `${name}="${labelAttributeValue(kind)}"`).join('\n\t');
	return `
<wic-debug keep-configurations="${keep}"></wic-debug>
<template id="label-choice" data-source="label-template" selectable="null + this" ${attributes(labelOwners[0][1])}>
	<wic-show data-source="label-counter" expression="null + this" ${attributes(labelOwners[1][1])}></wic-show>
	<a data-label-link href="#@target" wic-dynamic="href">Prepared descendant</a>
</template>
<section id="label-area" scope>
	<label-choice data-source="label-instance" id="@choice"></label-choice>
	<wic-clipboard data-source="label-clipboard" ${attributes(labelOwners[2][1])}></wic-clipboard>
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
function emptyConfigurationMarkup(keep) {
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
		name: 'forwarded-arguments',
		markup: `
<template id="priced-label" arguments="cost" inherit="base-label">
	<arguments amount="cost + 1"></arguments>
</template>
<template id="base-label" unwrap arguments="amount;target">
	<inner-label id="target">
		<arguments value="amount"></arguments>
		<replacement for="note"><placeholder for="note"></placeholder></replacement>
	</inner-label>
</template>
<template id="inner-label" arguments="value">
	<wic-show expression="value"></wic-show><placeholder for="note"></placeholder>
</template>
<section id="trip" scope index>
	<priced-label>
		<arguments cost="2" target="@label$"></arguments>
		<replacement for="note"><b title="amount">amount</b></replacement>
	</priced-label>
</section>`,
	},
	{
		name: 'forwarded-placeholders',
		markup: `
<template id="forward-parent" scope>
	<forward-child id="@child" scope>
		<replacement for="body">
			<placeholder for="forwarded">Parent default</placeholder>
		</replacement>
	</forward-child>
</template>
<template id="forward-child">
	<main><placeholder for="body">Child default</placeholder></main>
</template>
<section id="outer-area" scope>
	<forward-parent id="@parent">
		<replacement for="forwarded">
			<placeholder for="body"><a id="@target" href="#@@target" wic-dynamic="id;href">Supplied @text</a></placeholder>
		</replacement>
		<replacement for="body"><b>Must not replace supplied placeholder</b></replacement>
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
	<placeholder for="body"><unused-cycle></unused-cycle></placeholder>
</template>
<template id="unused-cycle"><unused-cycle></unused-cycle></template>
<discard-shell id="shell">
	<replacement for="unused">
		<template id="ReScUeD-Choice" title="Saved before discard"><b>Rescued declaration</b></template>
	</replacement>
	<replacement for="body"><strong>Surviving replacement</strong></replacement>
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
	<placeholder for="body">
		<finite-choice>
			<replacement for="body">
				<placeholder for="rest"><b data-terminal>Default end</b></placeholder>
			</replacement>
		</finite-choice>
	</placeholder>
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
		<replacement for="body">
			<div>
				<placeholder for="body"><b>Seed</b></placeholder>
			</div>
		</replacement>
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
<template id="branch-choice" selectable="true"><placeholder for="body">Default end</placeholder></template>
<branch-choice id="parent">
	<replacement for="body">
		<section>
${suppliedChain('branch-choice', 100, 'left')}
		</section>
		<section>
${suppliedChain('branch-choice', 100, 'right')}
		</section>
	</replacement>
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
function fixtureHtml(fixture) {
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

const server = createServer((request, response) => {
	// The server records every route and serves only fixture HTML and the captured bundle bytes.
	const route = routes.get(request.url);
	const status = route ? 200 : 404;
	serverRequests.push({ method: request.method, url: request.url, status });
	response.writeHead(status, { 'Content-Type': route?.type ?? 'text/plain', 'Cache-Control': 'no-store' });
	response.end(route?.body ?? 'Not found');
});
server.on('error', error => report.serverErrors.push({ message: error.message, stack: error.stack }));

/** The observer checks public DOM results without importing product modules or exposing a production test API. */
async function observe(page, name) {
	return page.evaluate(({ name, labelValues, copyClipboardValues, emptyClipboardValues }) => {
		const checks = {};
		const check = (label, condition) => { checks[label] = Boolean(condition); };
		const attr = (element, name) => element?.getAttribute(name);
		const retained = (element, attribute, expected, keep) => attr(element, attribute) === (keep ? expected : null);
		const all = selector => [...document.querySelectorAll(selector)];
		if (name === 'expansion-cleanup' || name === 'expansion-keep') {
			const keep = name === 'expansion-keep';
			const first = document.querySelector('section#first-area > sample-choice');
			const second = document.querySelector('section#second-area > sample-choice');
			check('resolvedInstanceIds', first.id === '_first_area_choice' && second.id === '_second_area_choice');
			check('defaultsAndEmptyOverrides', attr(first, 'class') === 'authored unselectable' && attr(first, 'title') === ''
				&& retained(first, 'contributions', '', keep) && attr(first, 'data-default') === 'saved'
				&& attr(second, 'class') === 'default unselectable' && attr(second, 'title') === 'Default'
				&& retained(second, 'contributions', '_second_area_points += 2', keep));
			check('directLastReplacementWins', first.querySelector('header b')?.textContent === 'Supplied'
				&& first.querySelector('footer b')?.textContent === 'Supplied');
			check('distinctDefaultsAndEmptySource', second.querySelector('header b')?.textContent === 'First default'
				&& second.querySelector('footer i')?.textContent === 'Second default'
				&& first.querySelector('aside')?.textContent === ''
				&& second.querySelector('aside')?.textContent === 'Empty default');
			for (const [instance, outer] of [[first, 'first_area'], [second, 'second_area']]) {
				const outerPrefix = `_${outer}_`;
				const instancePrefix = `__${outer}_choice_`;
				const innerId = `${instancePrefix}inner`;
				const article = instance.querySelector('article');
				const link = article.querySelector('a');
				check(`${outer}:nestedScopes`, article.id === innerId
					&& attr(link, 'href') === `#_${innerId}_target/${instancePrefix}target/${outerPrefix}target`);
				check(`${outer}:ordinaryOptIn`, attr(link, 'title') === '@literal' && link.textContent === 'Link @text'
					&& attr(instance, 'data-literal') === '@unchanged');
				check(`${outer}:instanceSurfaces`, ['selectable', 'lock', 'force-select', 'freeze', 'hide']
					.every(attribute => retained(instance, attribute, `${outerPrefix}${attribute === 'selectable' ? 'ready'
						: attribute === 'force-select' ? 'force' : attribute}`, keep))
					&& retained(instance, 'exclusive', `${outerPrefix}club`, keep)
					&& retained(instance, 'colors', `warm: ${outerPrefix}points > 0`, keep));
				const counter = instance.querySelector('wic-show');
				const cloner = instance.querySelector('wic-cloner');
				const remover = instance.querySelector('wic-cloner-remover');
				const summary = instance.querySelector('wic-summary');
				const reset = instance.querySelector('wic-reset');
				const clipboard = instance.querySelector('wic-clipboard');
				check(`${outer}:providedIds`, [
					[counter, 'counter'], [cloner, 'cloner'], [remover, 'remover'],
					[summary, 'summary'], [reset, 'reset'],
				].every(([element, suffix]) => element.id === `${instancePrefix}${suffix}`));
				check(`${outer}:providedDynamicSurfaces`, retained(counter, 'expression', `${instancePrefix}points`, keep)
					&& retained(counter, 'colors', `warm: ${instancePrefix}points > 0`, keep)
					&& retained(cloner, 'location', `#${instancePrefix}target`, keep)
					&& retained(cloner, 'template', `${instancePrefix}template`, keep)
					&& retained(remover, 'for', `${instancePrefix}cloner`, keep)
					&& retained(summary, 'selector', `#${instancePrefix}target`, keep));
				check(`${outer}:clipboardPresentation`, keep ? clipboard?.id === `${instancePrefix}clipboard`
					&& attr(clipboard, 'expression-test') === '@points'
					&& attr(clipboard, 'contributions-test') === '@points += 1'
					&& attr(clipboard, 'exclusive-test') === '@club'
					&& attr(clipboard, 'colors-test') === 'warm: @points > 0'
					&& attr(clipboard, 'mode') === '@mode'
					&& clipboard.childNodes.length === 0 : !clipboard);
				check(`${outer}:clipboardChildrenDiscarded`, !instance.querySelector('[data-clipboard-child]')
					&& !instance.textContent.includes('Clipboard text'));
				check(`${outer}:providedFixedSettings`, retained(cloner, 'limit', '2', keep)
					&& retained(cloner, 'mode', 'sibling', keep) && retained(cloner, 'order', 'before', keep)
					&& retained(remover, 'order', 'first', keep));
				check(`${outer}:excludedValues`, attr(counter, 'rounding') === '@rounding'
					&& [summary, reset].every(element => attr(element, 'mode') === '@mode'));
				check(`${outer}:processedDirectivePolicy`,
					[instance, article].every(element => element.hasAttribute('scope') === keep)
					&& link.hasAttribute('wic-dynamic') === keep && article.hasAttribute('wic-dynamic') === keep);
				const debug = instance.querySelector('[data-copied-debug]');
				check(`${outer}:copiedDebugIsNotEvaluated`, debug.id === '@debug'
					&& attr(debug, 'keep-configurations') === (keep ? 'false' : 'true')
					&& attr(debug, 'wic-dynamic') === 'id' && debug.hasAttribute('scope') === keep);
				const native = instance.querySelector('template[data-native]');
				const inert = native.content.querySelector('sample-choice');
				check(`${outer}:nativeContentInert`, native.hasAttribute('scope') && attr(native, 'wic-dynamic') === 'id'
					&& inert.id === '@inert' && inert.hasAttribute('scope') && !inert.hasAttribute('class')
					&& attr(native.content.querySelector('wic-show'), 'expression') === '@@inert'
					&& native.content.querySelector('placeholder')?.textContent === 'Inert default');
				check(`${outer}:consumedWrappersRemoved`, !instance.querySelector('replacement, placeholder'));
			}
			check('initialDebugSettingSaved', all('[data-initial-debug]').length === Number(keep)
				&& all('[data-copied-debug]').length === 2
				&& all('#first-area, #second-area').every(element => element.hasAttribute('scope') === keep));
			// The page changes one supplied clone so the harness can observe independence from its sibling and saved declaration.
			first.querySelector('header b').textContent = 'Changed';
			first.querySelector('header b').setAttribute('data-copy', 'changed');
			const declaration = document.querySelector('template#sample-choice');
			check('independentContentCopies', first.querySelector('footer b')?.textContent === 'Supplied'
				&& attr(first.querySelector('footer b'), 'data-copy') === 'original'
				&& second.querySelector('header b')?.textContent === 'First default'
				&& (!keep || declaration?.content.querySelector('header placeholder b')?.textContent === 'First default'));
			check('savedDeclarationPresentation', keep ? attr(declaration, 'contributions') === '@points += 2'
				&& declaration.content.querySelector('article').id === '@inner'
				&& attr(declaration.content.querySelector('article a'), 'href') === '#@target/@@target/@@@target'
				: declaration === null);
		} else if (name === 'controls-cleanup' || name === 'controls-keep') {
			const keep = name === 'controls-keep';
			const source = marker => document.querySelector(`[data-source="${marker}"]`);
			const isLocked = marker => source(marker).classList.contains('locked');
			const hasError = marker => source(marker).classList.contains('error');
			const forward = source('forward-cloner');
			const target = document.getElementById('_controls_target');
			check('forwardReferencesUseFinalIdsAndSavedDeclaration', forward.id === '_controls_forward'
				&& target?.querySelector('b')?.textContent === 'Expanded target'
				&& Boolean(document.getElementById('_controls_Clone-Choice')) === keep
				&& !isLocked('forward-cloner') && !hasError('forward-cloner')
				&& retained(source('paired-remover'), 'for', '_controls_forward', keep)
				&& retained(source('forward-summary'), 'selector', '#_controls_target', keep));
			check('referencesResolveAfterClipboardCleanup', hasError('clipboard-child-cloner')
				&& hasError('clipboard-wrapper-cloner') === !keep
				&& !isLocked('clipboard-child-cloner') && !isLocked('clipboard-wrapper-cloner')
				&& !document.querySelector('[data-clipboard-target]')
				&& Boolean(document.querySelector('[data-reference-clipboard]')) === keep);
			check('referencesResolveBeforeLockAndErrorClassesAreApplied', isLocked('paired-remover')
				&& hasError('malformed-cloner') && !isLocked('malformed-cloner')
				&& hasError('lock-dependent-cloner') && hasError('error-dependent-cloner')
				&& !isLocked('lock-dependent-cloner') && !isLocked('error-dependent-cloner')
				&& retained(source('lock-dependent-cloner'), 'location', '#_controls_paired.locked', keep)
				&& retained(source('error-dependent-cloner'), 'location', '#_controls_malformed.error', keep));
			check('acceptedSettingsFollowRetention', Object.entries({
				location: '#controls > #_controls_target', template: '_controls_Clone-Choice', limit: '16 + _controls_capacity',
				mode: 'sibling', order: 'before',
			}).every(([attribute, value]) => retained(forward, attribute, value, keep))
				&& retained(source('paired-remover'), 'order', 'first', keep)
				&& retained(source('scoped-reset'), 'selector', '#_controls_target', keep)
				&& retained(source('empty-reset'), 'selector', '', keep));
			check('wellFormedSelectorsWithoutEligibleMatchesAreRetained', hasError('unmatched-cloner')
				&& !isLocked('unmatched-cloner') && !hasError('unmatched-summary') && !hasError('ordinary-match-summary')
				&& retained(source('unmatched-cloner'), 'location', '#_controls_no-match', keep)
				&& retained(source('unmatched-summary'), 'selector', '#_controls_no-match', keep)
				&& retained(source('ordinary-match-summary'), 'selector', '#_controls_ordinary', keep));
			check('missingLocationAndTemplateMarkClonersAsErrors', hasError('missing-location') && !isLocked('missing-location')
				&& !source('missing-location').hasAttribute('location')
				&& hasError('missing-template') && !isLocked('missing-template') && !source('missing-template').hasAttribute('template'));
			check('malformedSelectorsAreRemoved', !source('malformed-cloner').hasAttribute('location')
				&& !source('malformed-reset').hasAttribute('selector')
				&& hasError('malformed-summary') && !source('malformed-summary').hasAttribute('selector')
				&& hasError('unconfigured-summary') && !source('unconfigured-summary').hasAttribute('selector'));
			check('rejectedClonerSettingsAreRemoved', hasError('rejected-cloner') && !isLocked('rejected-cloner')
				&& retained(source('rejected-cloner'), 'location', '#_controls_target', keep)
				&& ['template', 'mode', 'order'].every(attribute => !source('rejected-cloner').hasAttribute(attribute)));
			check('invalidLimitResultRetainsAcceptedExpression', retained(source('rejected-cloner'), 'limit', "'2'", keep));
			check('pairedRemoverWithNoClonesIsLocked', isLocked('paired-remover'));
			check('unpairedRemoversHaveErrors', ['wrong-target-remover', 'missing-target-remover', 'unconfigured-remover']
				.every(marker => hasError(marker) && !isLocked(marker)
					&& !source(marker).hasAttribute('for') && !source(marker).hasAttribute('order')));
			check('internalDefaultsAreNotPublished', ['limit', 'mode', 'order']
				.every(attribute => !source('clipboard-wrapper-cloner').hasAttribute(attribute)));
		} else if (name === 'empty-configurations-cleanup' || name === 'empty-configurations-keep') {
			const keep = name === 'empty-configurations-keep';
			for (const [variant, saved] of emptyClipboardValues) {
				const instance = document.querySelector(`[data-source="empty-instance-${variant}"]`);
				const counter = document.querySelector(`[data-source="empty-counter-${variant}"]`);
				const clipboard = document.querySelector(`[data-source="empty-clipboard-${variant}"]`);
				check(`${variant}:presenceOnlySelectablePresentation`, retained(instance, 'selectable', '', keep));
				check(`${variant}:emptyListPresentation`, ['contributions', 'exclusive', 'colors']
					.every(attribute => retained(instance, attribute, '', keep))
					&& retained(counter, 'colors', '', keep));
				check(`${variant}:clipboardKeepsSavedStrings`, keep ? ['contributions-test', 'exclusive-test', 'colors-test']
					.every(attribute => attr(clipboard, attribute) === saved) : !clipboard);
				check(`${variant}:emptyColorsOverrideDefault`, !instance.classList.contains('warm'));
				check(`${variant}:preparationContinues`, instance.id === `_empty_area_${variant}`
					&& instance.querySelector('b')?.textContent === 'Expanded empty configuration'
					&& attr(instance.querySelector('[data-empty-link]'), 'href') === '#_empty_area_target'
					&& instance.querySelector('[data-empty-link]').hasAttribute('wic-dynamic') === keep);
			}
			const inherited = document.querySelector('[data-source="inherited-color-instance"]');
			check('absentColorsInheritDefault', inherited.classList.contains('warm')
				&& retained(inherited, 'colors', 'warm: true', keep));
			check('missingConfigurationsStayAbsent', all('[data-source^="empty-missing-"]').length === (keep ? 3 : 2)
				&& all('[data-source^="empty-missing-"]').every(element =>
					['selectable', 'lock', 'contributions', 'exclusive', 'colors', 'expression',
						'contributions-test', 'exclusive-test', 'colors-test']
						.every(attribute => !element.hasAttribute(attribute))));
			check('savedDebugPolicyStillApplies', document.getElementById('empty-area').hasAttribute('scope') === keep
				&& document.querySelectorAll('wic-debug').length === Number(keep));
		} else if (name === 'labels-cleanup' || name === 'labels-keep') {
			const keep = name === 'labels-keep';
			const instance = document.querySelector('[data-source="label-instance"]');
			const counter = instance.querySelector('[data-source="label-counter"]');
			const link = instance.querySelector('[data-label-link]');
			for (const { owner, attribute, value } of labelValues) {
				const element = document.querySelector(`[data-source="${owner}"]`);
				check(`${owner}:${attribute}:attributePresentation`,
					element ? retained(element, attribute, value, keep) : !keep && owner !== 'label-instance' && owner !== 'label-counter');
			}
			check('nullAndThisScalarExpressionsAccepted', retained(instance, 'selectable', 'null + this', keep)
				&& retained(counter, 'expression', 'null + this', keep));
			check('descendantsAndLaterOwnersPreparedAfterLabelErrors', instance.id === '_label_area_choice'
				&& attr(link, 'href') === '#_label_area_target' && link.hasAttribute('wic-dynamic') === keep
				&& retained(document.querySelector('[data-label-later]'), 'expression', 'null + this + _label_area_points', keep));
			check('savedDebugPolicyStillApplies', document.getElementById('label-area').hasAttribute('scope') === keep
				&& document.querySelectorAll('wic-debug').length === Number(keep));
		} else if (name === 'list-copies-cleanup' || name === 'list-copies-keep') {
			const keep = name === 'list-copies-keep';
			const instance = document.querySelector('[data-source="copy-instance"]');
			const counter = instance.querySelector('[data-source="copy-counter"]');
			const clipboard = document.querySelector('[data-source="copy-clipboard"]');
			const link = instance.querySelector('[data-copy-link]');
			check('invalidScalarCopiesRemoved', !instance.hasAttribute('selectable') && !counter.hasAttribute('expression'));
			check('providedReceiverShowsCopyError', counter.classList.contains('error'));
			const sameEntries = (element, attribute, expected) => {
				const value = attr(element, attribute);
				return keep ? value !== null && value.split('; ').sort().join('; ') === expected.split('; ').sort().join('; ')
					: value === null;
			};
			for (const [attribute, expected] of [
				['contributions', 'before += 2; imported += 3; after += true'],
				['exclusive', 'before: false; imported; after: true'],
				['colors', 'before: false; imported: true; after: true'],
			]) check(`receiver:${attribute}:copyResolved`, sameEntries(instance, attribute, expected));
			check('counterListCopyResolved', sameEntries(counter, 'colors', 'before: false; imported: true; after: true'));
			check('clipboardKeepsSavedStrings', keep
				? copyClipboardValues.every(([attribute, value]) => attr(clipboard, attribute) === value) : !clipboard);
			check('malformedAddressesInCopiedListPreserveValidItem',
				retained(document.getElementById('misc-copies'), 'contributions', 'after += 1', keep));
			check('descendantsAndLaterOwnersPreparedAfterCopyErrors', instance.id === '_copy_area_choice'
				&& attr(link, 'href') === '#_copy_area_target' && link.hasAttribute('wic-dynamic') === keep
				&& retained(document.querySelector('[data-copy-later]'), 'expression', '_copy_area_points', keep));
			check('savedDebugPolicyStillApplies', document.getElementById('copy-area').hasAttribute('scope') === keep
				&& document.querySelectorAll('wic-debug').length === Number(keep));
		} else if (name === 'parsing-cleanup' || name === 'parsing-keep') {
			const keep = name === 'parsing-keep';
			const instance = document.querySelector('[data-source="parsing-instance"]');
			const counter = instance.querySelector('[data-source="counter"]');
			const clipboard = document.querySelector('[data-source="clipboard"]');
			const link = instance.querySelector('[data-parsing-link]');
			check('onlyAcceptedConfigurationsRemain', instance.id === '_parse_area_choice'
				&& !instance.hasAttribute('lock') && !instance.hasAttribute('freeze')
				&& retained(instance, 'contributions', 'before += 1; after += round(2.5)', keep)
				&& retained(instance, 'exclusive', 'club; later: true; imported', keep)
				&& retained(instance, 'colors', 'warm: _parse_area_points > 0; cool: false', keep));
			check('descendantsPreparedAfterOwnerErrors', !counter.hasAttribute('expression')
				&& attr(link, 'href') === '#_parse_area_target' && link.hasAttribute('wic-dynamic') === keep);
			check('clipboardKeepsSavedStrings', keep ? attr(clipboard, 'expression-bad') === 'unknown(@bad)'
				&& attr(clipboard, 'contributions-bad') === 'clipboard_points += unknown(@bad)'
				&& attr(clipboard, 'exclusive-bad') === 'club; gated: [1]'
				&& attr(clipboard, 'colors-bad') === 'broken: @points.value' && attr(clipboard, 'expression-valid') === '2 ^ 3 ^ 2'
				&& attr(clipboard, 'contributions-valid') === 'points += {other:contributions}'
				&& attr(clipboard, 'exclusive-valid') === 'club; gated: true'
				&& attr(clipboard, 'colors-valid') === "warm: selected('other') & true" : !clipboard);
			check('validConfigurationsAndLaterOwnersRemain', retained(instance, 'selectable', 'true', keep)
				&& retained(document.querySelector('[data-parsing-later]'), 'expression', '_parse_area_points + ceil(2.5)', keep));
			check('savedDebugPolicyStillApplies', document.getElementById('parse-area').hasAttribute('scope') === keep
				&& document.querySelectorAll('wic-debug').length === Number(keep));
		} else if (name === 'forwarded-arguments') {
			const label = document.getElementById('_trip_label0');
			check('promotedScopedId', label?.matches('#trip > inner-label') && !document.querySelector('priced-label'));
			check('nestedValue', label?.querySelector('wic-show')?.textContent === '3');
			const note = label?.querySelector('b');
			check('suppliedAttributeOnly', attr(note, 'title') === '2 + 1' && note?.textContent === 'amount');
		} else if (name === 'forwarded-placeholders') {
			const parent = document.querySelector('forward-parent');
			const child = parent.querySelector('forward-child');
			const supplied = child.querySelector('main > placeholder');
			const link = supplied?.querySelector('a');
			check('forwardedScopeIds', parent.id === '_outer_area_parent' && child.id === '__outer_area_parent_child');
			check('suppliedPlaceholderRetained', attr(supplied, 'for') === 'body'
				&& link?.textContent === 'Supplied @text' && child.querySelectorAll('placeholder').length === 1);
			check('forwardedDynamicContent', link?.id === '___outer_area_parent_child_target'
				&& attr(link, 'href') === '#__outer_area_parent_target');
			check('forwardingWrappersConsumed', !parent.querySelector('replacement') && !parent.querySelector('b')
				&& !parent.hasAttribute('scope') && !child.hasAttribute('scope') && !link.hasAttribute('wic-dynamic'));
		} else if (name === 'discovery-and-discarded-branches') {
			check('initialDeclarationsSaved', document.querySelector('#rescued b')?.textContent === 'Rescued declaration'
				&& attr(document.querySelector('#rescued'), 'title') === 'Saved before discard'
				&& document.querySelector('#rescued-after b')?.textContent === 'Rescued declaration'
				&& attr(document.querySelector('#rescued-after'), 'title') === 'Saved before discard'
				&& document.querySelector('#ordinary b')?.textContent === 'Ordinary declaration');
			check('unusedAndDiscardedCyclesNotReached',
				document.querySelector('#shell strong')?.textContent === 'Surviving replacement'
				&& !document.querySelector('#shell unused-cycle, #shell replacement, #shell template')
				&& !document.querySelector('template#ReScUeD-Choice'));
			const native = document.querySelector('template[data-native-container]');
			const cyclic = native.content.querySelector('unused-cycle');
			check('nativeDeclarationsUndiscovered', !document.querySelector('[data-native-outside]').hasAttribute('id')
				&& !document.querySelector('[data-native-outside]').hasAttribute('title')
				&& native.content.querySelector('template#native-only').content.querySelector('b')?.textContent
					=== 'Native declaration');
			check('nativeInstancesAndDirectivesInert', !cyclic.hasAttribute('id') && cyclic.hasAttribute('scope')
				&& attr(cyclic, 'contributions') === '@@inert'
				&& attr(native.content.querySelector('a'), 'href') === '#@inert'
				&& native.content.querySelector('a').hasAttribute('wic-dynamic'));
		} else if (name === 'finite-depth-100') {
			const instances = all('body finite-choice');
			check('exactly100Accepted', instances.length === 100
				&& instances.every(element => element.hasAttribute('id') && element.hasAttribute('selectable')));
			check('finiteDefaultTerminates', instances[99]?.querySelector('[data-terminal]')?.textContent === 'Default end'
				&& !document.querySelector('body replacement, body placeholder'));
			check('suppliedPathPreserved', instances.slice(0, 99)
				.every((element, index) => element.id === `finite-${index + 1}`));
		} else if (name === 'finite-depth-101-distinct') {
			const instances = all('body *').filter(element => /^step-\d+$/.test(element.localName));
			check('100DistinctInvocationsAccepted', instances.length === 101
				&& instances.slice(0, 100).every(element => element.hasAttribute('id')
					&& attr(element, 'title') === 'Saved' && element.hasAttribute('selectable')));
			const refused = document.querySelector('step-101');
			check('refusalPrecedesAllPreparation', !refused.hasAttribute('id') && !refused.hasAttribute('title')
				&& !refused.hasAttribute('selectable') && refused.hasAttribute('scope')
				&& attr(refused, 'contributions') === '@untouched'
				&& attr(refused.querySelector('wic-show'), 'expression') === '@untouched'
				&& refused.querySelector('wic-show').hasAttribute('scope')
				&& attr(refused.querySelector('a'), 'href') === '#@untouched'
				&& refused.querySelector('a').hasAttribute('wic-dynamic'));
		} else if (name === 'direct-and-growing-recursion') {
			for (const tag of ['direct-choice', 'growing-choice']) {
				const instances = all(`body ${tag}`);
				const refused = instances[100];
				check(`${tag}:100Accepted`, instances.length === 101
					&& instances.slice(0, 100).every(element => element.hasAttribute('id') && element.hasAttribute('selectable')));
				check(`${tag}:refusedUntouched`, refused && !refused.hasAttribute('id') && !refused.hasAttribute('selectable'));
				if (tag === 'direct-choice') {
					check('directAuthoredRefusalPreserved', attr(refused, 'contributions') === 'points += 1'
						&& refused.querySelector('b')?.textContent === 'Authored refusal content'
						&& instances.slice(0, 100).every(element => element.firstElementChild?.textContent === 'Started'));
				} else {
					check('replacementGrowthBounded', refused.querySelectorAll('replacement > div').length === 1
						&& refused.querySelectorAll('div').length === 100 && refused.querySelector('b')?.textContent === 'Seed');
				}
			}
		} else if (name === 'alternating-recursion') {
			const instances = all('body choice-a, body choice-b');
			const refused = instances[100];
			check('shared100Allowance', instances.length === 101
				&& instances.slice(0, 100).every((element, index) => element.hasAttribute('id')
					&& element.localName === (index % 2 === 0 ? 'choice-a' : 'choice-b'))
				&& instances.slice(0, 100).filter(element => element.localName === 'choice-a').length === 50
				&& instances.slice(0, 100).filter(element => element.localName === 'choice-b').length === 50);
			check('alternatingRefusalUntouched', refused?.localName === 'choice-a' && !refused.hasAttribute('id')
				&& !refused.hasAttribute('selectable') && attr(refused, 'class') === 'authored'
				&& refused.querySelector('b')?.textContent === 'Unexpanded');
		} else if (name === 'sibling-and-independent-branches') {
			for (const branch of ['left', 'right']) {
				const instances = all(`#parent branch-choice[id^="${branch}-"]`);
				const refused = document.getElementById(`${branch}-100`);
				check(`${branch}:ancestorConsumesOneSlot`, instances.length === 100
					&& instances.slice(0, 99).every(element => element.hasAttribute('selectable'))
					&& !refused.hasAttribute('selectable')
					&& refused.querySelector('replacement b')?.textContent === 'Finite end');
			}
			const later = all('#later-1, #later-1 branch-choice');
			check('independentRootRetainsFullAllowance', later.length === 100
				&& later.every(element => element.hasAttribute('selectable'))
				&& document.querySelector('#later-100 > b')?.textContent === 'Finite end'
				&& !document.querySelector('#later-1 replacement'));
			check('activeAncestorRetained', document.getElementById('parent').hasAttribute('selectable'));
		} else if (name === 'scope-diagnostics') {
			const ordinary = document.querySelector('[data-source="ordinary"]');
			const instance = document.querySelector('[data-source="instance"]');
			const valued = document.querySelector('[data-source="valued"]');
			check('scopeAndOrdinaryDirectivesRemoved', !ordinary.hasAttribute('scope')
				&& !ordinary.hasAttribute('wic-dynamic') && !valued.hasAttribute('scope'));
			check('missingDepthUsesEmptyPrefix', attr(ordinary, 'href') === '#__missing/__also'
				&& instance.id === '__choice' && !instance.hasAttribute('contributions'));
			check('valuedScopeStillAllocatesId', /^section_\d+$/.test(valued.id));
			check('unrelatedValidMarkupPrepared',
				document.getElementById('_valid_area_valid')?.querySelector('b')?.textContent
				=== 'Expanded despite errors' && attr(document.querySelector('[data-valid]'), 'href') === '#_valid_area_valid'
				&& attr(document.querySelector('[data-valid]'), 'title') === '@literal');
			check('emptyAuthoredScopeIdIsValid', attr(document.querySelector('[data-empty]'), 'href') === '#__valid'
				&& document.querySelector('[data-empty]').parentElement.hasAttribute('id')
				&& document.querySelector('[data-empty]').parentElement.id === '');
		}
		return checks;
	}, {
		name,
		emptyClipboardValues: emptyVariants.map(({ name, value }) => [name, value]),
		copyClipboardValues: name.startsWith('list-copies-') ? [
			['expression-test', invalidScalarCopy],
			...listCopyOwners[2][1].map(attribute => [attribute, listCopyValue(attribute)]),
			['contributions-errors', listCopyGeneric],
		] : [],
		labelValues: name.startsWith('labels-') ? labelOwners.flatMap(([owner, attributes]) =>
			attributes.map(([attribute, kind]) => ({ owner, attribute,
				value: owner === 'label-clipboard' ? labelAttributeValue(kind) : acceptedLabelValue(kind, '_label_area_'),
			}))).concat(labelOwners[0][1].map(([attribute, kind]) => ({
				owner: 'label-template', attribute, value: labelAttributeValue(kind),
			}))) : [],
	});
}

/** The expected diagnostics identify source selectors and complete payload fields for comparison with live elements. */
function expectedDiagnostics(name) {
	const guard = (selector, templateId) => ({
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
	const listError = (selector, attributeName, attributeValue, reason) => ({
		type: 'error', selector, payload: { attributeName, attributeValue, offendingPart: attributeValue, reason },
	});
	if (name === 'expansion-cleanup' || name === 'expansion-keep') return [];
	if (name === 'controls-cleanup' || name === 'controls-keep') {
		const controlError = (marker, attributeName, attributeValue, reason, resolvedValue) => ({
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
			for (const attribute of attributes) {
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
	const syntaxError = (owner, attributeName, attributeValue, offendingPart, reason, details) => ({
		type: 'error', selector: `[data-source="${owner}"]`, payload: {
			attributeName, attributeValue, offendingPart, reason, ...(details && { details }),
		},
	});
	const unknown = 'Unsupported function "unknown".';
	const unknownDetails = { node: { type: 'Identifier', name: 'unknown' } };
	const copyError = (owner, attribute, value, address, reason = invalidCopy) => ({
		...syntaxError(owner, attribute, value, address, reason), copyFailure: true,
	});
	if (name === 'labels-cleanup' || name === 'labels-keep') {
		const owners = labelOwners.filter(([owner]) => owner !== 'label-clipboard');
		return owners.flatMap(([owner, attributes]) => attributes.flatMap(([attributeName, kind]) =>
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
			expected.push(copyError(owner, scalarAttributes[index], invalidScalarCopy, invalidScalarCopy));
			for (const attribute of attributes) {
				for (const [address, reason] of [
					['{@target}', invalidCopy],
					["{'other':'bad name'}", 'Invalid HTML attribute name in copy address.'],
					['{1:contributions}', 'Copy target is missing. (1.contributions)'],
					["{'other':false ? a : b}", invalidCopy],
					['{@rules:@attribute}', 'Copy target attribute is missing. (_copy_area_rules._copy_area_attribute)'],
				]) expected.push(copyError(owner, attribute, listCopyValue(attribute), address, reason));
			}
		}
		for (const [address, reason] of [
			[String.raw`{'bad\xZ1':value}`, 'Invalid quoted string in copy address.'],
			['{:value}', invalidCopy], ['{other:bad;name}', invalidCopy], ['{other:bad', invalidCopy],
		]) {
			expected.push(copyError('copy-clipboard', 'contributions-errors', listCopyGeneric, address, reason));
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
	const depth = (selector, attributeName, attributeValue, offendingPart, requestedDepth) => ({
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
async function pairReceiverDiagnostics(diagnostics, expected) {
	const remaining = await Promise.all(diagnostics.map(async message => ({
		message, summary: await message.args[1]?.evaluate(payload => ({
			// Clipboard cleanup removes all saved strings, including the fixture's data-source attribute.
			marker: payload?.source?.getAttribute('data-source') ??
				[...window.fixtureSources].find(([, element]) => element === payload?.source)?.[0],
			attributeName: payload?.attributeName, attributeValue: payload?.attributeValue,
			offendingPart: payload?.offendingPart,
		})),
	})));
	return expected.map(({ selector, payload }) => {
		const index = remaining.findIndex(({ summary }) => summary && selector === `[data-source="${summary.marker}"]`
			&& payload.attributeName === summary.attributeName && payload.attributeValue === summary.attributeValue
			&& payload.offendingPart === summary.offendingPart);
		if (index < 0) return undefined;
		return remaining.splice(index, 1)[0].message;
	});
}

/** The inspector compares a live diagnostic with its actual source before serializing the remaining public fields. */
async function inspectDiagnostic(message, source, expected) {
	const warning = expected.type === 'warning';
	if (message.args.length !== (warning ? 2 : 3)) return { sourceIdentity: false, expectedArgumentCount: false };
	const prefix = await message.args[0].jsonValue();
	const observed = await message.args[1].evaluate((payload, source) => {
		// The browser performs the identity comparison while both values are still actual DOM objects.
		const sourceIdentity = source instanceof Element && payload.source === source;
		const { source: ignored, ...fields } = payload;
		return { sourceIdentity, fields, sourceKeyPresent: Object.hasOwn(payload, 'source') };
	}, source);
	const { details, ...configurationFields } = observed.fields;
	return {
		...observed,
		typeMatches: message.type === expected.type,
		prefixMatches: prefix === (warning ? '[WIC] Configuration warning:' : '[WIC] Configuration error:'),
		payloadMatches: expected.copyFailure ? Array.isArray(details?.chain)
			&& isDeepStrictEqual(configurationFields, expected.payload) : isDeepStrictEqual(observed.fields, expected.payload),
		readableReasonMatches: warning || await message.args[2].jsonValue() === expected.payload.reason,
	};
}

/**
 * Each case loads the distribution in an isolated page and checks its prepared DOM and exact diagnostics.
 * The case retains original console and source handles until every identity comparison has completed.
 */
async function checkCase(origin, fixture) {
	const result = {
		name: fixture.name, checks: {}, console: [], pageErrors: [], failedRequests: [], externalRequests: [],
		requests: [], responses: [], cleanupErrors: [],
	};
	report.cases.push(result);
	let page;
	let scriptResponse;
	const messages = [];
	const sources = [];
	const expected = expectedDiagnostics(fixture.name);
	try {
		page = await context.newPage();
		page.setDefaultTimeout(10000);
		page.on('console', message => {
			// The harness retains the original console arguments until it has compared every diagnostic's Element source.
			result.console.push({ type: message.type(), text: message.text() });
			messages.push({ type: message.type(), text: message.text(), args: message.args() });
		});
		page.on('pageerror', error => result.pageErrors.push({ message: error.message, stack: error.stack }));
		page.on('request', request => result.requests.push({ url: request.url(), type: request.resourceType() }));
		page.on('response', response => {
			result.responses.push({ url: response.url(), status: response.status() });
			if (response.url() === `${origin}/wic.min.js`) scriptResponse = response;
		});
		page.on('requestfailed', request => result.failedRequests.push({
			url: request.url(), error: request.failure()?.errorText,
		}));
		await page.route('**/*', route => {
			if (new URL(route.request().url()).origin === origin) return route.continue();
			result.externalRequests.push(route.request().url());
			return route.abort();
		});

		// The fixture uses a normal deferred classic script and exposes completion through the last prepared DOM attribute.
		await page.goto(`${origin}/${fixture.name}.html`, { waitUntil: 'load' });
		await page.waitForFunction(() =>
			document.querySelector('[data-completion]')?.getAttribute('data-ready') === '_completion_scope_done');
		if (!scriptResponse) throw new Error('The fixture did not receive the distributed script response.');
		result.servedBundleHash = hash(await scriptResponse.body());
		result.checks = await observe(page, fixture.name);

		// The harness compares each expected console object with the real reached source Element and its full public payload.
		const diagnostics = messages.filter(message => message.type === 'error' || message.type === 'warning');
		const receiverDiagnostics = ['parsing-', 'list-copies-', 'labels-'].some(prefix => fixture.name.startsWith(prefix));
		const pairedDiagnostics = receiverDiagnostics ? await pairReceiverDiagnostics(diagnostics, expected) : diagnostics;
		result.diagnostics = [];
		for (const [index, item] of expected.entries()) {
			const source = await page.evaluateHandle(selector => {
				const marker = /^\[data-source="([^"]+)"\]$/.exec(selector)?.[1];
				return document.querySelector(selector) ?? window.fixtureSources.get(marker);
			}, item.selector);
			sources.push(source);
			const observation = pairedDiagnostics[index] && source
				? await inspectDiagnostic(pairedDiagnostics[index], source, item) : { sourceIdentity: false };
			result.diagnostics.push({ expected: item, observed: observation });
		}
		result.checks.exactExpectedDiagnostics = diagnostics.length === expected.length
			&& result.diagnostics.every(({ observed }) => observed.sourceIdentity && observed.sourceKeyPresent
				&& observed.typeMatches && observed.prefixMatches && observed.payloadMatches && observed.readableReasonMatches);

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
			result.afterSourceRemoval = [];
			for (const [index, item] of expected.entries()) {
				result.afterSourceRemoval.push(pairedDiagnostics[index]
					? await inspectDiagnostic(pairedDiagnostics[index], sources[index], item) : { sourceIdentity: false });
			}
			result.checks.sourceAndOriginalPayloadSurviveEdits = result.afterSourceRemoval.every(observed =>
				observed.sourceIdentity && observed.sourceKeyPresent && observed.payloadMatches && observed.readableReasonMatches);
		}
		if (fixture.name === 'expansion-cleanup') {
			// The page adds ordinary lookalike markup after startup without calling an internal preparation operation.
			await page.evaluate(() => {
				const later = document.createElement('sample-choice');
				later.setAttribute('data-later', '');
				later.setAttribute('scope', '');
				later.setAttribute('contributions', '@later');
				later.innerHTML = '<replacement for="title"><b>Later authored content</b></replacement>';
				document.getElementById('first-area').append(later);
			});
			await page.evaluate(() => new Promise(resolve => {
				const channel = new MessageChannel();
				channel.port1.onmessage = () => {
					channel.port1.close();
					channel.port2.close();
					resolve();
				};
				channel.port2.postMessage(null);
			}));
			result.checks.laterLookalikeStaysUninitialized = await page.evaluate(() => {
				const later = document.querySelector('[data-later]');
				return !later.hasAttribute('id') && !later.hasAttribute('class') && later.hasAttribute('scope')
					&& later.getAttribute('contributions') === '@later'
					&& later.querySelector('replacement b')?.textContent === 'Later authored content';
			});
		}
		result.checks.exactServedBundle = result.servedBundleHash === expectedHash && scriptResponse.status() === 200;
		result.checks.noPageErrors = result.pageErrors.length === 0;
		result.checks.noFailedOrExternalRequests = result.failedRequests.length === 0 && result.externalRequests.length === 0;
		result.checks.onlyFixtureAndBundleRequested = result.requests.length === 2
			&& result.responses.length === 2 && result.responses.every(response => response.status === 200);
		result.checks.noUnexpectedLateDiagnostics = messages.filter(message =>
			message.type === 'error' || message.type === 'warning').length === expected.length;
	} catch (error) {
		result.harnessError = { message: error.message, stack: error.stack };
	} finally {
		// The harness disposes its console and source handles before closing this page, recording every cleanup failure.
		for (const handle of [...messages.flatMap(message => message.args), ...sources].filter(Boolean)) {
			try { await handle.dispose(); }
			catch (error) { result.cleanupErrors.push(String(error)); }
		}
		try { if (page) await page.close(); }
		catch (error) { result.cleanupErrors.push(String(error)); }
		result.checks.noPageErrors = result.pageErrors.length === 0;
		result.checks.noUnexpectedLateDiagnostics = messages.filter(message =>
			message.type === 'error' || message.type === 'warning').length === expected.length;
		result.passed = !result.harnessError && result.cleanupErrors.length === 0
			&& Object.keys(result.checks).length > 0 && Object.values(result.checks).every(Boolean);
	}
}

(async () => {
	try {
		// The harness captures the current artifact before provisioning Chrome or starting any loopback resources.
		const bundle = readFileSync(bundlePath);
		expectedHash = hash(bundle);
		report.bundleHash = expectedHash;
		report.bundleBytes = bundle.length;
		routes.set('/wic.min.js', { type: 'application/javascript; charset=utf-8', body: bundle });
		report.browserExecutable = await ensureChrome();
		for (const fixture of fixtures) {
			const html = fixtureHtml(fixture);
			writeFileSync(join(root, `${fixture.name}.html`), html);
			routes.set(`/${fixture.name}.html`, { type: 'text/html; charset=utf-8', body: html });
		}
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
		try {
			report.version = await cdp.send('Browser.getVersion');
			report.commandLine = (await cdp.send('Browser.getBrowserCommandLine')).arguments;
		} finally {
			try { await cdp.detach(); }
			catch (error) { report.cleanupErrors.push(String(error)); }
		}
		context = await browser.newContext({ serviceWorkers: 'block' });
		for (const fixture of fixtures) await checkCase(origin, fixture);
	} catch (error) {
		report.harnessError = { message: error.message, stack: error.stack };
	} finally {
		// The harness closes every resource it owns and preserves startup, page, server and cleanup errors in the final report.
		try { if (context) await context.close(); }
		catch (error) { report.cleanupErrors.push(String(error)); }
		try { if (browser) await browser.close(); }
		catch (error) { report.cleanupErrors.push(String(error)); }
		try {
			if (server.listening) {
				await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
			}
		}
		catch (error) { report.cleanupErrors.push(String(error)); }
		try { report.finalBundleHash = hash(readFileSync(bundlePath)); }
		catch (error) { report.cleanupErrors.push(String(error)); }
		report.serverRequests = serverRequests;
		report.checks = {
			correctBrowser: report.browserVersion === CHROME_VERSION,
			noExperimentalFlags: Boolean(report.commandLine) && !report.commandLine.some(argument =>
				/^--(enable-features|enable-blink-features|js-flags|enable-experimental)/.test(argument)),
			allCasesPassed: report.cases.length === fixtures.length && report.cases.every(item => item.passed),
			unchangedBundle: Boolean(expectedHash) && report.finalBundleHash === expectedHash,
			noHarnessServerOrCleanupErrors: !report.harnessError
				&& report.serverErrors.length === 0 && report.cleanupErrors.length === 0,
		};
		report.passed = Object.values(report.checks).every(Boolean);
		if (!report.passed) process.exitCode = 1;
		writeFileSync(join(root, 'report.json'), JSON.stringify(report, null, 2) + '\n');
		printBrowserReport(report);
	}
})();
