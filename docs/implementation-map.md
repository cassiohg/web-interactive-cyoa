# Implementation map

WIC enhances designer-authored HTML with reusable templates and saved configurations for CYOA interactivity. Production startup expands templates, prepares scopes and IDs, checks reusable configuration syntax, and resolves copies before parsing and saving each receiver's expressions and winning list entries. A receiver is an instance or provided element that uses a configuration. A copy source supplies a reusable definition independently of its local result. Startup also validates provided elements and resolves their references against the prepared document. After preparation, startup settles instance states, contributions, counter displays and summary mirrors before enabling choice and reset clicks. Reset restores instance defaults and rebuilds the game state from saved configurations through the same settling sequence.

**Snapshot 2026-11-28.** This map describes implemented behavior, execution paths, records, consumers and verified coverage. It exists to locate a capability without reading the entire source tree. The [objectives](design/objectives.md) and [behavior definitions](design/behaviors.md) govern requirements. Source establishes what currently runs.

For example, this page reuses one definition in two scopes:

```html
<template id="my-choice"></template>
<section id="red" scope>
  <my-choice id="@choice" hide="copy('@gate', 'hide') && @wood < 1"></my-choice>
</section>
<section id="blue" scope>
  <my-choice id="@choice" hide="copy('_red_choice', 'hide')"></my-choice>
  <my-choice id="@gate" hide="@gold < 1"></my-choice>
</section>
```

1. Discovery saves the template. Traversal expands all instances and resolves their IDs before copy lookup.
2. Structural extraction accepts red's literal copy address and preserves its `@` parameters. Red's local copy then fails because `_red_gate` is missing, so its receiver result is rejected while its definition remains available.
3. Blue copies that definition using blue's scope throughout the nested calls. WIC parses `((_blue_gold < 1) && _blue_wood < 1)` and saves the tree with blue's resolved configuration. Declaration order does not change that result.
4. With `keep-configurations`, receivers show their accepted final text and templates/clipboards show reusable definitions. Without it, configuration attributes and saved template/clipboard elements are removed. The batch then evaluates the saved tree against the shared counters. Both counters start at zero, so the blue instance receives the hidden attribute.

## How to use the map

Start with the coverage table, then follow the execution flow and record descriptions to the responsible source and tests. For a `wic-counter` expression, the provided-element table identifies capture and copy resolution, the startup section establishes their production connection, and the records section distinguishes reusable definitions from final text and parsed trees. Inspect the linked producer and consumer when a specific detail needs confirmation. A helper or test file alone does not establish a production capability.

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
| [Runtime](design/behaviors.md#runtime) | Native readiness, shared services, one-time debug handling and startup through initial reactive settling and choice click capture. One WIC state holds the data reused by later subtree initialization. The build bundles Solid in a classic script. | [index.ts](../src/index.ts), [runtime.ts](../src/runtime.ts), [wic-state.ts](../src/wic-state.ts), [vite.config.ts](../vite.config.ts) |
| [Template expansion](design/behaviors.md#template-expansion) | Initial saved definitions, syntax-checked defaults, placeholders/replacements, nested expansion and a shared active nesting limit of 100. Saved templates remain direct copy sources without instances. | [template-discovery.ts](../src/template-discovery.ts), [template-expansion.ts](../src/template-expansion.ts), [template-nesting.ts](../src/template-nesting.ts) |
| [Dynamic parameters](design/behaviors.md#dynamic-parameters) | Traversal binds IDs, permitted attributes on provided elements and ordinary opt-in attributes in their final position. Expression/list definitions retain parameters for receiver-scoped resolution. Saved scope identities support later preparation. | [configuration-capturing.ts](../src/configuration-capturing.ts), [configuration-scopes.ts](../src/configuration-scopes.ts), preparation and copying |
| [Automatic ID](design/behaviors.md#automatic-id) | One increasing sequence shared across callers and tags. Allocation preserves authored IDs, including empty ones, and avoids DOM IDs. Preparation supplies its source registry so allocation can skip saved IDs after declaration or wrapper removal. | [id-allocator.ts](../src/id-allocator.ts), `allocateId(...)` |
| [Errors](design/behaviors.md#errors) | Actual source elements and original attribute values accompany missing required attributes and structural, label, syntax, scope, target, cycle and propagated-copy failures. Invalid list items are isolated. Runtime errors include the saved receiver and expression context, including invalid state targets, rounding arguments, contribution values, and counter overflow. | [diagnostics.ts](../src/diagnostics.ts), capture, extraction, definitions, label validation and copying |
| [Expressions](design/behaviors.md#expressions) and [rounding](design/behaviors.md#rounding-divisions) | Templates and inert clipboards receive a transient syntax check. Once copies resolve, WIC strictly parses the complete receiver expression and saves its text and tree. Supported operators, function names and arities, and identifier spelling are checked. Runtime evaluation reads live counters and instance states and provides the three rounding functions. | [configuration-reading.ts](../src/configuration-reading.ts), [expression-parsing.ts](../src/expression-parsing.ts), [expression-evaluation.ts](../src/expression-evaluation.ts) |
| [Instance lists](design/behaviors.md#list-attributes) | Ordered reusable entries and standalone copies. WIC validates labels in the source and receiver, expands lists of the same type, and uses the last valid entry for each resolved label. Contributions, group conditions, and colors read reactive game state. A new selection deselects eligible peers in shared active groups. | [Label validation](../src/label-validation.ts), [copy resolution](../src/expression-copying.ts), [reactivity](../src/reactivity.ts) |
| [Copying](design/behaviors.md#copying) | Literal addresses target instances, saved templates and clipboards. Forward/nested references, receiver scope, compatibility checks, expression failure propagation and cyclic-call rejection are connected to preparation. Batch caches share completed source/scope results. | [expression-copying.ts](../src/expression-copying.ts), preparation |
| [Instance states](design/behaviors.md#instance-states), [reactivity](design/behaviors.md#reactivity) and [counters](design/behaviors.md#counters) | A Solid store per instance exposes applied states. An unfrozen instance has `.unselectable` when it is eligible for clicks and its resolved `selectable` state is false. One shared Solid store holds counter totals. Shared evaluation and freeze controls pause the game during element preparation. Activation settles expressions and DOM effects before enabling and settling freeze evaluation. | [reactivity.ts](../src/reactivity.ts), [wic-state.ts](../src/wic-state.ts), [elements-initialization.ts](../src/elements-initialization.ts) |
| [Clicks](design/behaviors.md#clicks) | Post-default `selectable`/`selected` presence is saved independently of usable expressions. A template's rejected `selectable` still supplies presence. A document listener dispatches to the closest eligible instance, cloner, remover or `wic-reset`. Shared pause and activation procedures disable WIC clicks until evaluation and freeze settle. | [clicks.ts](../src/clicks.ts), [reactivity.ts](../src/reactivity.ts) |
| [Provided elements](design/behaviors.md#provided-elements) | Startup saves debug settings, prepares counter and clipboard configurations, validates provided element settings, and resolves saved references. Cloners prepare new instances and removers clean them up in creation order. Summaries display live HTML copies of selected instances. Reset removes clones and their mirrors, restores instance defaults and rebuilds counter totals. | [cloning.ts](../src/cloning.ts), [summary.ts](../src/summary.ts), [elements-initialization.ts](../src/elements-initialization.ts), [reset.ts](../src/reset.ts) |

### Provided elements and configuration presentation

| Element or configuration | Current behavior |
| --- | --- |
| `wic-debug` | Only the first initial element supplies settings. Trimmed bare/empty, `true`, `t` and `1` enable flags. Only that element remains when retention is active; otherwise all initial debug elements are removed. Enabled retained settings show accepted trimmed text. |
| `wic-clipboard` | Traversal resolves its ID and checks its prefixed configurations as reusable sources. Without retention, its children replace the wrapper once traversal has visited them with the wrapper's scope. Saved definitions remain available through the source registry. |
| `wic-counter` | Requires `expression` and logs an error during capture when it is absent. Saves present `id`, `expression` and `colors`; expression/list attributes are receivers but cannot supply copy targets. Copies and parameters resolve into final text and parsed expression trees. Traversal discards authored contents. The element displays the reactive expression result and applies colors. An invalid or absent expression clears its content. Counter text updates use the shared cleanup for any prepared children added at runtime. |
| `wic-cloner` | Capture resolves the saved template by exact ID and saves effective `mode` and `order`. Initialization validates the `limit` expression, evaluates it once while reactivity is paused, and saves an integer result for live clone-count checks. Missing or rejected limits leave the cloner uncapped. After configuration publication, the document query checks `location` syntax and saves its first match outside mirrored subtrees. Each click retains a connected target or retries the saved selector, and inserts one root instance when placement, template, and limit allow it. |
| `wic-cloner-remover` | Capture validates `order`. After traversal, `for` pairs to a live prepared cloner by its saved ID. A click removes the first or last retained clone in creation order. The remover is locked while unpaired or while the paired cloner has no retained clones. |
| `wic-summary` | Preparation assigns a missing ID and resolves the saved `selector`. Outermost eligible sources receive direct HTML mirrors in document order. The document observer synchronizes source markup and selection visibility, and the clone lifecycle adds or removes sources. |
| `wic-reset` | Preparation captures its ID when supplied. A delegated click invokes `reset()` to restore instance defaults and rebuild counters and DOM effects from saved configurations before clicks resume. Reset uses the same clone cleanup as removers. |
| Attributes on provided elements | With retention enabled, the DOM shows accepted authored settings with permitted substitutions. Rejected settings are removed, and effective defaults stay in saved records. With retention disabled, processing removes configuration attributes before the initial selector queries. |
| Discovered templates | Saved before removal; configuration defaults are syntax-checked before expansion. Retained declarations show reusable accepted text, with inert unexpanded content. Startup passes the debug retention flag to discovery. |
| Instance, counter, and cloner expression/list attributes | Retained HTML shows final accepted text after copy resolution, substitution, parsing and list precedence. Retaining a `limit` also requires an accepted evaluation result. Rejected scalar attributes are removed. Presence-only selectable remains empty when retained. Lists with no surviving entries serialize as empty strings. Without retention, processed configuration attributes are removed. |
| `scope` and ordinary `wic-dynamic` | Removed after processing when retention is false; saved scope identities remain available. Unrelated attributes, IDs and ordinary opt-in attributes remain in the DOM. |

## Actual startup and module connections

The entry is [src/index.ts](../src/index.ts). Vite builds `dist/wic.min.js` as a minified IIFE with Solid bundled, a Chrome 132 target and no public application export. The development exercise page loads the source entry through `/src`.

1. Importing [runtime.ts](../src/runtime.ts) establishes `createReadiness(document, window)` and a shared `Promise<RuntimeContext>`.
2. Native DOMContentLoaded readiness triggers initial debug processing. Runtime applies the saved state-change flag to the diagnostics singleton before exposing the context. Independent window-load readiness remains available in the context.
3. The runtime promise continuation calls `discoverTemplates(document, keepConfigurations)` and then [`initializeWicState(...)`](../src/wic-state.ts). State initialization registers the saved templates as copy sources and creates the shared counter store and expression context.
4. [`initializeElements(document)`](../src/elements-initialization.ts) calls `pauseReactivity()` before traversing the document. After traversal, it initializes instance state stores and resolves copies. The resolver calls `evaluateClonerLimit(...)` as each `limit` expression passes final validation. Initialization publishes the accepted configuration text and registers instance and counter effects under individual Solid roots with reactive evaluation disabled.
5. Initialization resolves saved references, removes rejected reference attributes, applies initial cloner and remover locks, and registers summary matches before clone ownership is saved. It calls `activateReactivity()`, which flushes evaluation, flushes freeze evaluation, and synchronizes mirrors before resuming clicks. Later subtree calls use the same controls, counters and instance records. Existing frozen instances retain their applied frozen values while new instances settle before freeze evaluation is enabled.
6. `index.ts` calls [`initializeClicks(document)`](../src/clicks.ts) to install document click capture once. Activation has enabled WIC clicks after settling; the listener checks that flag before dispatching to an eligible instance, cloner, remover or `wic-reset`. Shared state retains prepared configurations by element, including elements without IDs, and indexes named configurations and saved template copy sources by ID.

[readiness.ts](../src/readiness.ts) recognizes already-started native events through navigation timing; otherwise it waits for trusted events and removes completed listeners. DOM readiness does not wait for window load, and no production consumer currently waits on the separate `loaded` promise.

Reporting modules import the shared object from [diagnostics.ts](../src/diagnostics.ts). It always emits supplied errors and warnings. State-change logging is disabled by default and uses the saved flag after startup. Instance reactivity reports changes to the applied states.

Callers import `allocateId` from [id-allocator.ts](../src/id-allocator.ts). The allocator keeps one module-level counter and uses the element's owner document for live ID lookup. Preparation supplies the saved source registry when allocating IDs for instances and scopes.

## Preparation traversal and available data

[`traverseElements(root, state)`](../src/template-expansion.ts) accepts a document, fragment or element and creates a nesting guard for that traversal. It uses the saved templates, source registry, prepared elements and scope IDs from `WicState`. A traversal-local scope cache interns equivalent contexts. It rebuilds external ancestor context from actual ancestry and saved IDs, and descendants extend linked contexts without copying ancestor arrays at each visit. It returns `wicElementsConfigurations` and `wicElementsWithTargets`, both keyed by element in visitation order. The first map holds one record per newly prepared template instance or recognized provided element. The second indexes the same records for newly prepared cloners, cloner-removers and summaries. [`initializeElements(...)`](../src/elements-initialization.ts) completes those records and returns the same two maps.

| Phase | Work and available data |
| --- | --- |
| Before visits | Discovery has saved authored template IDs, ordinary/accepted defaults, authored selectable presence, reusable configurations, actual declarations and independent content snapshots. Definitions match ASCII-normalized tag names regardless of declaration order. |
| `visit(element, scope)` | Traversal skips native template contents and generated mirror subtrees. Already prepared elements contribute their saved scope IDs and traversal continues with their children. |
| Matched template invocation | The nesting guard counts active invocations across definitions, including replacement-introduced instances, and refuses the 101st before preparation. Completed branches release their allowance; an error unwinds it. |
| `expandInstance(...)` | Applies accepted defaults except `id` only where the instance lacks the attribute, ensures an ID, and resolves placeholders. The instance's captured attributes share inherited definitions through distinct records. Expansion saves presence flags independently of accepted values. |
| Shared scope preparation | A present `scope` ensures an ID and warns on a nonempty ignored value. The element's own attributes use ancestor scopes, excluding itself. |
| Attribute capture | Instances and recognized provided HTML elements process IDs first. Provided elements report missing required attributes during capture. Capture substitutes permitted attributes on provided elements immediately, checks `template` against saved definitions, and checks `mode` and `order` using their authored values. Expression/list values, including `limit`, keep their authored text. Ordinary HTML processes its saved semicolon-separated `wic-dynamic` list only after replacement placed it in its final position. |
| Definition preparation | Traversal registers each named configuration by its resolved ID. [`readConfigurationDefinition(...)`](../src/configuration-reading.ts) extracts definitions from captured values, checks copy addresses, and checks inert clipboard syntax. Inherited definitions already checked during discovery are reused. |
| Scope propagation | The final own ID is saved before descendants visit. A normalized linked scope context supplies children. Processed directives are removed according to retention. Each configuration record stores the enclosing scope used for later copy resolution. |
| Counter contents | Traversal clears each new counter before visiting its children. |
| Clipboard wrapper promotion | When retention is disabled, traversal replaces each clipboard wrapper with its children after visiting those children. The source registry retains named clipboard definitions for copy resolution. |
| Batch resolution and publication | [`initializeElements(...)`](../src/elements-initialization.ts) initializes every new instance state store and collects receivers from `wicElementsConfigurations`. [`createCopyResolutionBatch(...)`](../src/expression-copying.ts) looks up copies across all saved and new sources and validates fully resolved expressions. Its validation callback evaluates `limit` against the shared context and saves the integer and resolved expression on success. `resolveConfigurationCopies(...)` saves the remaining receiver trees and winning list entries, and `publishConfigurations(...)` uses the saved results or reusable clipboard text. The source registry retains configurations with saved IDs. |
| Provided element references and locks | [`resolveProvidedElementsReferences(...)`](../src/elements-initialization.ts) delegates saved `location` and `for` lookups to [cloning.ts](../src/cloning.ts) and summary `selector` lookups to [summary.ts](../src/summary.ts). It also evaluates existing summaries' saved selectors for newly prepared instances. All queries see the document after publication and clipboard promotion. Initialization removes rejected references after the lookups, applies cloner and remover locks, and registers the summary matches. |

Replacement lookup uses direct `replacement[for]` children; the last same-name source wins. Each matching placeholder gets independent source copies. Without a replacement, the placeholder's children are promoted. The pass visits only placeholders captured from cloned template content, skipping those discarded by an earlier replacement; nested instance expansion happens afterward. Saved template content remains unchanged. Discovery never enters native template content or repeats for copied declarations.

### Dynamic substitution surfaces

`extendScope(...)` prepares each prefix by replacing hyphens in the scope ID with underscores and adding an underscore to each end. `substituteScopeValue(...)` uses these prefixes in nearest-first order for the original `@` runs and processes each run once. Missing depth logs an error and uses `__`. An existing empty scope ID is a valid level. A scope's own dynamic ID is resolved against its ancestors before becoming a child prefix.

| Owner | During traversal | During receiver resolution |
| --- | --- | --- |
| Instance | `id` | `selectable`, `lock`, `force-select`, `freeze`, `hide`, `selected`, `exclusive`, `colors` |
| Clipboard | `id` | No local resolution; its four supported prefixed formats bind when copied by a receiver |
| Counter | `id` | `expression`, `colors` |
| Cloner | `id`, `location`, `template` | `limit` |
| Cloner remover | `id`, `for` | None |
| Summary / reset | Summary: `id`, `selector`; reset: `id` | None |
| Ordinary HTML | Existing attributes named by `wic-dynamic`; attribute-node aliases are deduplicated | None |

`wic-debug`, unknown `wic-` elements, and fixed-value settings do not participate in automatic substitution. Shared scope handling still applies to unknown WIC and foreign-namespace elements; ordinary substitution is limited to eligible HTML.

## Records, consumers, and lifetime

| Record | Producer and contents | Consumers and lifetime |
| --- | --- | --- |
| `Readiness` / `RuntimeContext` | Runtime supplies DOM/load promises, document and debug settings. | Startup uses the saved flags for discovery and preparation. The flags belong to the document runtime. |
| `WicState` | Startup initializes one module-level object with saved templates, retention setting, nesting limit, the source registry, scope and element bookkeeping, access to the shared counter store, the exclusive group index, the expression context and click registration/activation flags. `reactivity.ts` lazily adds the shared evaluation and freeze controls as `reactivity`. Its `preparedElements` weak map holds full configuration records and uses an `'other'` marker for visited elements without a configuration record. | Initial document, later subtree calls and reset use the same state and controls. The weak map prevents repeat preparation and lets summaries recognize instances from earlier calls. Reset enumerates saved sources and obtains full instance records through the element index. Preparation tests initialize fresh state after setting up their own documents and templates. |
| `ExclusiveGroupMember` | Reactive setup indexes an instance's deselection operations by each resolved group label. The entry for that label holds the instance's participation reader or `null` for unconditional participation. | Click selection and force-selection look up peers by group label. Disposing an instance removes it from the index. Reset retains the entries for surviving instances. |
| `SavedTemplate` | Discovery saves `id`, actual `element`, accepted/default `attributes`, authored selectable presence, original-context `configurations` and `cloneContent()`. | Expansion, nesting guard and copy registry use the saved definition independently of DOM edits/removal. Content clones are independent. |
| `WicElementConfiguration` and source registry | The base record shared with copy resolution holds the actual element, saved ID, attributes, enclosing scope and copyable/receiver flags. The persistent registry indexes named prepared configurations and saved template copy sources. | New batches can use earlier definitions, including removed templates and clipboards. Remover pairing uses the registry to find live cloners by their saved IDs. Clipboards are the only provided elements that can supply copies. WIC cleanup deletes a saved source if its ID still points at the removed record. |
| `PreparedElementConfiguration` | Traversal creates one discriminated configuration per new instance or recognized provided element. The record carries captured attributes, along with instance metadata or validated settings for provided elements where applicable. After traversal, instances receive their state stores and setters before final expression validation. Initialization adds resolved receiver values, cloner limits, and targets to the same records. Reactive elements receive a disposer and eligible instances receive a selection operation. Disposal clears the instance state, setter and selection operation. | `wicElementsConfigurations` indexes new records for copy resolution and publication. `WicState.preparedElements` retains records from earlier calls for use by element. Reset writes defaults through the retained setter without replacing the store or reactive root. |
| `PreparedInstance` | Expansion saves the template and the `selectablePresent` and `selectedPresent` flags. | The prepared instance configuration carries this metadata. Presence remains fixed even if the authored or inherited value is rejected. |
| `Clone` and `Cloner` | Initialization records the prepared configurations for each clone root before settling reactivity. Cloner records hold roots in creation order and paired removers. | Removal follows clone ownership and current DOM containment. Detached roots stay registered until WIC cleans them up. |
| `WicElementWithTargets` | The cloner, cloner-remover and summary variants carry effective settings. The cloner stores its location target, the remover stores its paired element, and the summary stores its current outermost sources in document order. | `wicElementsWithTargets` indexes those same objects for reference resolution and registration. |
| `HiddenStyles` | WIC state owns a weak map that saves the original inline style and applied display override for each hidden instance or mirror root. | Instance reactivity and summary synchronization share the map. Revealing an element restores its display and releases the saved entry. Mirror copying reads the source's inline style with WIC's override removed. |
| `SummaryState` | WIC state owns the registered summaries, the document observer, pending updates and weak sets of mirror roots and real summaries excluded by cycles. Each summary tracks admitted matches, mounted mirrors, their source inline styles, and ID collisions by source element. | Preparation, delegated clicks and placement use mirror root identity. Synchronization and clone cleanup update the registry. Cycle exclusions last for the WIC lifetime, including across resets. |
| `CapturedAttribute` | Capture saves `kind`, `originalValue` and `resolvedValue`. Expression/list validation adds independent `definition` and `resolved` values, and validation marks rejected provided element settings. | Definitions supply copying. Resolved values and rejection status control publication. Missing attributes have no entries, and empty authored values remain distinguishable in `originalValue`. |
| `ConfigurationDefinition` | Source processing produces expression `parts` plus reusable `text`, or ordered list `items` plus reusable `text`. Each expression holds segments containing strings or literal `CopyReference` records. Local entries retain authored `labelText`, `expressionText` and expression parts. | Template defaults and copy resolution reuse definitions without substituting them or removing items that lose local precedence. A rejected scalar has `definition: null`; presence-only selectable has `parts: null`. |
| `ScopeContext` | Interning extends a shared parent with a normalized prefix and depth. | Equal saved chains share receiver-context keys across sources. Weak element bookkeeping preserves IDs; actual ancestry determines later subtree contexts. |
| Resolution nodes/links | A batch creates reachable source-configuration/scope nodes, copy edges, components and completed results. Fixed addresses link once per reference; parameterized addresses link per used scope. | The batch checks cycles before caching results. Links and results expire with the batch, so later preparation can see newly available sources. |
| `ExpandedExpression` / `ExpandedList` | Resolution shares completed expressions and nested list parts. | Callers use accepted expressions as grouped operands. Parsing flattens temporary text. Materialization caches text for receiver results and chooses winning list labels. Batch records expire when preparation ends. |
| `ResolvedConfiguration` | Materialization returns a scalar with `expressionText` and `expression` or a typed list of winning entries with resolved labels and the same expression fields. | Receiver attributes hold these results on the prepared records shared by the return value, weak element index and, for receivers with saved IDs, source registry. HTML serialization uses the accepted text. Rejected and presence-only scalars have `resolved: null`. Bare groups retain a null condition. |
| `ExtractedConfiguration` | Structural extraction adds expression text or ordered local/copy items to a temporary captured record. | Definition preparation consumes this temporary structure. Final receiver trees are stored on resolved records. |
| Attribute/function definitions | `configuration-data.ts` supplies fixed supported attribute names, formats, dynamic permissions and presence requirements, plus clipboard prefix classification and function arities. | Capture, discovery, syntax checking and counter-label reservations share these tables. Function/provided lookups use null-prototype objects, so Object prototype names are not accidental entries. |
| `ConfigurationDiagnostic` | Detection supplies actual source, attribute name, complete original value, reason, offending part and optional details. | Diagnostics emit supplied context without rereading HTML. Source references survive removal; missing values are `null` and authored emptiness is `""`. |

## Configuration capture

[configuration-capturing.ts](../src/configuration-capturing.ts) exports `captureInstanceConfiguration(...)`, `processProvidedConfiguration(...)` and `processOrdinaryAttributes(...)` for traversal to call directly. Each receives the shared linked `ScopeContext` built during traversal. Dynamic substitution uses `substituteScopeValue(...)` directly. The first two share `captureConfigurationAttribute(...)`, which reads present attribute nodes and saves complete values without later DOM rereads. Capture, receiver extraction and clipboard source checking precede descendant visits, so descendant side effects do not rewrite the parent's saved input. Template default checking happens during discovery.

`processProvidedConfiguration(...)` checks required attributes when it looks up each fixed attribute node. A missing counter `expression`, cloner `template`, or summary `selector` produces a diagnostic with the actual element and `attributeValue: null`. A bare attribute supplies its empty string to validation. Capture dispatches saved cloner and remover settings to the readers in [cloning.ts](../src/cloning.ts) before any document lookup. [wic-elements-with-targets.ts](../src/wic-elements-with-targets.ts) defines `WicElementWithTargets` and supplies its shared helpers for rejecting saved values and querying selectors.

| Element | Supported attributes when present |
| --- | --- |
| Instance | `id`; expressions in `selectable`, `lock`, `force-select`, `freeze`, `hide`; contributions in `selected`; groups in `exclusive`; colors in `colors` |
| Clipboard | `id` and full names beginning `expression-`, `selected-`, `exclusive-`, `colors-` |
| Counter | `id`, `expression`, `colors` |
| Cloner | `id`, `location`, `template`, `mode`, `order` and the `limit` expression |
| Cloner remover | `id`, `for`, `order` |
| Summary / reset | Summary: `id`, `selector`; reset: `id` |

For `selected="@gold += 2"` in scope `blue`, the final saved record can be inspected without reading the live DOM:

```ts
const selected = prepared.wicElementsConfigurations.get(element)?.attributes.get('selected');
// selected.originalValue === '@gold += 2'
// selected.definition.text === '@gold += 2'
// selected.resolvedValue === '_blue_gold += 2'
// selected.resolved.items[0].label === '_blue_gold'
// selected.resolved.items[0].expression.type === 'Literal'
```

These comments illustrate a known contribution record; callers must narrow optional/discriminated fields when using them. Its resolved item retains both the accepted text and the parsed number tree. An inherited record's original value is the accepted template default supplied to the instance; the template's separate record retains the full authored value for source diagnostics.

## Configuration extraction

[configuration-extraction.ts](../src/configuration-extraction.ts) supplies structural extraction to definition preparation. It consumes the saved record's text, trims scalars, splits lists at unquoted semicolons and preserves item order/duplicates. Contributions split at the first unquoted `+=`; groups/colors split at the first unquoted `:`. Bare groups retain a null expression. Whole `copy(...)` calls, including outer parentheses, become standalone-copy items; copies inside local expressions remain in their expression text.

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

Definition preparation in [configuration-reading.ts](../src/configuration-reading.ts) extracts scalars and list items and checks each copy call's literal address. It also checks expression syntax for templates during discovery and inert clipboards during traversal. For this check, it temporarily replaces each `@` outside quoted strings with `_` and passes validated copy calls to the parser as calls. Saved text keeps the authored parameters and calls. Authored receiver expressions reach the strict parser only after their copies and substitutions resolve. A bare, empty or whitespace-only `selectable` supplies presence without a copyable expression.

Both copy forms require two quoted strings giving the literal ID and HTML attribute name. Address strings use JavaScript string escaping. Attribute lookup normalizes ASCII case. Address extraction rejects computed arguments and malformed strings. Strings containing copy-like text remain strings.

[expression-parsing.ts](../src/expression-parsing.ts) exposes `parseConfigurationExpression(...)` for both reusable source checks and final receiver parsing. The strict jsep parser checks the complete expression and every tree branch for supported nodes, operators, functions and arities. Source checks accept the direct two-string copy calls found during extraction. Final receiver parsing rejects any remaining copy call. The logical aliases are normalized in the tree so they short-circuit at evaluation while retained text keeps the designer spelling. The parser rejects extra expressions and missing argument separators, and allows a single trailing comma in a function call. Identifiers use directly written `IdentifierName` characters. JavaScript keywords and `null`/`this` are identifiers, while `true`/`false` remain literals.

[label-validation.ts](../src/label-validation.ts) owns identifier spelling, reserved names and string decoding. Counter labels exclude WIC function names. Unquoted groups accept WIC identifiers, including function names. Quoted groups accept decoded strings including empty names and whitespace. Colors accept their defined quoted and unquoted names and exclude reserved state classes. Receiver resolution validates substituted labels before accepting entries.

For `selected="gold += 2; wood += unknown(1)"` on an instance, extraction preserves both entries. The strict parser accepts gold's number tree and rejects wood's unsupported function. The diagnostic uses the actual source element and its complete original value. The resolved list and retained HTML contain only gold.

## Copy resolution

[expression-copying.ts](../src/expression-copying.ts) builds the resolution graph with `createCopyResolutionBatch(...)` and assembles receiver records with `materializeConfiguration(...)`. Traversal registers configurations with saved IDs and prepares their definitions before initialization builds the graph, so forward references see completed IDs and extracted copy addresses.

1. The resolver discovers only source-configuration/scope combinations reachable from new receivers. A nested copy changes its source while retaining the original receiver context. Fixed references use one batch link; scoped references use one link per context that reaches them. Missing/ineligible targets, missing or rejected definitions, presence-only selectable sources and incompatible formats are diagnosed.
2. Iterative graph walks identify strongly connected components before any results are cached. Every edge participating in a cycle is invalidated, with concrete cycle paths in diagnostics. Independent list entries remain usable, including through callers outside the cycle.
3. Dependencies resolve before their callers. If an expression dependency fails, the caller is rejected before its own parse. Successful copies supply grouped operand text. The resolver substitutes parameters and strictly parses the complete expression once for the source and receiving scope. It reuses a saved tree when the expression contains no copies or masked parameters and binding leaves the text unchanged. List copies preserve entry sequences at their call position.
4. List materialization scans from the end, keeps the first encountered valid value per label and skips previously visited shared lists. This implements last-valid-label precedence without constructing a map for every intermediate list or expanding repeated shared branches exponentially. Relative order between different winning labels is not a behavioral guarantee.

Completed graph results are shared by source configuration and receiving scope, including a diamond's common dependency. Definitions remain independent of receiver failures and precedence; nothing replaces the original source with its local result. Each later call builds fresh link/result caches against the retained registry, so a source unavailable in an earlier batch may satisfy a new receiver. The source registry retains resolved trees and text for receivers with saved IDs. Removing a saved source affects future batches. Existing receivers retain their previously resolved configurations.

## Reactive evaluation and state updates

[expression-evaluation.ts](../src/expression-evaluation.ts) supplies a context that reads counter labels on demand and looks up instance state functions by saved ID. Looking up an instance uses the ordinary saved-ID registry. The subsequent store read is reactive, so a state change can rerun an expression while instance registration alone cannot. Missing targets and runtime evaluation errors are reported with the receiver's saved attribute details.

[reactivity.ts](../src/reactivity.ts) registers one Solid root per instance or counter element. A choice click or a state transition stages selection and contribution writes together. The selection effect tracks the resolved rules and uses one-time reads of the current selection, peer states, and contribution amounts when applying a transition. Each contribution effect updates its amount while the contribution is active. It reads the same lazy memo used for prospective contributions in `selectable` and checks that the amount is still registered before updating it. Hidden state and its DOM effect update independently. The counter store tracks properties by resolved label, including reads of unused labels that currently return zero. Previous amounts are kept by label and instance so an update adds only the difference to the current total through the store's setter draft. Withdrawal subtracts the previous amount. Overflow is logged and the total continues with JavaScript numeric arithmetic. Disposing an element stops its effects and withdraws its contributions.

On a new selection, WIC reads the group conditions and the current selection rules before writing any changes. A click on an instance with groups settles pending writes first, so successive clicks in the same turn see earlier selections. Matching peers participate only when both sides are active in a shared group. WIC collects each eligible peer once, withdraws its contributions and deselects it, then selects the incoming instance and applies its contributions in the same Solid update. Frozen and force-selected peers keep their selections. A group condition can change while an instance stays selected. The next selection transition uses the updated condition.

The same module creates the shared activation signals. `pauseReactivity()` disables WIC clicks, evaluation and freeze and flushes the disabled phase while keeping applied states, contributions and DOM values. `activateReactivity()` enables evaluation and flushes, enables freeze and flushes again, then synchronizes summary mirrors before enabling WIC clicks. Expression and contribution memos track the shared evaluation control so resuming updates every registered element using its current dependencies.

Solid diagnostics identify the shared signals by their getter names. Each memo and effect has a debug name that describes its operation, identifies the receiver by saved ID or tag, and includes the configured label where relevant. WIC supplies names for the instance state and counter stores in Solid's attribution output.

Instance expressions read the applied state store. Freezing holds selection, lock and force-selection, and holds the state classes other than `.frozen` as well as colors. Hidden state and the contributions of a selected frozen instance can still change. Instance visibility uses [hidden.ts](../src/hidden.ts) to set `hidden` and an inline `display: none !important`. Showing the instance removes `hidden` and restores its inline display while preserving edits to other declarations. A counter element reads the shared context and updates its text and colors under its own root.

## Runtime cloning and removal

After `limit` validation, [`evaluateClonerLimit(...)`](../src/cloning.ts) reads the shared expression context without tracking dependencies. Existing instances and counters expose their applied values, and new instances expose their defaults. An invalid evaluation or a result that fails `Number.isInteger()` leaves the resolved attribute discarded. The cloner configuration stores the accepted integer for use by `limitReached(...)` on clicks and lock updates, including after reset.

The delegated click listener checks the composed path for mirror roots before dispatching and calls `handleClonerClick(...)` in [`cloning.ts`](../src/cloning.ts) for an eligible cloner. The handler computes the insertion parent and reference node from the saved settings, checks the in-document clone limit and requires the actual parent to be outside mirrored subtrees. It inserts a fresh instance and calls `initializeElements(...)` on it. Initialization saves the clone's configurations before activating reactivity, so cleanup can find the entire batch if a counter display replaces that subtree during settling.

A remover chooses one retained root in creation order. The click handler pauses WIC before cleanup and resumes after the entire removal. Cleanup follows DOM descendants, the clone's preparation records and clones created by cloners being removed. It clears saved records, disposes the affected Solid roots to withdraw their contributions, detaches the removed subtrees, clears affected summaries and mirrors, and refreshes locks on surviving cloners and removers. Document mutations refresh cloner locks for changes in attachment. Externally detached clones remain registered for WIC cleanup.

## Summary mirrors

[`summary.ts`](../src/summary.ts) tracks admitted matches and reevaluates their order and containment when reconciling the document. For example, a summary that selects a parent choice and its nested choice creates one direct mirror of the parent. Selecting the nested choice can update the copied subtree. The parent source's selection controls the visibility of the whole mirror.

The summary observer receives source DOM mutations and calls the same synchronization function as activation. Synchronization finds dependencies through real summaries inside admitted source subtrees, records every cycle participant by element identity, and renders dependencies before their consumers. [`mirror-copying.ts`](../src/mirror-copying.ts) copies the retained DOM, uses the source's inline style without the hidden display override on the mirror root, and rewrites IDs and internal references in a detached tree. The mount step checks for collisions with live and staged IDs. Visibility-only updates keep the existing mirror root. WIC uses the same [visibility helper](../src/hidden.ts) as instance reactivity to hide the root when the source is deselected and restore its copied display when the source is selected. Replacement roots go after the summary's other children.

## Reset

The document click listener in [clicks.ts](../src/clicks.ts) calls [`reset()`](../src/reset.ts) when the closest eligible target is a prepared `wic-reset`. That element is the only WIC target for the click. The shared click flag also gates reset.

Reset pauses the game, removes all retained clones, sets every stored counter total to zero through the setter draft and clears the stored previous contribution amounts. It enumerates the saved source registry, retrieves each remaining instance's full record from `preparedElements` and writes defaults through its state setter. `createInstanceDefaultState(...)` supplies the same defaults to initial setup and reset, using saved attribute presence for selectable. Activation then rebuilds states, contributions, colors and counter displays from saved expressions before evaluating freeze and enabling clicks. Reset preserves store and DOM identity, saved configurations and the automatic ID sequence.

Clone cleanup removes corresponding mirrors during reset. Activation drains the remaining mirror updates after evaluation and freeze settle, then enables clicks. Cycle exclusions are retained in WIC state.

## Verification map

The following suites locate coverage; their existence alone does not establish a passing run. Commands and browser provisioning are in [test.md](test.md).

| Area | Focused source coverage |
| --- | --- |
| Lifecycle signals | [readiness.test.ts](../tests/readiness.test.ts) checks trusted and already-fired DOM and load events. |
| Debug settings and logging | [debug-settings.test.ts](../tests/debug-settings.test.ts) checks flag interpretation and debug element cleanup. [diagnostics.test.ts](../tests/diagnostics.test.ts) checks diagnostic context and state-change logging. |
| Template discovery and state | [template-discovery.test.ts](../tests/template-discovery.test.ts) checks declaration matching, detached snapshots, and accepted defaults. [wic-state.test.ts](../tests/wic-state.test.ts) checks template source registration, retention, lifetime reset, contribution differences, batched updates, withdrawal and overflow. |
| Expansion and traversal | [template-expansion.test.ts](../tests/template-expansion.test.ts) checks defaults, replacements, saved presence, traversal order, scope propagation, source registration, and refusal before expansion. |
| Nesting and ID allocation | [template-nesting.test.ts](../tests/template-nesting.test.ts) checks the active invocation limit and unwinding. [id-allocator.test.ts](../tests/id-allocator.test.ts) checks authored IDs, generated IDs, and collision avoidance. |
| Scope and attribute capture | [configuration-scopes.test.ts](../tests/configuration-scopes.test.ts) checks scope reuse and parameter substitution. [configuration-capturing.test.ts](../tests/configuration-capturing.test.ts) checks saved values, IDs, required attributes, and passing the scope-substituted template ID to validation. [configuration-data.test.ts](../tests/configuration-data.test.ts) checks clipboard attribute classification. |
| Configuration extraction | [configuration-extraction.test.ts](../tests/configuration-extraction.test.ts) checks source text, list structure, quoted delimiters, empty lists, and malformed item isolation. |
| Label and expression validation | [label-validation.test.ts](../tests/label-validation.test.ts) checks label rules, quoted string decoding, and label diagnostics. [expression-parsing.test.ts](../tests/expression-parsing.test.ts) checks strict expression syntax and returned trees. |
| Expression evaluation | [expression-evaluation.test.ts](../tests/expression-evaluation.test.ts) checks live context reads, branch selection, target ID conversion, rounding, supported result types, and runtime diagnostics. |
| Reusable definitions | [configuration-reading.test.ts](../tests/configuration-reading.test.ts) checks copy addresses, saved expression parts, source checking, preserved item order, and invalid item isolation. |
| Copy resolution and materialization | [expression-copying.test.ts](../tests/expression-copying.test.ts) checks receiver scopes, failed and cyclic calls, precedence, tree reuse, shared dependencies, and serialization. |
| Provided element validation | [cloning.test.ts](../tests/cloning.test.ts) checks saved template IDs, fixed choices, defaults, and rejected limit expressions. [elements-initialization.test.ts](../tests/elements-initialization.test.ts) checks first location matches, remover pairing, eligible summary sources, and removal of rejected attributes after all lookups. |
| Reactivity | [reactivity.test.ts](../tests/reactivity.test.ts) checks forward state reads, two-phase freeze, prospective and live contributions, independent contribution updates, selection and contribution batching, state classes, counter text and colors, click targeting, runtime fallbacks and disposal. Nested click cases check eligibility and the `.unselectable` class for instances with and without `selected` presence. With Bun’s `development` condition, the nested click test also checks that Solid emits no strict-read warnings during selection updates. Mutual exclusion cases cover scoped and copied groups, overlapping groups, both sides' conditions, condition errors, atomic swaps and precedence during force-selection. Shared-control cases check pausing without withdrawing contributions or changing held values, paused clicks, blocked choice and reset clicks during both activation flushes, activation across initialization calls, state-change logging, independent WIC lifetimes and frozen values across subtree initialization. |
| Cloning | [cloning.test.ts](../tests/cloning.test.ts) checks placement, target retry, removal order, nested cleanup, and counter contents through delegated clicks. Limit cases cover state and counter reads in a newly cloned subtree and saved limit reuse after reset. Mutual exclusion cases cover selection across initial and cloned instances, cleanup and recreation after removal and reset. |
| Reset | [reset.test.ts](../tests/reset.test.ts) checks repeated contribution rebuilding, frozen states and colors after later initialization, saved presence and configurations despite DOM edits in both retention modes, zeroing overflowed totals after withdrawal, later batches, automatic ID progression and retained DOM content. |
| Element initialization | [elements-initialization.test.ts](../tests/elements-initialization.test.ts) checks copy-address validation during traversal, final receiver parsing, publication, clipboard cleanup and child scopes, saved sources across calls, and forward and later-batch references. Limit cases cover scoped copies, one evaluation before startup settling, and initial locks. |
| Click dispatch | [clicks.test.ts](../tests/clicks.test.ts) checks one-time click registration, nested reset targeting, locked choice targeting and paused clicks. |

Browser harnesses use Chrome for Testing 132.0.6834.159:

- [check-bundle.cjs](../tests/check-bundle.cjs) checks classic-script startup, bundled dependencies, runtime errors and added public globals.
- [check-runtime.cjs](../tests/check-runtime.cjs) checks native initialization timing, one-time debug/template processing, nested reset clicks, repeated rebuilding from saved configurations, and selection and mutual exclusion after reset through the built bundle.
- [check-preparation.cjs](../tests/check-preparation.cjs) checks expansion, dynamic scopes, configuration presentation and diagnostic source identity in both retention modes. The fixtures for provided elements check scoped limit expressions, forward references, native selector errors, unmatched selectors, clipboard promotion, and lookup timing relative to cloner and remover locks.
- [check-cloning.cjs](../tests/check-cloning.cjs) checks clone creation, removal, placement, the saved limit as counter totals change, and reset through the built bundle.
- [check-summary.cjs](../tests/check-summary.cjs) checks mirror placement, computed instance and mirror visibility with authored display styles, inline style restoration and synchronization, DOM updates, stylesheets, IDs and references, nested summaries and cycles, WIC exclusion, clone updates and reset through the built bundle.
- [check-copies.cjs](../tests/check-copies.cjs) checks copy behavior through the built startup entry, including both document orders, retention/cleanup, template/clipboard sources, list precedence, cycles, ordinary replacement markup and saved-source IDs.
- [check-playground.cjs](../tests/check-playground.cjs) checks Vite resources, styles and source execution.
