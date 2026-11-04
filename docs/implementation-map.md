# Implementation map

This map describes implemented behavior and code structure: responsibilities, actual execution paths, records,
consumers, and verification coverage.

**This file exists to prevent an agent from reading the whole source code when identifying a missing capability.**
It supplies enough implementation context to compare the [objectives](design/objectives.md) and
[behavior definitions](design/behaviors.md) with the code, then inspect only the relevant source. It records the
current implementation without selecting a next task or prescribing an implementation sequence.

**Snapshot: 2026-11-04.** Runtime, template/dynamic preparation, configuration capture and structured extraction
are accepted and connected to startup. Capture stores only present attributes, and instance attributes and expansion
metadata share one `PreparedInstance` value. Working expression parsing now saves whole-tree-validated ASTs beside
the retained source strings and isolates rejected expressions. Local semantic validation, target registration/copy
resolution, evaluation and game-state behavior remain absent. Parsing is not yet accepted under the definition below.

## How to use the map

Start with the behavior-coverage table to locate the implementation associated with a design concept. Follow the
execution and data-flow sections to see the actual producers, consumers, and processing boundaries. The traversal
section identifies which information already exists at each step, allowing a reader to recognize work that an
existing operation could perform. Source symbols and test links localize any code reading needed to check details.

For example, to investigate how the current implementation handles a `wic-counter` expression:

1. Find `wic-counter` under [provided elements](#provided-elements-and-configuration-presentation). Its entry
   identifies the implemented substitution and capture, and states that display content remains unchanged.
2. Follow [actual startup](#actual-startup-and-module-connections) to check which operations production calls.
   Startup calls preparation, which captures each owner's configuration after substitution, extracts structured
   content and parses its expressions. Local semantic validation and evaluation remain absent.
3. Read [records and consumers](#records-consumers-and-lifetime) to identify the element/attribute maps and instance
   metadata. Then check [configuration capture](#configuration-capture) for the saved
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
| [Dynamic parameters](design/behaviors.md#dynamic-parameters) | Accepted scoped substitution and directive retention/removal. Capture consumes each owner's sparse substitution originals immediately into complete attribute records; resolved scope identities remain saved across calls. | [dynamic-parameters.ts](../src/dynamic-parameters.ts), `createPreparation(...)` |
| [Automatic ID](design/behaviors.md#automatic-id) | Accepted shared on-demand allocator. Instance expansion and scope preparation call it. Authored IDs, including empty IDs, are preserved. | [id-allocator.ts](../src/id-allocator.ts) |
| [Errors](design/behaviors.md#errors) | Accepted diagnostic service and its use for preparation/extraction failures. Working parsing adds syntax/whole-tree errors with saved source context. Runtime-game validation is absent. | [diagnostics.ts](../src/diagnostics.ts), preparation/extraction helpers and [parsing](../src/configuration-parsing.ts) |
| [Expressions](design/behaviors.md#expressions) and [rounding](design/behaviors.md#rounding-divisions) | Accepted capture/extraction save original/resolved strings and trimmed expression text. Working parsing saves ASTs, checks the whole tree and call arities, and isolates invalid expressions. Evaluation and rounding argument/value behavior are absent. | [Capture](#configuration-capture), [extraction](#configuration-extraction) and [working parsing](#working-configuration-parsing-not-yet-accepted) |
| [Instance lists](design/behaviors.md#list-attributes) | Accepted defaults/substitution/capture/extraction save complete strings and ordered labels/expression text. Working parsing adds trees and removes items with rejected expressions. Label validation, precedence resolution and list-driven effects are absent. | `expandInstance(...)`, dynamic helpers, capture, extraction and parsing |
| [Instance states](design/behaviors.md#instance-states), [reactivity](design/behaviors.md#reactivity), and [counters](design/behaviors.md#counters) | Saved attribute-presence metadata and a Solid root exist. State signals, counter storage, evaluation, contribution updates, exclusivity, freezing, settling, and corresponding DOM effects are absent. | `PreparedInstance` in [template-expansion.ts](../src/template-expansion.ts); root in `index.ts` |
| [Copying](design/behaviors.md#copying) | Accepted extraction identifies standalone list copies. Working parsing checks call trees and arity, including expression copies. Literal-only standalone arguments, target registry/compatibility/lookup, resolution and copy-cycle handling remain absent. | [Working parsing](#working-configuration-parsing-not-yet-accepted) |
| [Clicks](design/behaviors.md#clicks) | Accepted post-default `selectable`/`selected` presence capture. There are no choice/control click listeners or state transitions. | `expandInstance(...)` and `PreparedInstance` |
| [Provided elements](design/behaviors.md#provided-elements) | Debug handling is accepted. Other recognized elements are collected and receive supported substitution; behavior varies as detailed below. | Debug module and preparation |

### Provided elements and configuration presentation

| Element or configuration | Current behavior |
| --- | --- |
| `wic-debug` | Only the first initial element supplies saved settings. Values are trimmed; bare/empty, `true`, `t`, and `1` enable a flag. Only that element remains when `keep-configurations` is active; otherwise all initial debug elements are removed. Enabled retained settings show accepted trimmed text. |
| `wic-clipboard` | Preparation collects it and substitutes its ID and supported prefixed values. Capture saves those attributes; extraction and working parsing process their contents. It remains an ordinary DOM wrapper; there is no validated-configuration registry, copy-target lookup, or wrapper removal. |
| `wic-counter` | Preparation collects it and substitutes ID, `expression`, and `colors`. Capture saves only those supported attributes that are present. Missing attributes have no entries; authored empty attributes retain empty strings. Working parsing rejects invalid/blank expressions; missing-expression validation is absent. Content/classes are unchanged. |
| `wic-cloner`, `wic-cloner-remover`, `wic-summary`, `wic-reset` | Keyed in the provided-element map. Supported dynamic attributes are substituted; IDs and fixed control settings are captured. Validation remains an empty call. There is no control behavior, cloning/removal ownership, mirroring, selector initialization, or baseline/reset implementation. |
| `scope` and ordinary `wic-dynamic` | Removed during preparation when the saved retention flag is false; retained when true. The saved scope identities continue to work after removal. |
| Expression/list attributes | Remain in the DOM after production preparation. There is no configuration-validation cleanup or final accepted-value serialization. Capture, extraction and parsing do not modify them. |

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
5. Startup calls `prepare(context.document)`. During traversal, preparation captures values directly into each
   owner's map, extracts structured content from its saved strings and parses expressions before descendants. It then
   calls the remaining empty processing operations. After traversal it calls the empty pending-copy and
   pending-presentation operations. Startup does not retain the returned `PreparationResult`.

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

The preparation helpers `prepareInstance(...)`, `prepareProvidedElement(...)` and `processConfiguration(...)`
are defined inside `createPreparation(...)`, outside its returned function, in that order. They share the
operation's saved services and receive the current `PreparationResult` explicitly. Each invocation of the returned
function owns fresh result maps and ancestor scope context; its traversal helpers are grouped in the order
`visit(...)`, `visitUnpreparedElement(...)`, `visitChildren(...)`, followed by batch execution and finalization.

### Before and during each visit

| Point in the existing algorithm | Work performed and information available |
| --- | --- |
| Before traversal | `discoverTemplates(...)` has saved definition IDs, attribute maps, and unexpanded content. Definitions are matched by ASCII-normalized HTML tag name, independently of declaration order. |
| `visit(element, scopeIds)` | Has the actual element and nearest-first ancestor scope IDs. Native HTML `template` contents are skipped. An already prepared element is not expanded/substituted again, but its children are visited using saved scope identity. |
| A matched instance enters the shared nesting guard | The guard counts active template invocations across all definitions and retains the last permitted active element. It refuses an invocation beyond 100 before preparing it; completed branches release their slots. |
| `expandInstance(...)` finishes | Defaults except the declaration ID have been applied, the allocator has ensured an instance ID, and placeholders have been resolved into fresh content. The returned `PreparedInstance` has an empty attribute map, the saved template, and post-default presence flags. That same object is stored directly in `instances` under the element. |
| `visitUnpreparedElement(...)` calls `prepareScope(...)` | Knows whether this element establishes a scope, ensures a scope ID exists, and reports an ignored nonempty scope value. The element's own dynamic attributes still resolve against ancestor scopes. |
| `visitUnpreparedElement(...)` dispatches preparation | Instances use `prepareInstance(...)`; recognized provided elements use `prepareProvidedElement(...)`. Ordinary HTML whose names do not start with `wic-` uses `substituteOrdinaryDynamicAttributes(...)` directly. Shared scope/descendant handling also applies to unknown WIC and foreign-namespace elements without running ordinary substitution on them. |
| Substitution finishes in the selected path | `prepareInstance(...)` reuses the combined record's `attributes` map. `prepareProvidedElement(...)` creates/registers its attribute map in `providedElements` before substitution. Both consume local `originalValues` immediately through `processConfiguration(...)` and return that same attribute map. Ordinary opted-in attributes are processed without entering either configuration map. |
| `processConfiguration(...)` | `captureConfiguration(...)` fills the owner's map with identity and configuration values. `extractConfiguration(...)` adds structured expression/list text to the same attribute objects. `parseConfigurationExpressions(...)` adds validated ASTs, records scalar rejection and compacts out rejected list items. Local semantic/control validation, publication, ready-copy, state-storage and presentation calls remain empty. Provided-element checks remain before publication; instance-state storage remains after available-copy resolution and before presentation. |
| Before `visitChildren(...)` | Original/resolved strings, extracted source text and working parsing results are saved in the attribute entries. The final scope ID has been saved. Processed scope/ordinary directives have been retained or removed, and the element is marked prepared. Other configuration remains present because its cleanup call is empty. |
| `visitChildren(...)` | Visits the parent's surviving children after expansion/substitution, with the parent's final ID added to the scope stack when applicable. Discarded default branches never enter this traversal. |
| After an owner's descendants | A non-retained clipboard reaches `removeClipboardWrapper(...)`, currently empty. Its position is after descendant processing so future promotion cannot skip its children. |
| After traversal, before return | Empty pending-copy and pending-presentation calls receive the complete batch maps. Preparation returns combined instance records and provided-element attribute maps. No copy resolution or accepted-value presentation occurs yet. |

The guard remains active throughout an instance's descendants and restores its count/context in `finally`,
including after an exception. Exceeding the limit does not invalidate a saved template or undo started expansions.
There is no independent template-cycle scan.

`visitUnpreparedElement(...)` owns the shared lifecycle: scope preparation, dispatch, saved scope identity, directive
cleanup, prepared marking, descendant traversal and the post-descendant clipboard-removal call. The type-specific
helpers share configuration processing without duplicating that lifecycle, introducing callbacks or creating
intermediate result objects. Their returned maps are the same maps already associated with their owners.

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
- Instance/provided helpers resolve supported IDs first and return local original strings for dynamic values.
  Capture consumes those immediately and saves other present supported values from the prepared owner. Preparation
  does not retain a separate sparse-original lookup. Ordinary opted-in values have immediate diagnostic context.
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
| `PreparedInstance` | `expandInstance(...)` creates one object with `attributes: CapturedAttributes`, saved `template`, `selectablePresent` and `selectedPresent`. The attribute map starts empty and is populated during that instance's preparation. | Stored directly in `PreparationResult.instances: Map<Element, PreparedInstance>`. The actual element is the key rather than a duplicate field. Local processing uses that same object's attribute map. The empty state-storage call receives the actual element and combined record. Tests inspect record/map/template identity and presence flags. |
| `PreparationResult` | Each call creates `instances: Map<Element, PreparedInstance>` and `providedElements: Map<Element, CapturedAttributes>`. | Direct processing calls share these maps during traversal and at the batch boundary. No companion metadata map exists. Source fixtures inspect the records. Startup discards the result; there is no persistent game-state registry yet. |
| `CapturedAttributes` / `CapturedAttribute` | Types live in [configuration-data.ts](../src/configuration-data.ts). Capture fills `Map<string, CapturedAttribute>` only for present supported attributes. Each record has `kind`, string `originalValue` and string `resolvedValue`; `kind` is undefined for identities/settings. Extraction adds optional `extracted` content; parsing adds AST/rejection results within it. The outer key is the actual source Element; the inner key is its attribute name. | Per-element processing receives that same map and the same attribute objects. A missing key represents an absent attribute; an empty string represents an authored empty value. Recognized owners remain in the outer maps even when their attribute maps are empty. Saved values remain independent of live attributes and removed wrappers. |
| `ExtractedConfiguration` | Extraction adds `{ expressionText }` or `{ items }`. Local entries retain `kind`, `labelText`, `expressionText`; standalone copies retain `kind` and `expressionText`. Working parsing adds `expression`: an AST on success, `null` for a rejected scalar, and no field for an unparsed expression or bare group (whose text is `null`). | The same attribute/content/items survive parsing. The mutable item array is compacted in place to discard rejected list expressions while preserving survivor identity/order/duplicates. Source strings stay saved for the batch's lifetime. Structural diagnostics consume transient whole-item text; parser diagnostics reconstruct items and include expression text/offending AST nodes. There is no evaluator or registry consumer yet. |
| Local substitution originals | Dynamic helpers return a sparse `ReadonlyMap<string, string>` for the current owner. | Capture consumes it immediately after substitution; it is not part of the returned preparation result. |
| Prepared-element and scope bookkeeping | Closure-owned `WeakSet<Element>` and `WeakMap<Element, string>` in `createPreparation(...)`. | Repeated calls use them to avoid reprocessing and to recover resolved ancestor scope IDs. These collections do not strongly retain removed elements. |
| `ConfigurationDiagnostic` | Detection sites supply actual `source`, optional `attributeName`/`attributeValue`, reason, offending part, and details. | The diagnostics service emits supplied context without rereading the DOM. Missing attribute values are `null`; authored emptiness remains `""`. Saved strings stay stable while `source` remains the actual element reference. |

The ID allocator is on demand. It preserves existing IDs, including empty ones, checks generated candidates
against the document, and shares one increasing sequence across tag names. Preparation allocates IDs for instances
and scopes; it does not assign IDs to every collected provided element.

## Configuration capture

[configuration-capture.ts](../src/configuration-capture.ts) exports
`captureConfiguration(source, attributes, originalValues, instance): void`. The shared `processConfiguration(...)`
helper calls it after the owner's type-specific substitution and before visiting descendants. The attribute map is stored under
the actual element through `instances.get(element).attributes` or directly in `providedElements`; capture writes
into it and returns no owner collection.
Capture, sparse attribute storage and the combined instance record are accepted.

| Captured owner | Supported attributes captured when present |
| --- | --- |
| Instance | `id`; expressions in `selectable`, `lock`, `force-select`, `freeze`, `hide`; contributions in `selected`; groups in `exclusive`; colors in `colors`. |
| Clipboard | `id` and present attributes identified by the four supported prefixes. Each full name remains its map key. |
| Counter display | `id`, `expression`, `colors`. |
| Cloner | `id`, `location`, `template`, `limit`, `mode`, `order`. |
| Cloner remover | `id`, `for`, `order`. |
| Summary / reset | Summary: `id`, `selector`. Reset: `id`. |

Each attribute record contains its complete `originalValue` and prepared `resolvedValue`. An original supplied
by substitution takes precedence; otherwise the current value supplies both. Missing attributes have no map
entry; present empty attributes retain `""`. Both saved values have type `string`. Expression/list entries
use `kind` values of `expression`, `contributions`, `groups`, or `colors`; identities/settings retain the same
property with value `undefined`. Source and name come from the containing map keys.
An owner's saved ID is its `id` entry when present, rather than an additional owner field. A recognized provided
element with no supported attributes still has an empty map in `providedElements`. For example:

```ts
const selected = prepared.instances.get(element)?.attributes.get('selected');
// selected.originalValue and selected.resolvedValue contain the complete contribution-list strings.
```

[configuration-processing.ts](../src/configuration-processing.ts) declares documented empty operations at the
following actual call sites. Their names indicate intended work, not implemented behavior:

| Existing call point | Empty operations |
| --- | --- |
| After per-owner capture, extraction and working parsing | `validateLocalConfiguration` and provided-owner `validateControlConfiguration`. |
| After those local calls | `registerParsedConfiguration`, `resolveAvailableListCopies`, instance-only `createAndRegisterInstanceState`, and `finalizeConfigurationAttributes`. |
| After a clipboard's descendants, when retention is inactive | `removeClipboardWrapper`. |
| After traversal | `resolvePendingListCopies`, `finalizePendingConfigurationAttributes`. |

These calls share the owner's actual attribute map, existing services, or the complete batch as appropriate.
Instance-state creation is explicitly separate from evaluation. There is no callback injection. The lower-level
`expandInstance(...)` still applies template defaults/content. `visitUnpreparedElement(...)` owns scope and traversal;
`prepareInstance(...)` and `prepareProvidedElement(...)` own their substitution paths and share the ordered
`processConfiguration(...)` sequence. The ordinary path uses its existing substitution helper directly.

Capture performs no item extraction, expression parsing, validation, target registration, cleanup, or evaluation.
It preserves malformed text and emits no missing-expression diagnostic. It does not mutate attributes or saved
presence metadata. Parsing now consumes the installed `jse-eval` dependency through
[configuration-parsing.ts](../src/configuration-parsing.ts), using the existing declaration-path configuration.

## Configuration extraction

[configuration-extraction.ts](../src/configuration-extraction.ts) exports
`extractConfiguration(element, attributes, diagnostics): void`. Preparation imports it directly and calls it
immediately after capture, before the owner's descendants. It consumes saved `resolvedValue` strings without
rereading the DOM and adds `extracted` to each present expression/list attribute's existing object. Shared types
belong to [configuration-data.ts](../src/configuration-data.ts); the remaining empty operations stay in
[configuration-processing.ts](../src/configuration-processing.ts).

For example, a captured `selected="gold += 2; wood += bonus"` produces:

```ts
{
	items: [
		{ kind: 'entry', labelText: 'gold', expressionText: '2' },
		{ kind: 'entry', labelText: 'wood', expressionText: 'bonus' },
	],
}
```

The complete captured strings remain alongside this result. The owning attribute's `kind` supplies the format;
the extracted container does not repeat it. Item-level `kind` distinguishes local entries from standalone copies.
Extraction implements these bounded behaviors:

- Scalar expressions retain trimmed text. Missing attributes have no extraction result; present empty expressions
  retain `expressionText: ''`, and present empty lists retain an empty item array. Missing attributes have no map
  entries to visit. Identity/settings entries are skipped.
- Lists split at unquoted semicolons, respecting single/double quotes and escaped characters inside strings.
  Empty segments are ignored. Contributions separate at the first unquoted `+=`; groups and colors use the first
  unquoted `:`. A bare group retains a `null` condition rather than an invented expression.
- Local entries retain label source text and expression text without a duplicate whole-item string. Quoted labels
  keep their quotes/escapes; decoding and identifier/class validation are absent. Item order and duplicate labels
  are preserved.
- Structurally standalone `copy(...)` calls, including outer grouping parentheses, retain their full call text as
  `expressionText` on copy entries. Calls inside paired expressions remain part of those expressions. Extraction
  itself does not parse arguments; the following working parser checks syntax/arity. Literal-only standalone
  arguments, target compatibility and target resolution remain unchecked.
- Missing required separators and empty pair components cause item diagnostics and discard only that item.
  An unclosed quoted string discards the current item through the attribute's end, retaining earlier complete items.
  Diagnostics use the actual element, attribute name, saved original attribute value and offending prepared item text.
  Extraction supplies that item text directly while processing it; no `rawValue` field remains on stored list items.

Extraction is accepted: it exists, has passing source coverage, and work has moved into expression parsing.
Its string-based splitting and storage are unchanged. Extraction emits structural errors; parsing then adds its
results. Neither operation removes or rewrites live configuration attributes. Semantic list checks, precedence,
copy expansion, registration, evaluation and configuration presentation remain unimplemented.

## Working configuration parsing: not yet accepted

[configuration-parsing.ts](../src/configuration-parsing.ts) implements
`parseConfigurationExpressions(element, attributes, diagnostics): void`. Preparation imports it directly and calls
it immediately after extraction, before local checks and descendants. The module configures `jse-eval` once for
WIC's operators and disabled syntax. An iterative whole-tree validator visits operands, all conditional branches
and call arguments, enforcing the defined node/function whitelist, operator set and call arities. It does not
evaluate expressions, convert target arguments, look up targets or validate rounding argument values.

For example, after preparing `selected="gold += 2; wood += unknown(1)"`, the list contains only:

```ts
{
	items: [{
		kind: 'entry', labelText: 'gold', expressionText: '2',
		expression: { type: 'Literal', value: 2, raw: '2' },
	}],
}
```

The wood item produces a diagnostic and is discarded. The captured complete original/resolved strings remain.
Parsing preserves the same maps, attribute/content objects, item array and surviving item objects. A rejected
scalar retains its source text with `expression: null`; before parsing the field is absent. Bare exclusive groups
keep `expressionText: null` with no AST. Empty lists are valid; present blank scalars are rejected. Records with
existing results are not parsed again, and repeated preparation visits do not emit duplicate syntax errors.

Diagnostics retain the actual element and complete original attribute value. A local list item's whole text is
reconstructed from its saved label, format separator and expression. Details include the expression text and an
offending AST node when available. No source ranges or extra raw item strings are stored. Removing jsep's null
literal would make it an Identifier, so the validator explicitly rejects that fallback too.

Parsed ASTs stay beside `expressionText` and `labelText` for the caller-retained batch's lifetime, including after
DOM edits/removal. Startup discards the returned batch. No persistent target registry, evaluation or expression-copy
consumer exists. A parsed standalone copy can still have nonliteral arguments: literal-only list-copy rules and
other local semantic validation remain empty. Saved attribute-presence flags and live configuration attributes
are unchanged by rejection. This parser remains working implementation until work moves to another capability.

## Verification map

The accepted runtime/preparation capabilities have prior source and Chrome 132 verification. The table identifies
the focused suites and browser harnesses for their actual areas; their existence alone is not a new passing run.
Current verification is described below. Command and browser-provisioning details are in [test.md](test.md).

| Area | Focused source coverage |
| --- | --- |
| Readiness and runtime lifetime | [readiness.test.ts](../tests/readiness.test.ts), [runtime.test.ts](../tests/runtime.test.ts), and its isolated runtime fixture. |
| Debug, IDs, diagnostics | [debug-settings.test.ts](../tests/debug-settings.test.ts), [id-allocator.test.ts](../tests/id-allocator.test.ts), [diagnostics.test.ts](../tests/diagnostics.test.ts). |
| Saved template definitions | [template-discovery.test.ts](../tests/template-discovery.test.ts). |
| Expansion, records, nested traversal, and reusable preparation | [template-expansion.test.ts](../tests/template-expansion.test.ts). |
| Active nesting limit and unwinding | [template-nesting.test.ts](../tests/template-nesting.test.ts); combined expansion cases also live in the expansion suite. |
| Scopes, substitution, originals, ordinary opt-in processing | [dynamic-parameters.test.ts](../tests/dynamic-parameters.test.ts), plus preparation integration cases in the expansion suite. |
| Actual entry-point connection | [startup.test.ts](../tests/startup.test.ts) imports `index.ts` through an isolated startup fixture. Its coverage ends at preparation. |
| Accepted capture/maps | [configuration-capture.test.ts](../tests/configuration-capture.test.ts) runs actual preparation with integrated capture and inspects nested maps, metadata, parent/descendant timing, and retained values. |
| Accepted extraction | [configuration-extraction.test.ts](../tests/configuration-extraction.test.ts) covers scalar/list structure, quoted delimiters and escapes, standalone copy boundaries, malformed-item/tail isolation, ordered duplicates, missing/empty values, saved-data independence and substitution/extraction before descendant processing. |
| Working expression parsing | [configuration-parsing.test.ts](../tests/configuration-parsing.test.ts) covers dialect/precedence, calls/arities, nested tree rejection, scalar/list isolation, retained text/identities, diagnostics, parent-first preparation and later subtrees. Capture/extraction suites cover the connected parser results. |

Browser harnesses use Chrome for Testing 132.0.6834.159:

- [check-bundle.cjs](../tests/check-bundle.cjs): built classic-script loading, bundled dependencies, runtime errors,
  and unwanted globals.
- [check-runtime.cjs](../tests/check-runtime.cjs): native startup timing and one-time debug/template processing.
- [check-preparation.cjs](../tests/check-preparation.cjs): combined expansion, scoped values, directive handling,
  extraction/parsing failures, and actual diagnostic sources through the built script under both retention settings.
- [check-playground.cjs](../tests/check-playground.cjs): Vite exercise-page resources and source execution.

Earlier capture/extraction/record revisions passed typechecking and 154 source cases before transition into parsing.
The working parser passed typechecking and all 299 root source cases, including 74 focused parser cases.
The production build passed, and the rebuilt bundle and all 12 preparation browser fixtures passed on Chrome
132.0.6834.159. The two parser fixtures check exact diagnostics and retained actual sources under both debug
retention settings, including after source edits/removal. Source tests inspect ASTs and saved text; browser tests
establish the built startup connection through diagnostics and continued preparation. Isolated child processes
and browser servers required execution outside the sandbox after EPERM setup failures. Empty local/game-state
operations remain empty. Detailed final logs and report paths are in the task recovery record.
