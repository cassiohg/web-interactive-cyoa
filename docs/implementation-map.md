# Implementation map

WIC enhances designer-authored HTML with reusable templates and saved configurations for CYOA interactivity. Production startup currently expands templates, prepares scopes and IDs, checks reusable configuration syntax, and resolves copies into each receiver's final expression text and winning list entries. A receiver is an instance or provided element that uses a configuration; a copy source supplies a reusable definition independently of its own local result. Runtime expression trees, evaluation and game-state behavior are not connected to this pipeline.

**Snapshot: 2026-11-10.** This map describes implemented behavior, execution paths, records, consumers and verified coverage. It exists to locate a capability without reading the entire source tree. The [objectives](design/objectives.md) and [behavior definitions](design/behaviors.md) govern requirements; source establishes what currently runs.

For example, this page reuses one definition in two scopes:

```html
<template id="my-choice"></template>
<section id="red" scope>
  <my-choice id="@choice" hide="copy('@gate', hide) && @wood < 1"></my-choice>
</section>
<section id="blue" scope>
  <my-choice id="@choice" hide="copy('red__choice', hide)"></my-choice>
  <my-choice id="@gate" hide="@gold < 1"></my-choice>
</section>
```

1. Discovery saves the template. Traversal expands all instances and resolves their IDs before copy lookup.
2. Source checking accepts red's literal copy call and preserves its `@` parameters. Red's local copy then fails because `red__gate` is missing, so its receiver result is rejected while its definition remains available.
3. Blue copies that definition using blue's scope throughout the nested calls. Its final expression is `((blue__gold < 1) && blue__wood < 1)`. Declaration order does not change that result.
4. With `keep-configurations`, receivers show their accepted final text and templates/clipboards show reusable definitions. Without it, configuration attributes and saved template/clipboard elements are removed. No expression is evaluated at this stage.

## How to use the map

Start with the coverage table, then follow the execution flow and record descriptions to the responsible source and tests. For a `wic-counter` expression, the provided-element table identifies capture and copy resolution, the startup section establishes their production connection, and the records section distinguishes reusable definitions from final text. Inspect the linked producer and consumer when a specific detail needs confirmation. A helper or test file alone does not establish a production capability.

## How to write and maintain this file

**Record only the current state of the code.** Describe existing behavior, execution/data flow, records, current limits and verification coverage. Keep revision history, previous implementations, task progress, superseded test runs and reasons for past changes in Git history or task records, outside this map.

Update the map whenever the code or its verification coverage changes. Describe implementation, production integration and verification separately: code can exist without being connected or tested, and a passing helper test does not establish a complete capability. Describe incomplete implementations through their actual behavior and limits rather than task-dependent acceptance labels.

- Organize the map around design concepts and actual execution/data flow. Introduce the system and demonstrate its operation before describing internal details.
- For each capability, explain its behavior, limits, production connection, responsible module/symbol and relevant tests. A helper, imported dependency or collected element does not establish complete behavior.
- Describe each important record's producer, fields, actual consumers, ownership and required lifetime. Distinguish saved values from live DOM values and results from intermediate configuration.
- Describe existing traversals and their ordering, including available data and completed changes at significant points. This lets a reader assess reuse without studying the whole algorithm.
- Link to focused source and tests. Summarize contracts and important exceptions; keep complete behavioral definitions in the design docs and line-by-line mechanics in source comments.
- Update every affected coverage, flow, ownership and test entry. Remove obsolete connections and entries for absent code. Keep implementation, production integration and verification status accurate independently.
- Describe absent capabilities and current boundaries factually. Keep proposed architecture, task priorities, implementation sequences and next-task recommendations in discussions or task plans.
- Record verification scope and results without implying that an isolated check verifies an unconnected production path. Keep detailed output and recovery information in the task log.
- Update the snapshot date. Before relying on a possibly stale entry, reconcile the relevant source and working changes rather than restarting a complete source-code survey.

## Behavior coverage

| Design concept | Current implementation and limits | Main source |
| --- | --- | --- |
| [Runtime](design/behaviors.md#runtime) | Native readiness, shared services, one-time debug handling and startup through copy resolution. One WIC state holds the data reused by later subtree initialization. The build bundles Solid in a classic script; no game-state computations run. | [index.ts](../src/index.ts), [runtime.ts](../src/runtime.ts), [wic-state.ts](../src/wic-state.ts), [vite.config.ts](../vite.config.ts) |
| [Template expansion](design/behaviors.md#template-expansion) | Initial saved definitions, syntax-checked defaults, placeholders/replacements, nested expansion and a shared active nesting limit of 100. Saved templates remain direct copy sources without instances. | [template-discovery.ts](../src/template-discovery.ts), [template-expansion.ts](../src/template-expansion.ts), [template-nesting.ts](../src/template-nesting.ts) |
| [Dynamic parameters](design/behaviors.md#dynamic-parameters) | Traversal binds IDs, permitted control values and ordinary opt-in attributes in their final position. Expression/list definitions retain parameters for receiver-scoped resolution. Saved scope identities support later preparation. | [configuration-capturing.ts](../src/configuration-capturing.ts), [configuration-scopes.ts](../src/configuration-scopes.ts), preparation and copying |
| [Automatic ID](design/behaviors.md#automatic-id) | One increasing sequence shared across callers and tags. Allocation preserves authored IDs, including empty ones, and avoids DOM IDs. Preparation supplies its source registry so allocation can skip saved IDs after declaration or wrapper removal. | [id-allocator.ts](../src/id-allocator.ts), `allocateId(...)` |
| [Errors](design/behaviors.md#errors) | Actual source elements and original attribute values accompany structural, label, syntax, scope, target, cycle and propagated-copy failures. Invalid list items are isolated. Runtime-game validation is absent. | [diagnostics.ts](../src/diagnostics.ts), extraction, definitions, label validation and copying |
| [Expressions](design/behaviors.md#expressions) and [rounding](design/behaviors.md#rounding-divisions) | Source syntax is checked transiently; copies become grouped operands and final receiver text is saved. Supported operators/functions/arities and identifier spelling are checked. Runtime AST storage, evaluation and rounding argument/value behavior are absent. | [configuration-definitions.ts](../src/configuration-definitions.ts), [configuration-parsing.ts](../src/configuration-parsing.ts), [configuration-copying.ts](../src/configuration-copying.ts) |
| [Instance lists](design/behaviors.md#list-attributes) | Ordered reusable entries and standalone copies; source/receiver label validation; same-type list expansion; last valid resolved label wins. Bare groups retain a null condition. List-driven state/class effects are absent. | Definitions, [label-validation.ts](../src/label-validation.ts), copying |
| [Copying](design/behaviors.md#copying) | Literal addresses target instances, saved templates and clipboards. Forward/nested references, receiver scope, compatibility checks, expression failure propagation and cyclic-call rejection are connected to preparation. Batch caches share completed source/scope results. | [configuration-copying.ts](../src/configuration-copying.ts), preparation |
| [Instance states](design/behaviors.md#instance-states), [reactivity](design/behaviors.md#reactivity) and [counters](design/behaviors.md#counters) | Saved presence flags and a Solid root exist. State signals, counter storage, evaluation, contribution updates, exclusivity, freezing, settling and corresponding DOM effects are absent. | `PreparedInstance`, `index.ts` |
| [Clicks](design/behaviors.md#clicks) | Post-default `selectable`/`selected` presence is saved before receiver validation. No choice/control click listeners or transitions exist. | `expandInstance(...)` |
| [Provided elements](design/behaviors.md#provided-elements) | Debug handling, supported configuration capture, expression/list resolution and presentation are connected. Control behavior and required/control-value validation remain absent. | Debug settings, preparation and configuration processing |

### Provided elements and configuration presentation

| Element or configuration | Current behavior |
| --- | --- |
| `wic-debug` | Only the first initial element supplies settings. Trimmed bare/empty, `true`, `t` and `1` enable flags. Only that element remains when retention is active; otherwise all initial debug elements are removed. Enabled retained settings show accepted trimmed text. |
| `wic-clipboard` | Its ID is resolved during traversal. Prefixed configurations are syntax-checked reusable sources, with no local substitution, copy lookup or receiver result. Without retention, its children replace the wrapper after traversal and saved configuration processing. Definitions remain in the preparation operation's registry. |
| `wic-counter` | Saves present `id`, `expression` and `colors`; expression/list attributes are receivers but cannot supply copy targets. Copies and parameters resolve into final text/items. Missing-expression validation, content updates and class effects are absent. |
| `wic-cloner`, `wic-cloner-remover`, `wic-summary`, `wic-reset` | Saved in the provided-element map with supported dynamic and fixed settings. Processed configuration attributes are removed without retention. Control validation, selector initialization, cloning/removal ownership, mirroring and baseline/reset behavior are absent. |
| Discovered templates | Saved before removal; configuration defaults are syntax-checked before expansion. Retained declarations show reusable accepted text, with inert unexpanded content. Startup passes the debug retention flag to discovery. |
| Instance and counter expression/list attributes | Retained HTML shows final accepted text after copies, substitution and precedence. Rejected scalar attributes are removed. Presence-only selectable remains empty when retained; lists with no surviving entries serialize as empty strings. Without retention, processed configuration attributes are removed. |
| `scope` and ordinary `wic-dynamic` | Removed after processing when retention is false; saved scope identities remain available. Unrelated attributes, IDs and ordinary opt-in attributes remain in the DOM. |

## Actual startup and module connections

The entry is [src/index.ts](../src/index.ts). Vite builds `dist/wic.min.js` as a minified IIFE with Solid bundled, a Chrome 132 target and no public application export. The development exercise page loads the source entry through `/src`.

1. Importing [runtime.ts](../src/runtime.ts) establishes `createReadiness(document, window)` and a shared `Promise<RuntimeContext>`.
2. Native DOMContentLoaded readiness triggers initial debug processing. Runtime applies the saved state-change flag to the diagnostics singleton before exposing the context. Independent window-load readiness remains available in the context.
3. `index.ts` creates a synchronous Solid root inside the runtime promise continuation.
4. Within that root, `index.ts` calls `discoverTemplates(document, keepConfigurations)` to save and validate the initial definitions before removing declarations when appropriate. It calls [`initializeWicState(...)`](../src/wic-state.ts) with the saved templates and retention setting. State initialization registers the templates as copy sources.
5. [`initializeElements(document)`](../src/elements-initialization.ts) reads the shared state and calls `traverseElements(...)` to expand templates and capture configurations and scopes. It then validates definitions, resolves and publishes copies, and promotes clipboard children when retention is disabled.
6. `initializeElements(...)` returns maps with final records. Startup discards those maps. Later calls can pass an element or fragment root to the same function and use the saved state. Downstream runtime parsing and evaluation remain unconnected.

[readiness.ts](../src/readiness.ts) recognizes already-started native events through navigation timing; otherwise it waits for trusted events and removes completed listeners. DOM readiness does not wait for window load, and no production consumer currently waits on the separate `loaded` promise.

Reporting modules import the shared object from [diagnostics.ts](../src/diagnostics.ts). It always emits supplied errors and warnings. State-change logging is disabled by default and uses the saved flag after startup. Current preparation makes no state-change calls.

Callers import `allocateId` from [id-allocator.ts](../src/id-allocator.ts). The allocator keeps one module-level counter and uses the element's owner document for live ID lookup. Preparation supplies the saved source registry when allocating IDs for instances and scopes.

## Preparation traversal and available data

[`traverseElements(root, state)`](../src/template-expansion.ts) accepts a document, fragment or element and creates a nesting guard and batch records for that traversal. It uses the saved templates, source registry, scope cache, prepared elements and scope IDs from `WicState`. It rebuilds external ancestor context from actual ancestry and saved IDs, and descendants extend linked contexts without copying ancestor arrays at each visit. The traversal returns the newly captured records and owners. [`initializeElements(...)`](../src/elements-initialization.ts) runs the post-traversal steps before returning the final records.

| Phase | Work and available data |
| --- | --- |
| Before visits | Discovery has saved authored template IDs, ordinary/accepted defaults, reusable configurations, actual declarations and independent content snapshots. Definitions match ASCII-normalized tag names regardless of declaration order. |
| `visit(element, scope)` | Native template contents remain inert. Already prepared elements are traversed without expanding/capturing them again; saved scope IDs still contribute to descendant context. |
| Matched template invocation | The nesting guard counts active invocations across definitions, including replacement-introduced instances, and refuses the 101st before preparation. Completed branches release their allowance; an error unwinds it. |
| `expandInstance(...)` | Applies accepted defaults except `id` only where the instance lacks the attribute, ensures an ID, resolves placeholders, and returns one `PreparedInstance`. Its attribute map shares inherited definitions through distinct captured records; presence flags are saved before receiver validation. |
| Shared scope preparation | A present `scope` ensures an ID and warns on a nonempty ignored value. The element's own attributes use ancestor scopes, excluding itself. |
| Attribute capture | Instances and recognized provided HTML elements process IDs first. Permitted nonconfiguration values are substituted immediately; expression/list values remain literal. Ordinary HTML processes its saved semicolon-separated `wic-dynamic` list only after replacement placed it in its final position. |
| Scope propagation | The final own ID is saved before descendants visit. A normalized linked scope context supplies children. Processed directives are removed according to retention. Owner records store the enclosing scope used for their later copy resolution. |
| After complete traversal | Every new owner and final ID is registered. [`validateConfigurationDefinitions(...)`](../src/configuration-definitions.ts) checks captured expression/list text and reuses already checked inherited definitions. |
| Batch resolution and publication | [`resolveConfigurationCopies(...)`](../src/configuration-copying.ts) looks up copies across all saved and new sources. It materializes and publishes receiver results, while clipboards expose reusable text. |
| Clipboard wrapper promotion | With retention disabled, [`promoteClipboardChildren(...)`](../src/elements-initialization.ts) replaces clipboard wrappers with their children after batch resolution and publication. |

Replacement lookup uses direct `replacement[for]` children; the last same-name source wins. Each matching placeholder gets independent source copies. Without a replacement, the placeholder's children are promoted. The pass visits only placeholders captured from cloned template content, skipping those discarded by an earlier replacement; nested instance expansion happens afterward. Saved template content remains unchanged. Discovery never enters native template content or repeats for copied declarations.

### Dynamic substitution surfaces

`substituteScopeValue(...)` replaces original `@` runs using pre-normalized nearest-first prefixes. It replaces hyphens in scope IDs with underscores and appends `__`; inserted text is not processed again. Missing depth logs an error and uses `__`. An existing empty scope ID is a valid level. A scope's own dynamic ID is resolved against its ancestors before becoming a child prefix.

| Owner | During traversal | During receiver resolution |
| --- | --- | --- |
| Instance | `id` | `selectable`, `lock`, `force-select`, `freeze`, `hide`, `selected`, `exclusive`, `colors` |
| Clipboard | `id` | No local resolution; its four supported prefixed formats bind when copied by a receiver |
| Counter | `id` | `expression`, `colors` |
| Cloner | `id`, `location`, `template` | None |
| Cloner remover | `id`, `for` | None |
| Summary / reset | Summary: `id`, `selector`; reset: `id` | None |
| Ordinary HTML | Existing attributes named by `wic-dynamic`; attribute-node aliases are deduplicated | None |

`wic-debug`, unknown `wic-` elements, fixed-value settings and cloner `limit` do not participate in automatic substitution. Shared scope handling still applies to unknown WIC and foreign-namespace elements; ordinary substitution is limited to eligible HTML.

## Records, consumers, and lifetime

| Record | Producer and contents | Consumers and lifetime |
| --- | --- | --- |
| `Readiness` / `RuntimeContext` | Runtime supplies DOM/load promises, document and debug settings. | Startup uses the saved flags for discovery and preparation. The flags belong to the document runtime. |
| `WicState` | Startup initializes one module-level object with saved templates, retention setting, nesting limit, the source registry and scope and element bookkeeping. | Initial document and later subtree calls use the same state. Preparation tests initialize fresh state after setting up their own documents and templates. |
| `SavedTemplate` | Discovery saves `id`, actual `element`, accepted/default `attributes`, original-context `configurations` and `cloneContent()`. | Expansion, nesting guard and copy registry use the saved definition independently of DOM edits/removal. Content clones are independent. |
| `PreparedInstance` | Expansion creates `attributes`, saved `template`, `selectablePresent` and `selectedPresent`. | Stored directly under the actual element in `PreparationResult.instances`. Presence remains fixed even if receiver validation rejects an authored override. |
| `PreparationResult` | Per-call `instances` and `providedElements` maps contain only new owners. | Caller-visible final text and metadata; no companion instance metadata map. Startup currently discards the result. |
| `PreparationBatch` | Traversal returns the current result maps and newly captured owners in visitation order. | Element initialization uses the current owners for validation, copy resolution and clipboard promotion. Copy resolution reads the shared registry from `WicState` to look up sources from this and earlier traversals. |
| `CapturedAttribute` | Capture saves `kind`, `originalValue` and `resolvedValue`; later stages add independent `definition` and `resolved` values. | Definitions supply copying; resolved records supply the preparation return value and retained HTML. Missing attributes have no entries. Empty authored values remain distinguishable in `originalValue`. Nonconfiguration identities/settings have no definition or resolved record. |
| `ConfigurationDefinition` | Source checking produces expression `parts` plus accepted `text`, or ordered list `items` plus accepted `text`. Parts are strings or literal `CopyReference` records. Local entries retain authored `labelText`, `expressionText` and expression parts. | Template defaults and copy resolution reuse definitions without substituting them or removing items that lose local precedence. A rejected scalar has `definition: null`; presence-only selectable has `parts: null`. |
| `ConfigurationOwner` and registry | Preparation stores actual element, saved ID, attributes, enclosing scope and copyable/receiver flags; the persistent registry indexes named owners. | New batches can use earlier definitions, including removed templates/clipboards. Counter/control owners are ineligible copy targets. Explicit cleanup of WIC-removed clones and their sources is not implemented. |
| `ScopeContext` | Interning extends a shared parent with normalized prefix, depth and a flag for quote/escape-sensitive prefixes. | Equal saved chains share receiver-context keys across sources. Weak element bookkeeping preserves IDs; actual ancestry determines later subtree contexts. |
| Resolution nodes/links | A batch creates reachable source-configuration/scope nodes, copy edges, components and completed results. Fixed addresses link once per reference; parameterized addresses link per used scope. | The batch checks cycles before caching results. Links and results expire with the batch, so later preparation can see newly available sources. |
| `ExpandedExpression` / `ExpandedList` | Resolution retains shared expression operands and nested list parts. | Publication flattens requested expressions and computes winning list labels. Only requested complete expression text is cached; source-only intermediate strings are not built. These records are transient batch data. |
| `ResolvedConfiguration` | Materialization returns `{ kind: 'expression', expressionText }` or a typed list of winning `{ kind, label, labelText, expressionText }` entries. | Stored on receiver attributes and serialized for retained HTML. Rejected/presence-only scalars have `resolved: null`; bare groups retain a null condition. No AST or reactive dependencies are stored. |
| `ExtractedConfiguration` | Structural extraction adds expression text or ordered local/copy items to a temporary captured record. | Production source checking consumes this temporary structure. Direct helper callers may retain it and call the separate AST-producing parser. Production does not populate permanent attributes' `extracted` fields. |
| Attribute/function definitions | `configuration-data.ts` supplies fixed supported names/kinds/dynamic permissions, clipboard prefix classification and function arities. | Capture, discovery, syntax checking and counter-label reservations share these tables. Function/provided lookups use null-prototype objects, so Object prototype names are not accidental entries. |
| `ConfigurationDiagnostic` | Detection supplies actual source, attribute name, complete original value, reason, offending part and optional details. | Diagnostics emit supplied context without rereading HTML. Source references survive removal; missing values are `null` and authored emptiness is `""`. |

## Configuration capture

[configuration-capturing.ts](../src/configuration-capturing.ts) exports `processInstanceConfiguration(...)`, `processProvidedConfiguration(...)` and `processOrdinaryAttributes(...)` for traversal to call directly. The first two share `processConfigurationAttribute(...)`, which reads present attribute nodes and saves complete values without later DOM rereads. Capture precedes descendant visits, so descendant side effects do not rewrite the parent's saved input. Source validation waits until traversal completes; template default validation has already happened during discovery.

| Captured owner | Supported attributes when present |
| --- | --- |
| Instance | `id`; expressions in `selectable`, `lock`, `force-select`, `freeze`, `hide`; contributions in `selected`; groups in `exclusive`; colors in `colors` |
| Clipboard | `id` and full names beginning `expression-`, `selected-`, `exclusive-`, `colors-` |
| Counter | `id`, `expression`, `colors` |
| Cloner | `id`, `location`, `template`, `limit`, `mode`, `order` |
| Cloner remover | `id`, `for`, `order` |
| Summary / reset | Summary: `id`, `selector`; reset: `id` |

For `selected="@gold += 2"` in scope `blue`, the final saved record can be inspected without reading the live DOM:

```ts
const selected = prepared.instances.get(element)?.attributes.get('selected');
// selected.originalValue === '@gold += 2'
// selected.definition.text === '@gold += 2'
// selected.resolvedValue === 'blue__gold += 2'
// selected.resolved.items[0].label === 'blue__gold'
```

These comments illustrate a known contribution record; callers must narrow optional/discriminated fields when using them. Its `resolved` value contains text, not a parsed number tree. An inherited record's original value is the accepted template default supplied to the instance; the template's separate record retains the full authored value for source diagnostics.

## Configuration extraction

[configuration-extraction.ts](../src/configuration-extraction.ts) supplies structural extraction to source checking. It consumes the saved record's text, trims scalars, splits lists at unquoted semicolons and preserves item order/duplicates. Contributions split at the first unquoted `+=`; groups/colors split at the first unquoted `:`. Bare groups retain a null expression. Whole `copy(...)` calls, including outer parentheses, become standalone-copy items; copies inside local expressions remain in their expression text.

For example, extracting `selected="gold += 2; wood += bonus"` yields this temporary structure:

```ts
{
	items: [
		{ kind: 'entry', labelText: 'gold', expressionText: '2' },
		{ kind: 'entry', labelText: 'wood', expressionText: 'bonus' },
	],
}
```

Empty segments are ignored. Present bare/empty/whitespace/semicolon-only lists produce a format-specific empty-list error; missing attributes do not. An unclosed string discards its current item through the end while preserving earlier complete items. Missing separators or pair components discard only that item. A nonempty malformed list does not also receive an empty-input error after all its items fail. Extraction itself does not decode labels, check copy addresses, bind scopes or change HTML.

## Source validation and configuration parsing

`readConfigurationDefinition(...)` in [configuration-definitions.ts](../src/configuration-definitions.ts) validates extracted source text and returns reusable definitions. It checks template syntax before defaults and other owner syntax after traversal. Local labels are checked before their expressions. Invalid scalar expressions return null; invalid list items are omitted while accepted entries retain authored order, duplicate labels, copy calls and `@` parameters. A bare/empty/whitespace-only `selectable` returns a presence-only definition without an error or copyable expression.

Both copy forms accept a quoted literal ID and a bare or quoted literal HTML attribute name. Address strings use JavaScript string escaping; bare names exclude call/list delimiters and whitespace. Operators within an otherwise valid bare name are literal name characters, not computed arguments. Attribute lookup normalizes ASCII case. Source checking rejects computed arguments, malformed strings and unsupported expression syntax; strings containing copy-like text remain strings. WIC calls accept a single trailing comma without adding an argument.

`validateConfigurationExpressionSyntax(...)` in [configuration-parsing.ts](../src/configuration-parsing.ts) uses the configured jse-eval dialect and transient syntax trees. Source checking masks parameters as identifier text and copy calls as grouped operands solely for this check. The validator checks every reachable branch, supported nodes/operators/functions and arities; it neither resolves counter/state targets nor stores runtime trees. The parser subclass rejects permissive extra expressions and missing argument separators. Identifier characters follow directly written `IdentifierName` rules; Unicode identifier escapes are unsupported, JavaScript keywords and `null`/`this` are identifiers, and `true`/`false` remain literals.

[label-validation.ts](../src/label-validation.ts) owns identifier spelling, reserved names and string decoding. Counter labels exclude WIC function names. Unquoted groups accept WIC identifiers, including function names; quoted groups accept decoded strings including empty names and whitespace. Colors accept their defined quoted/unquoted names and exclude reserved state classes. `readQuotedString(...)` decodes complete JavaScript strings, including escapes and line continuations; `readListLabel(...)` returns a decoded label or format error. Receiver resolution validates substituted label spelling through `parseListLabel(...)` before accepting an entry. These helpers do not validate CSS identifiers or HTML class tokens.

The separate `parseConfigurationAttributeExpressions(...)` helper still accepts extracted records, saves whole-tree-validated ASTs/labels and compacts rejected list items. Its direct tests cover dialect/AST behavior, including its older copy-call argument representation. **Production does not call that AST-saving helper.** It is not a connected final-expression parser and does not establish that runtime parsing or evaluation is implemented.

For `selected="gold += 2; wood += unknown(1)"`, production saves a reusable definition containing only gold and a resolved value like:

```ts
{
	kind: 'contributions',
	items: [{ kind: 'entry', labelText: 'gold', label: 'gold', expressionText: '2' }],
}
```

The rejected wood item produces a diagnostic using the actual source and complete original value. No runtime AST is attached to the surviving entry.

## Copy resolution

[configuration-copying.ts](../src/configuration-copying.ts) exports `createCopyResolutionBatch(...)`, `materializeConfiguration(...)` and `serializeConfiguration(...)`. Preparation registers all newly traversed owners and validates all definitions before creating the batch, so forward references see completed IDs and reusable source syntax.

1. The resolver discovers only source-configuration/scope combinations reachable from new receivers. A nested copy changes its source while retaining the original receiver context. Fixed references use one batch link; scoped references use one link per context that reaches them. Missing/ineligible targets, missing or rejected definitions, presence-only selectable sources and incompatible formats are diagnosed.
2. Iterative graph walks identify strongly connected components before any results are cached. Every edge participating in a cycle is invalidated, with concrete cycle paths in diagnostics. Independent list entries remain usable, including through callers outside the cycle.
3. Dependencies resolve before their callers. Expression copies supply shared grouped operands; failures reject the containing expression and propagate along dependent chains. List copies preserve entry sequences at their call position. Changed local text receives a transient syntax check; quote/escape-sensitive scope prefixes require actual imported text because they can change token boundaries.
4. Publication flattens only requested expression text. List publication scans from the end, keeps the first encountered valid value per label and skips previously visited shared lists. This implements last-valid-label precedence without constructing a map for every intermediate list or expanding repeated shared branches exponentially. Relative order between different winning labels is not a behavioral guarantee.

Completed graph results are shared by source configuration and receiving scope, including a diamond's common dependency. Definitions remain independent of receiver failures and precedence; nothing replaces the original source with its local result. Each later call builds fresh link/result caches against the retained registry, so a source unavailable in an earlier batch may satisfy a new receiver. Already prepared receivers keep their earlier results. There is no reactive target reevaluation or clone-removal registry cleanup.

## Verification map

The following suites locate coverage; their existence alone does not establish a passing run. Commands and browser provisioning are in [test.md](test.md).

| Area | Focused source coverage |
| --- | --- |
| Readiness/runtime lifetime | [readiness.test.ts](../tests/readiness.test.ts), [runtime.test.ts](../tests/runtime.test.ts) and isolated runtime fixture |
| Debug, IDs and diagnostics | [debug-settings.test.ts](../tests/debug-settings.test.ts), [id-allocator.test.ts](../tests/id-allocator.test.ts), [diagnostics.test.ts](../tests/diagnostics.test.ts) |
| Saved template definitions | [template-discovery.test.ts](../tests/template-discovery.test.ts): detached snapshots, declaration matching and no discovery of copied/nested native declarations |
| Expansion/presence | [template-expansion.test.ts](../tests/template-expansion.test.ts): defaults, overrides, replacements, independent content, saved presence and nested forwarding |
| Repeated/later preparation | [element-preparation.test.ts](../tests/element-preparation.test.ts): document/fragment/element roots, saved services, per-call records and retention |
| Nesting limit | [template-nesting.test.ts](../tests/template-nesting.test.ts): finite boundaries, growing/direct/alternating nesting, sibling allowance, early refusal and exception unwinding |
| Scope propagation | [traversal-scope-preparations.test.ts](../tests/traversal-scope-preparations.test.ts): scope presence, shared allocation, empty IDs, warnings, saved identities and moved-scope ancestry |
| Dynamic attributes | [dynamic-parameters.test.ts](../tests/dynamic-parameters.test.ts): direct substitution, raw configuration capture, three processing paths, ID-first diagnostics and expanded replacement content |
| Startup | [startup.test.ts](../tests/startup.test.ts): actual `index.ts` import through an isolated fixture under both retention settings |
| Capture/extraction | [configuration-capture.test.ts](../tests/configuration-capture.test.ts), [configuration-extraction.test.ts](../tests/configuration-extraction.test.ts): maps, source text, capture timing, inert/discarded content, list structure, quoted delimiters, empty lists and malformed-item isolation |
| Labels/parser boundary | [label-validation.test.ts](../tests/label-validation.test.ts), [configuration-parsing.test.ts](../tests/configuration-parsing.test.ts): direct label/AST helpers plus production definition/final-text assertions, identifier rules, quoted decoding, presence defaults, source diagnostic context and later preparation |
| Reusable source syntax | [configuration-definitions.test.ts](../tests/configuration-definitions.test.ts): literal/bare/quoted copy addresses, escaping, operator and argument boundaries, trailing commas, dynamic definitions, preserved order and invalid-item isolation |
| Copy resolution and sharing | [copy-resolution.test.ts](../tests/copy-resolution.test.ts): both-order red/blue, forward/nested copies, direct templates/default validation, scoped labels/precedence, cycles, missing/incompatible targets, retention, later batches, ordinary replacement scopes, saved-source ID protection, diamond identity, shared-list traversal and expression-chain materialization |

Browser harnesses use Chrome for Testing 132.0.6834.159:

- [check-bundle.cjs](../tests/check-bundle.cjs) checks classic-script startup, bundled dependencies, runtime errors and added public globals.
- [check-runtime.cjs](../tests/check-runtime.cjs) checks native initialization timing and one-time debug/template processing.
- [check-preparation.cjs](../tests/check-preparation.cjs) checks combined expansion, dynamic scopes, accepted configuration presentation, source syntax/label diagnostics and actual diagnostic source identity before and after removal under both retention settings.
- [check-copies.cjs](../tests/check-copies.cjs) checks copy behavior through the built startup entry, including both document orders, retention/cleanup, template/clipboard sources, list precedence, cycles, ordinary replacement markup and saved-source IDs.
- [check-playground.cjs](../tests/check-playground.cjs) checks Vite resources, styles and source execution.

Recorded verification includes passing TypeScript checking, the production build, all 454 root source cases (3,260 assertions, including 50 reusable-definition cases and 15 copy-resolution cases), and all five browser harnesses on Chrome 132.0.6834.159. The preparation harness passes 18 fixtures with 338 exact diagnostic payload/source checks; the copy harness passes four document-order/retention combinations, and the runtime harness passes five timing cases. Source tests verify that fresh WIC state clears saved copy sources, the diamond shares its dependency by identity in each receiver scope, fixed references link once across scopes, repeated list branches are visited once per materialization, and a 1,000-link expression chain does not cache intermediate strings. Browser checks establish built-entry behavior, diagnostic identity, configuration cleanup and ordinary replacement scope ordering. These checks do not establish final runtime parsing, evaluation, control behavior, reactivity or reset. Detailed command output and final report paths belong in the recovery log.
