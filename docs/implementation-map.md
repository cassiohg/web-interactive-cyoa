# Implementation map

This map describes the code that implements those concepts: its responsibilities, actual execution paths, records,
consumers, and verification coverage.

**This file exists to prevent an agent from reading the whole source code when identifying a missing capability.**
It supplies enough implementation context to compare the [objectives](design/objectives.md) and
[behavior definitions](design/behaviors.md) with the code, then inspect only the relevant source. It records the
current implementation without selecting a next task or prescribing an implementation sequence.

**Snapshot: 2026-11-03.** The runtime foundation and template/dynamic preparation are accepted and connected to
startup. A configuration-capture component and passing tests are present, but that implementation is not yet
accepted and has no production caller. The map distinguishes that working component from accepted capabilities.

## How to use the map

Start with the behavior-coverage table to locate the implementation associated with a design concept. Follow the
execution and data-flow sections to see the actual producers, consumers, and processing boundaries. The traversal
section identifies which information already exists at each step, allowing a reader to recognize work that an
existing operation could perform. Source symbols and test links localize any code reading needed to check details.

For example, to investigate how the current implementation handles a `wic-counter` expression:

1. Find `wic-counter` under [provided elements](#provided-elements-and-configuration-presentation). Its entry
   identifies the implemented substitution and working capture, and states that display content remains unchanged.
2. Follow [actual startup](#actual-startup-and-module-connections) to check which operations production calls.
   Startup calls preparation and discards its result; it does not call the capture component. This distinguishes
   code that runs on a designer's page from code available only to source tests.
3. Read [records and consumers](#records-consumers-and-lifetime) to identify the prepared element collections and
   original-value map. Then check [working capture](#working-configuration-capture-not-yet-accepted) for the saved
   expression strings and their actual consumers. This establishes what data exists and where it goes.
4. If a particular detail needs confirmation, open the linked source symbols and tests for that path, such as
   `index.ts`, `substituteProvidedDynamicAttributes(...)`, or `captureConfiguration(...)`. Inspect the relevant
   producer and caller rather than surveying unrelated modules.

This walkthrough narrows source reading to the operations and records involved in the behavior being examined.
Compare those findings with the relevant design definition to assess implementation coverage.

The map is a maintained source summary. The design definitions govern required behavior, and source governs what
the current implementation actually does. A missing entry or a mismatch calls for a focused inspection of the
relevant modules and callers; it does not establish an implementation fact by itself.

## How to write and maintain this file

**Keep this map up to date after more implementation has been accepted.** An implementation is accepted only
after all three conditions hold:

1. The implementation exists.
2. Its tests have been implemented and are passing.
3. Work has moved into a new missing capability.

Update the map as part of that transition. Approval of a proposal or passing tests while work on the same
capability continues does not satisfy this definition. Until acceptance, describe any present code in a clearly
marked working-implementation entry rather than reporting it as an accepted capability.

Write and maintain the map as follows:

- Organize it around design concepts and actual execution/data flow. Introduce the system and demonstrate its
  operation before describing internal details.
- For each capability, explain its implemented behavior, limits, production connection, responsible module/symbol,
  and relevant tests. A helper, imported dependency, or collected element does not establish complete behavior.
- Describe each important record's producer, fields, actual consumers, ownership, and required lifetime. Distinguish
  saved values from live DOM values and results from intermediate configuration.
- Describe existing traversals and their ordering. Identify the data available at significant points and what the
  operation has already changed. This is what lets a reader assess reuse without studying the whole algorithm.
- Link to focused source and tests. Summarize implementation contracts and important exceptions; keep complete
  behavioral definitions in the design docs and line-by-line mechanics in source comments.
- When code changes, update every affected coverage, flow, ownership, and test entry. Remove obsolete connections
  and record removals. Keep acceptance status and production integration status accurate independently.
- Describe absent capabilities and current boundaries factually. Keep proposed architecture, task priorities,
  implementation sequences, and next-task recommendations in discussions or task plans.
- Record the scope and result of relevant verification without implying that an isolated check verifies an
  unconnected production path. Keep detailed run output and recovery information in the task log.
- Update the snapshot date. Before relying on a possibly stale entry, reconcile the relevant source and working
  changes rather than restarting a complete source-code survey.

## Behavior coverage

“Accepted” below applies to the bounded behavior described in the entry. Some design areas have only supporting
infrastructure; their remaining limits are stated explicitly.

| Design concept | Current implementation and limits | Main source |
| --- | --- | --- |
| [Runtime](design/behaviors.md#runtime) | Accepted build, native readiness, shared services, one-time debug handling, and startup through preparation. No game-state computations run. | [index.ts](../src/index.ts), [runtime.ts](../src/runtime.ts), [vite.config.ts](../vite.config.ts) |
| [Template expansion](design/behaviors.md#template-expansion) | Accepted saved definitions, defaults, replacement/placeholder handling, parent-first nested expansion, and a shared active nesting limit of 100. Explicit subtree preparation reuses the saved definitions. | [template-discovery.ts](../src/template-discovery.ts), [template-expansion.ts](../src/template-expansion.ts), [template-nesting.ts](../src/template-nesting.ts) |
| [Dynamic parameters](design/behaviors.md#dynamic-parameters) | Accepted scoped substitution for supported instance/provided attributes and opted-in ordinary attributes. Saves resolved scope identities and sparse original WIC values; applies directive retention/removal. | [dynamic-parameters.ts](../src/dynamic-parameters.ts), `createPreparation(...)` |
| [Automatic ID](design/behaviors.md#automatic-id) | Accepted shared on-demand allocator. Instance expansion and scope preparation call it. Authored IDs, including empty IDs, are preserved. | [id-allocator.ts](../src/id-allocator.ts) |
| [Errors](design/behaviors.md#errors) | Accepted diagnostic service and its use for reserved template names, nesting-limit failures, nonempty scope settings, and unavailable dynamic scope depth. No expression/runtime-game validation exists. | [diagnostics.ts](../src/diagnostics.ts), discovery/nesting/dynamic helpers |
| [Expressions](design/behaviors.md#expressions) and [rounding](design/behaviors.md#rounding-divisions) | Preparation preserves resolved expression strings. Working capture records some of them with source context. No current WIC parser, whole-tree validator, evaluator, or rounding implementation exists. | Preparation and the unaccepted [capture component](#working-configuration-capture-not-yet-accepted) |
| [Instance lists](design/behaviors.md#list-attributes) | Defaults and dynamic substitution handle complete attribute strings. Working capture classifies contributions, groups, and colors. No item extraction, label validation, precedence resolution, or list-driven effects exist. | `expandInstance(...)`, dynamic helpers, working capture |
| [Instance states](design/behaviors.md#instance-states), [reactivity](design/behaviors.md#reactivity), and [counters](design/behaviors.md#counters) | Saved attribute-presence metadata and a Solid root exist. State signals, counter storage, evaluation, contribution updates, exclusivity, freezing, settling, and corresponding DOM effects are absent. | `InstanceRecord` in [template-expansion.ts](../src/template-expansion.ts); root in `index.ts` |
| [Copying](design/behaviors.md#copying) | Copy text can pass through defaults/substitution/capture. No copy parsing, target registry, lookup, resolution, or copy-cycle handling exists. | No copy implementation |
| [Clicks](design/behaviors.md#clicks) | Accepted post-default `selectable`/`selected` presence capture. There are no choice/control click listeners or state transitions. | `expandInstance(...)` and `InstanceRecord` |
| [Provided elements](design/behaviors.md#provided-elements) | Debug handling is accepted. Other recognized elements are collected and receive supported substitution; behavior varies as detailed below. | Debug module and preparation |

### Provided elements and configuration presentation

| Element or configuration | Current behavior |
| --- | --- |
| `wic-debug` | Only the first initial element supplies saved settings. Values are trimmed; bare/empty, `true`, `t`, and `1` enable a flag. Only that element remains when `keep-configurations` is active; otherwise all initial debug elements are removed. Enabled retained settings show accepted trimmed text. |
| `wic-clipboard` | Preparation collects it and substitutes its ID and supported prefixed values. Working capture saves those attributes. It remains an ordinary DOM wrapper; there is no accepted-configuration storage, copy-target registry, or wrapper promotion. |
| `wic-counter` | Preparation collects it and substitutes ID, `expression`, and `colors`. Working capture saves both fixed configuration attributes, including absence. Its content/classes are unchanged; missing-expression validation is absent. |
| `wic-cloner`, `wic-cloner-remover`, `wic-summary`, `wic-reset` | Collected by preparation. Supported dynamic attributes are substituted. There is no control behavior, cloning/removal ownership, summary mirroring, selector initialization, or baseline/reset implementation. |
| `scope` and ordinary `wic-dynamic` | Removed during preparation when the saved retention flag is false; retained when true. The saved scope identities continue to work after removal. |
| Expression/list attributes | Remain in the DOM after production preparation. There is no configuration-validation cleanup or final accepted-value serialization. Working capture does not modify them. |

## Actual startup and module connections

The production entry is [src/index.ts](../src/index.ts). The build produces a minified classic-script IIFE at
`dist/wic.min.js`, with Solid signals bundled, a Chrome 132 target, and no application export API. The Vite exercise
page loads the source entry through the `/src` alias; build details are in [vite.config.ts](../vite.config.ts).

Startup currently follows these calls:

1. Importing [runtime.ts](../src/runtime.ts) establishes `createReadiness(document, window)` and one shared
   `runtime: Promise<RuntimeContext>`.
2. After native DOMContentLoaded readiness, that promise calls `initializeDebugSettings(document)` and creates
   the shared ID allocator and diagnostics. The returned context also retains independent window-load readiness.
3. `index.ts` awaits the context with `runtime.then(...)` and creates one synchronous Solid `createRoot` inside
   that continuation.
4. Inside the root, startup calls `discoverTemplates(...)`, `createTemplateNestingGuard(...)`, and
   `createPreparation(...)`, passing the shared services and saved retention flag.
5. Startup calls `prepare(context.document)`. It does not retain the returned `PreparationResult` or call another
   configuration-processing operation afterward.

`createReadiness(...)` in [readiness.ts](../src/readiness.ts) uses navigation timing to recognize native events that
have already started. Otherwise it waits for trusted events and removes each listener on completion. DOM readiness
does not wait for window load. No current production consumer waits on the separate `loaded` promise.

The diagnostics service always emits supplied errors/warnings and conditionally emits state-change messages using
the saved setting. Current startup/preparation produces configuration diagnostics but makes no state-change calls.

## Preparation traversal and available data

`createPreparation(...)` in [template-expansion.ts](../src/template-expansion.ts) returns a reusable synchronous
operation accepting `Document | DocumentFragment | Element`. It retains the template lookup and shared services,
a `WeakSet` of prepared elements, and a `WeakMap` of resolved scope IDs. Each call creates a new result containing
only the records reached for the first time during that call.

### Before and during each visit

| Point in the existing algorithm | Work performed and information available |
| --- | --- |
| Before traversal | `discoverTemplates(...)` has saved definition IDs, attribute maps, and unexpanded content. Definitions are matched by ASCII-normalized HTML tag name, independently of declaration order. |
| `visit(element, scopeIds)` | Has the actual element and nearest-first ancestor scope IDs. Native HTML `template` contents are skipped. An already prepared element is not expanded/substituted again, but its children are visited using saved scope identity. |
| A matched instance enters the shared nesting guard | The guard counts active template invocations across all definitions and retains the last permitted active element. It refuses an invocation beyond 100 before preparing it; completed branches release their slots. |
| `expandInstance(...)` finishes | Defaults except the declaration ID have been applied, the shared allocator has ensured an instance ID, and placeholders have been resolved into fresh content. The actual `InstanceRecord` has been created and appended to the result. Its presence flags reflect post-default attributes. |
| `prepareElement(...)` calls `prepareScope(...)` | Knows whether this element establishes a scope, ensures a scope ID exists, and reports an ignored nonempty scope value. The element's own dynamic attributes still resolve against ancestor scopes. |
| Substitution finishes inside `prepareElement(...)` | Has the actual owner, optional instance record, resolved live attributes, and local `originalValues` map when supported WIC values contained `@`. Provided elements have been classified/collected. Ordinary dynamic attributes have been processed through their opt-in list. |
| Before `visitChildren(...)` | WIC originals have been associated with the element in the result. Its final scope ID has been saved. Processed scope/ordinary directives have been retained or removed, and the element is marked prepared. Other WIC configuration is still present. |
| `visitChildren(...)` | Visits the parent's surviving children after expansion/substitution, with the parent's final ID added to the scope stack when applicable. Discarded default branches never enter this traversal. |
| The preparation call returns | Supplies collected instances, provided elements, and sparse originals. Resolved configuration remains in their attributes. The nesting guard has unwound its active state. |

The guard remains active throughout an instance's descendants and restores its count/context in `finally`,
including after an exception. Exceeding the limit does not invalidate a saved template or undo started expansions.
There is no independent template-cycle scan.

### Expansion and substitution details that affect reuse

- `discoverTemplates(...)` in [template-discovery.ts](../src/template-discovery.ts) saves only definitions reached
  by the initial document query. It rejects the reserved `wic-` namespace. Saved attributes/content are independent
  of later edits or removal of the declaration; `cloneContent()` returns a fresh fragment.
- `expandInstance(...)` retains direct named replacement sources before replacing instance content. The last
  same-name source wins. Original placeholders receive independent source copies or promote their own defaults.
  Forwarded placeholders are resolved before nested instances read their surviving replacement sources.
- Instance attribute presence prevents default inheritance even when the authored value is empty. Presence flags
  are saved before later validation or attribute changes; they are not recomputed from the DOM.
- `substituteDynamicValue(...)` in [dynamic-parameters.ts](../src/dynamic-parameters.ts) replaces each original `@`
  run once using ancestor depth, hyphen normalization, and `__`. Missing depth logs actual source context and uses
  `__`; inserted prefixes are not processed again.
- Instance/provided helpers resolve supported IDs first. Original WIC values are stored only when they contain
  dynamic runs. Ordinary opted-in values have immediate diagnostic context but no retained WIC-original map.
- Explicit later subtree calls use saved external-ancestor scope IDs even after directive removal or ID edits.
  They reuse definitions/services and return their new records. Ordinary DOM insertion alone invokes no preparation.

Supported automatic dynamic attributes are defined by the two name collections in `dynamic-parameters.ts`:

| Owner | Automatically substituted attributes |
| --- | --- |
| Instance | `id`, `selected`, `exclusive`, `colors`, `selectable`, `lock`, `force-select`, `freeze`, `hide`. |
| Clipboard | `id` and every present `expression-`, `selected-`, `exclusive-`, or `colors-` attribute. |
| Counter display | `id`, `expression`, `colors`. |
| Cloner | `id`, `location`, `template`. |
| Cloner remover | `id`, `for`. |
| Summary | `id`, `selector`. |
| Reset | `id`. |
| Ordinary HTML | Existing attributes named by its semicolon-separated `wic-dynamic` list; browser-resolved attribute nodes are deduplicated. |

`wic-debug`, unknown `wic-` elements, defined-value-set attributes, and the cloner's limit do not participate in
these automatic substitution helpers.

## Records, consumers, and lifetime

| Value or record | Producer and contents | Current consumers and ownership |
| --- | --- | --- |
| `Readiness` | `createReadiness(...)`: independent `domContentLoaded` and `loaded` promises. | Runtime setup consumes DOM readiness; the context retains both promises. |
| `RuntimeContext` | `runtime`: `document`, `allocateId`, saved `debugSettings`, `diagnostics`, and `readiness`. | `index.ts` supplies services to discovery/preparation. The allocator's numeric sequence and debug flags belong to the document runtime. |
| `SavedTemplate` | `discoverTemplates(...)`: authored `id`, saved attribute map, and `cloneContent()`. | Preparation retains the lookup and passes matched definitions to expansion/guard. Each content clone is independent. |
| `InstanceRecord` | `expandInstance(...)`: actual `element`, saved `template`, `selectablePresent`, and `selectedPresent`. | The current preparation result owns the records; tests inspect them and working capture retains them by reference. Flags survive edits/removal of configuration attributes. |
| `PreparationResult` | A preparation call: `instances`, `providedElements`, and `originalAttributeValues`. | Startup discards it. Component fixtures inspect it; capture tests pass it to the working capture function. It is a per-call result, without a persistent game-state registry. |
| `originalAttributeValues` | Preparation retains each substitution-produced map in a `WeakMap<Element, ReadonlyMap<string, string>>`. | Working capture reads supported attributes from it. Lookup is sparse: no entry for a plain/missing value. Resolved strings are still read from the live element. |
| Prepared-element and scope bookkeeping | Closure-owned `WeakSet<Element>` and `WeakMap<Element, string>` in `createPreparation(...)`. | Repeated calls use them to avoid reprocessing and to recover resolved ancestor scope IDs. These collections do not strongly retain removed elements. |
| `ConfigurationDiagnostic` | Detection sites supply actual `source`, optional `attributeName`/`attributeValue`, reason, offending part, and details. | The diagnostics service emits supplied context without rereading the DOM. Missing attribute values are `null`; authored emptiness remains `""`. Saved strings stay stable while `source` remains the actual element reference. |

The ID allocator is on demand. It preserves existing IDs, including empty ones, checks generated candidates
against the document, and shares one increasing sequence across tag names. Preparation allocates IDs for instances
and scopes; it does not assign IDs to every collected provided element.

## Working configuration capture: not yet accepted

[configuration-capture.ts](../src/configuration-capture.ts) currently exports
`captureConfiguration(prepared: PreparationResult): readonly CapturedConfiguration[]`. This code has passing
source tests, but work has not moved into a new missing capability. It therefore remains unaccepted under this
file's maintenance rule. Its current implementation is described here so a session knows what is present on disk.

Its only callers are [configuration-capture.test.ts](../tests/configuration-capture.test.ts). The function iterates
the result's instance records, then its provided elements. It reads attributes on those actual owners without a
document traversal. Neither startup nor preparation calls it.

| Captured owner | Captured values |
| --- | --- |
| Instance | Five expression attributes: `selectable`, `lock`, `force-select`, `freeze`, `hide`; contributions in `selected`; groups in `exclusive`; colors in `colors`. |
| Clipboard | Present attributes identified by the four supported configuration prefixes. The prefix supplies the kind; the full attribute name remains intact. |
| Counter display | Fixed `expression` and `colors` attributes, including missing values. |

`CapturedConfiguration` retains `kind` (`instance`, `clipboard`, or `counter`), actual `source`, saved resolved
`id` (`string | null`), and `attributes`. An instance owner additionally retains the actual `InstanceRecord`.
Each `CapturedAttribute` retains:

- Actual `source` and `attributeName`.
- `kind`: `expression`, `contributions`, `groups`, or `colors`.
- `originalValue`: preparation's original complete value when present, otherwise the current value.
- `resolvedValue`: the current prepared attribute value.

Fixed-name attributes preserve missing values as `null` and empty values as `""`. Clipboard capture includes only
present supported names. Plain values fall back to current strings because preparation's original map is sparse.
Saved IDs/strings survive later DOM edits and clipboard removal, while source elements and instance records remain
shared references. The returned owner collection is inspected by tests and has no production consumer.

Capture performs no item extraction, expression parsing, validation, target registration, cleanup, or evaluation.
It preserves malformed text and emits no missing-expression diagnostic. It does not mutate attributes or saved
presence metadata. The installed `jse-eval` dependency and declaration-path configuration have no current WIC parser
consumer: `src/expressions.ts` and its old test suite were removed in commit `63949b1`.

## Verification map

The accepted runtime/preparation capabilities have prior source and Chrome 132 verification. The table identifies
the focused suites and browser harnesses for their actual areas; their existence alone is not a new passing run.
No implementation tests or browsers were rerun to author this document. Command and browser-provisioning details
are in [test.md](test.md).

| Area | Focused source coverage |
| --- | --- |
| Readiness and runtime lifetime | [readiness.test.ts](../tests/readiness.test.ts), [runtime.test.ts](../tests/runtime.test.ts), and its isolated runtime fixture. |
| Debug, IDs, diagnostics | [debug-settings.test.ts](../tests/debug-settings.test.ts), [id-allocator.test.ts](../tests/id-allocator.test.ts), [diagnostics.test.ts](../tests/diagnostics.test.ts). |
| Saved template definitions | [template-discovery.test.ts](../tests/template-discovery.test.ts). |
| Expansion, records, nested traversal, and reusable preparation | [template-expansion.test.ts](../tests/template-expansion.test.ts). |
| Active nesting limit and unwinding | [template-nesting.test.ts](../tests/template-nesting.test.ts); combined expansion cases also live in the expansion suite. |
| Scopes, substitution, originals, ordinary opt-in processing | [dynamic-parameters.test.ts](../tests/dynamic-parameters.test.ts), plus preparation integration cases in the expansion suite. |
| Actual entry-point connection | [startup.test.ts](../tests/startup.test.ts) imports `index.ts` through an isolated startup fixture. Its coverage ends at preparation. |
| Working capture | [configuration-capture.test.ts](../tests/configuration-capture.test.ts) runs real discovery/preparation before capture and inspects saved records. |

Browser harnesses use Chrome for Testing 132.0.6834.159:

- [check-bundle.cjs](../tests/check-bundle.cjs): built classic-script loading, bundled dependencies, runtime errors,
  and unwanted globals.
- [check-runtime.cjs](../tests/check-runtime.cjs): native startup timing and one-time debug/template processing.
- [check-preparation.cjs](../tests/check-preparation.cjs): combined expansion, scoped values, directive handling,
  and actual diagnostic sources through the built script.
- [check-playground.cjs](../tests/check-playground.cjs): Vite exercise-page resources and source execution.

The working capture component's observed checks were `bun run typecheck` and
`bun test tests/configuration-capture.test.ts`, both passing. The latter passed 8 tests with 110 assertions,
covering prepared defaults, null/empty values, supported kinds, sparse originals, complete scoped strings,
retention modes, exclusions, malformed raw text, and saved references/strings after DOM changes.
There is no production or browser capture result because the production entry does not call that component.
