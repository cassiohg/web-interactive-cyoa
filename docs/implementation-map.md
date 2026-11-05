# Implementation map

This map describes implemented behavior and code structure: responsibilities, actual execution paths, records,
consumers, and verification coverage.

**This file exists to prevent an agent from reading the whole source code when identifying a missing capability.**
It supplies enough implementation context to compare the [objectives](design/objectives.md) and
[behavior definitions](design/behaviors.md) with the code, then inspect only the relevant source. It records the
current implementation without selecting a next task or prescribing an implementation sequence.

**Snapshot: 2026-11-05.** Runtime, template/dynamic preparation, configuration capture, extraction and parsing are connected to startup. Three attribute-processing paths handle instances, provided elements and ordinary HTML within one parent-first traversal. Each supported instance/provided attribute completes substitution, capture, extraction and parsing before the next attribute. Original/resolved strings go directly into permanent attribute records; instance attributes and expansion metadata share one `PreparedInstance` value. Parsing validates local labels before their expressions, saves accepted labels and whole-tree-validated ASTs, requires string-literal arguments on standalone list copies and isolates rejected items. WIC identifiers use directly written IdentifierName characters without JavaScript keyword restrictions or Unicode escapes; `true`/`false` are literals and `null`/`this` are counter identifiers. Quoted group and color labels use JavaScript string-escape decoding; unquoted group labels remain WIC identifiers. Extraction reports empty-list errors; bare/empty selectable uses its saved-presence default silently. Control/required-value validation, target registration/copy resolution, evaluation and game-state behavior remain absent.

## How to use the map

Start with the behavior-coverage table to locate the implementation associated with a design concept. Follow the
execution and data-flow sections to see the actual producers, consumers, and processing boundaries. The traversal
section identifies which information already exists at each step, allowing a reader to recognize work that an
existing operation could perform. Source symbols and test links localize any code reading needed to check details.

For example, to investigate how the current implementation handles a `wic-counter` expression:

1. Find `wic-counter` under [provided elements](#provided-elements-and-configuration-presentation). Its entry
   identifies the implemented substitution and capture, and states that display content remains unchanged.
2. Follow [actual startup](#actual-startup-and-module-connections) to check which operations production calls. Startup calls preparation, which captures each owner's configuration after substitution, extracts structured content and parses local labels and expressions, including the string-literal argument check on standalone list copies. Control/required-value validation and evaluation remain absent.
3. Read [records and consumers](#records-consumers-and-lifetime) to identify the element/attribute maps and instance
   metadata. Then check [configuration capture](#configuration-capture) for the saved
   expression strings and their actual consumers. This establishes what data exists and where it goes.
4. If a particular detail needs confirmation, open the linked source symbols and tests for that path, such as
   `index.ts`, `createConfigurationProcessor(...)`, or `processConfigurationAttribute(...)`. Inspect the relevant
   producer and caller rather than surveying unrelated modules.

This walkthrough narrows source reading to the operations and records involved in the behavior being examined.
Compare those findings with the relevant design definition to assess implementation coverage.

The map is a maintained source summary. The design definitions govern required behavior, and source governs what
the current implementation actually does. A missing entry or a mismatch calls for a focused inspection of the
relevant modules and callers; it does not establish an implementation fact by itself.

## How to write and maintain this file

**Record only the current state of the code.** Describe existing behavior, execution/data flow, records, current
limits and verification coverage. Keep revision history, previous implementations, task progress, superseded test
runs and reasons for past changes in Git history or task records, outside this map.

Update the map whenever the code or its verification coverage changes. Describe implementation, production
integration and verification separately: code can exist without being connected or tested, and a passing helper
test does not establish a complete capability. Describe incomplete implementations through their actual behavior
and limits rather than task-dependent acceptance labels.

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
  and entries for code that no longer exists. Keep implementation, production integration and verification
  status accurate independently.
- Describe absent capabilities and current boundaries factually. Keep proposed architecture, task priorities,
  implementation sequences, and next-task recommendations in discussions or task plans.
- Record the scope and result of relevant verification without implying that an isolated check verifies an
  unconnected production path. Keep detailed run output and recovery information in the task log.
- Update the snapshot date. Before relying on a possibly stale entry, reconcile the relevant source and working
  changes rather than restarting a complete source-code survey.

## Behavior coverage

Each entry describes the implemented portion of a design concept. Some areas have only supporting infrastructure;
their missing behavior and current limits are stated explicitly.

| Design concept | Current implementation and limits | Main source |
| --- | --- | --- |
| [Runtime](design/behaviors.md#runtime) | Build, native readiness, shared services, one-time debug handling, and startup through preparation. No game-state computations run. | [index.ts](../src/index.ts), [runtime.ts](../src/runtime.ts), [vite.config.ts](../vite.config.ts) |
| [Template expansion](design/behaviors.md#template-expansion) | Saved definitions, defaults, replacement/placeholder handling, parent-first nested expansion, and a shared active nesting limit of 100. Explicit subtree preparation reuses the saved definitions. | [template-discovery.ts](../src/template-discovery.ts), [template-expansion.ts](../src/template-expansion.ts), [template-nesting.ts](../src/template-nesting.ts) |
| [Dynamic parameters](design/behaviors.md#dynamic-parameters) | Scoped substitution and directive retention/removal. Processing saves each attribute's original and resolved strings directly in its permanent record; resolved scope identities remain saved across calls. | [configuration-processing.ts](../src/configuration-processing.ts), `createPreparation(...)` |
| [Automatic ID](design/behaviors.md#automatic-id) | Shared on-demand allocator. Instance expansion and scope preparation call it. Authored IDs, including empty IDs, are preserved. | [id-allocator.ts](../src/id-allocator.ts) |
| [Errors](design/behaviors.md#errors) | Diagnostic service and its use for preparation/extraction failures. The empty-list check and parsing add format/label/syntax/whole-tree and standalone-copy argument errors with saved source context. An invalid local label removes its item before its expression is parsed. Runtime-game validation is absent. | [diagnostics.ts](../src/diagnostics.ts), preparation/extraction helpers and [parsing](../src/configuration-parsing.ts) |
| [Expressions](design/behaviors.md#expressions) and [rounding](design/behaviors.md#rounding-divisions) | Capture/extraction save original/resolved strings and trimmed expression text. Parsing handles directly written Unicode identifier characters, JavaScript keywords and `null`/`this` as identifiers, while preserving `true`/`false` as literals. Identifier escape spellings are unsupported. It saves ASTs, checks the whole tree and call arities, and isolates invalid expressions. Evaluation and rounding argument/value behavior are absent. | [Capture](#configuration-capture), [extraction](#configuration-extraction) and [parsing](#configuration-parsing) |
| [Instance lists](design/behaviors.md#list-attributes) | Defaults/substitution/capture/extraction save complete strings and ordered labels/expression text. Extraction reports empty-list errors when present values contain only whitespace or semicolons. Parsing delegates label decoding, identifier spelling and reserved-name checks to the label-validation module, adds trees and removes items with rejected labels/expressions or non-string-literal standalone-copy arguments. Counter labels exclude WIC function names; group labels accept unquoted WIC identifiers or quoted strings, including empty strings and whitespace. Color names use their own quoting and reserved-state-class rules. Precedence resolution and list-driven effects are absent. | `expandInstance(...)`, dynamic helpers, capture, extraction, parsing and [label-validation.ts](../src/label-validation.ts) |
| [Instance states](design/behaviors.md#instance-states), [reactivity](design/behaviors.md#reactivity), and [counters](design/behaviors.md#counters) | Saved attribute-presence metadata and a Solid root exist. State signals, counter storage, evaluation, contribution updates, exclusivity, freezing, settling, and corresponding DOM effects are absent. | `PreparedInstance` in [template-expansion.ts](../src/template-expansion.ts); root in `index.ts` |
| [Copying](design/behaviors.md#copying) | Extraction identifies standalone list copies. Parsing checks call trees and arity, then requires both standalone-copy arguments to be string literals. Copies inside scalar and paired-list expressions keep arbitrary supported expression arguments. Target registry/compatibility/lookup, resolution and copy-cycle handling remain absent. | [Parsing](#configuration-parsing) |
| [Clicks](design/behaviors.md#clicks) | Post-default `selectable`/`selected` presence capture. There are no choice/control click listeners or state transitions. | `expandInstance(...)` and `PreparedInstance` |
| [Provided elements](design/behaviors.md#provided-elements) | Debug handling is implemented. Other recognized elements are collected and receive supported substitution; behavior varies as detailed below. | Debug module and preparation |

### Provided elements and configuration presentation

| Element or configuration | Current behavior |
| --- | --- |
| `wic-debug` | Only the first initial element supplies saved settings. Values are trimmed; bare/empty, `true`, `t`, and `1` enable a flag. Only that element remains when `keep-configurations` is active; otherwise all initial debug elements are removed. Enabled retained settings show accepted trimmed text. |
| `wic-clipboard` | Preparation collects it and substitutes its ID and supported prefixed values. Capture saves those attributes; extraction and parsing process their contents. It remains an ordinary DOM wrapper; there is no validated-configuration registry, copy-target lookup, or wrapper removal. |
| `wic-counter` | Preparation collects it and substitutes ID, `expression`, and `colors`. Capture saves only those supported attributes that are present. Missing attributes have no entries; authored empty attributes retain empty strings. Parsing rejects invalid/blank expressions; missing-expression validation is absent. Content/classes are unchanged. |
| `wic-cloner`, `wic-cloner-remover`, `wic-summary`, `wic-reset` | Keyed in the provided-element map. Supported dynamic attributes are substituted; IDs and fixed control settings are captured. Control validation is unimplemented. There is no control behavior, cloning/removal ownership, mirroring, selector initialization, or baseline/reset implementation. |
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
5. Startup calls `prepare(context.document)`. During traversal, the configuration processor selects an instance, provided-element or ordinary-element attribute path. Each supported instance/provided attribute completes substitution, capture, extraction and parsing before the next attribute, and before descendants. The processor performs no later owner-level or batch-level operations; preparation returns its records after traversal. Startup does not retain the returned `PreparationResult`.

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

`createPreparation(...)` constructs one `createConfigurationProcessor(...)` from [configuration-processing.ts](../src/configuration-processing.ts), retaining the shared diagnostics service. Traversal delegates attribute processing to this module and selects provided elements by checking the HTML namespace and membership in `PROVIDED_ATTRIBUTES` from `configuration-data.ts`. Its three paths are `processInstanceConfiguration(...)`, `processProvidedConfiguration(...)` and `processOrdinaryAttributes(...)`; the first two share the single-attribute pipeline. Traversal owns scope preparation, saving and propagating resolved scope identities, directive cleanup and the post-descendant clipboard-removal helper in `template-expansion.ts`. The allocator stays with expansion and traversal; attribute processing receives already-resolved ancestor scope IDs. Each preparation call owns fresh result maps and ancestor scope context. Traversal retains the prepared-element and scope bookkeeping and calls the processor at the corresponding lifecycle boundaries.

### Before and during each visit

| Point in the existing algorithm | Work performed and information available |
| --- | --- |
| Before traversal | `discoverTemplates(...)` has saved definition IDs, attribute maps, and unexpanded content. Definitions are matched by ASCII-normalized HTML tag name, independently of declaration order. |
| `visit(element, scopeIds)` | Has the actual element and nearest-first ancestor scope IDs. Native HTML `template` contents are skipped. An already prepared element is not expanded/substituted again, but its children are visited using saved scope identity. |
| A matched instance enters the shared nesting guard | The guard counts active template invocations across all definitions and retains the last permitted active element. It refuses an invocation beyond 100 before preparing it; completed branches release their slots. |
| `expandInstance(...)` finishes | Defaults except the declaration ID have been applied, the allocator has ensured an instance ID, and placeholders have been resolved into fresh content. The returned `PreparedInstance` has an empty attribute map, the saved template, and post-default presence flags. That same object is stored directly in `instances` under the element. |
| `visitUnpreparedElement(...)` calls `prepareScope(...)` | Its private helper reports scope presence, ensures an ID exists, and reports an ignored nonempty scope value. The element's own dynamic attributes still resolve against ancestor scopes. |
| `visitUnpreparedElement(...)` dispatches preparation | Instances use `processInstanceConfiguration(...)`; recognized provided elements use `processProvidedConfiguration(...)`. Ordinary HTML whose names do not start with `wic-` uses `processOrdinaryAttributes(...)`. Shared scope/descendant handling also applies to unknown WIC and foreign-namespace elements without running ordinary substitution on them. |
| The selected attribute loop runs | The instance path reuses its combined record's `attributes` map. The provided path creates/registers its map in `providedElements` before processing. Both use shared definitions from `configuration-data.ts`, starting with the ID. Clipboards then classify their present authored prefixes. Ordinary attributes follow a saved `wic-dynamic` list and never enter configuration storage. |
| `processConfigurationAttribute(...)` | Reads one present attribute node's value once, substitutes when allowed, and constructs its saved record directly from the kind and original/resolved strings. It stores that record in the owner's map, calls `extractConfigurationAttribute(...)`, then `parseConfigurationAttributeExpressions(...)`. The parser's existing list loop validates each local label before its expression, including bare groups. Each attribute finishes before the next is selected; processing stops after extraction, label parsing/validation, expression parsing/tree validation and standalone-copy string-literal argument validation. |
| Before `visitChildren(...)` | Original/resolved strings, extracted source text and parsing results are saved in the attribute entries. The final scope ID has been saved. Processed scope/ordinary directives have been retained or removed, and the element is marked prepared. Other configuration remains present because its cleanup is unimplemented. |
| `visitChildren(...)` | Visits the parent's surviving children after expansion/substitution, with the parent's final ID added to the scope stack when applicable. Discarded default branches never enter this traversal. |
| After an owner's descendants | Traversal directly calls its own `removeClipboardWrapper(...)` placeholder for an HTML clipboard when retention is inactive. Its position is after descendant processing so future promotion cannot skip its children. Saved configuration remains in the provided-element map without being passed to the helper. |
| After traversal, before return | Preparation returns combined instance records and provided-element attribute maps directly after traversal. No copy resolution or accepted-value presentation occurs yet. |

The guard remains active throughout an instance's descendants and restores its count/context in `finally`,
including after an exception. Exceeding the limit does not invalidate a saved template or undo started expansions.
There is no independent template-cycle scan.

`visitUnpreparedElement(...)` controls the shared lifecycle: scope preparation, dispatch, saving the resolved scope identity, directive cleanup, prepared marking, descendant traversal and post-descendant clipboard handling. The processor implements attribute processing; traversal prepares scopes, saves their resolved identities, removes processed directives and owns clipboard-wrapper cleanup after descendants. Instance/provided paths populate the maps already associated with their owners and return no value. No substitution-originals lookup or intermediate result object is retained.

### Expansion and substitution details that affect reuse

- `discoverTemplates(...)` in [template-discovery.ts](../src/template-discovery.ts) saves only definitions reached
  by the initial document query. It rejects the reserved `wic-` namespace. Saved attributes/content are independent
  of later edits or removal of the declaration; `cloneContent()` returns a fresh fragment.
- `expandInstance(...)` retains direct named replacement sources before replacing instance content. The last
  same-name source wins. Original placeholders receive independent source copies or promote their own defaults.
  Forwarded placeholders are resolved before nested instances read their surviving replacement sources.
- Instance attribute presence prevents default inheritance even when the authored value is empty. Presence flags
  are saved before later validation or attribute changes; they are not recomputed from the DOM.
- `substituteDynamicValue(...)` in [configuration-processing.ts](../src/configuration-processing.ts) replaces each original `@`
  run once using ancestor depth, hyphen normalization, and `__`. Missing depth logs actual source context and uses
  `__`; inserted prefixes are not processed again.
- Instance/provided paths resolve and capture supported IDs first. Each later attribute's original value is read once and retained directly beside its resolved value, extracted content and parsing result. Ordinary opted-in values have immediate diagnostic context without saved configuration records.
- Explicit later subtree calls use saved external-ancestor scope IDs even after directive removal or ID edits.
  They reuse definitions/services and return their new records. Ordinary DOM insertion alone invokes no preparation.

Shared record types, supported attributes, formats and substitution permissions are defined together in [configuration-data.ts](../src/configuration-data.ts). Its `INSTANCE_ATTRIBUTES` list and the per-element lists in `PROVIDED_ATTRIBUTES` put IDs first; `clipboardConfigurationKind(...)` classifies the four authored prefix forms. The processor uses these definitions for both substitution and capture:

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
| `PreparedInstance` | `expandInstance(...)` creates one object with `attributes: CapturedAttributes`, saved `template`, `selectablePresent` and `selectedPresent`. The attribute map starts empty and is populated during that instance's preparation. | Stored directly in `PreparationResult.instances: Map<Element, PreparedInstance>`. The actual element is the key rather than a duplicate field. Local processing uses that same object's attribute map. Tests inspect record/map/template identity and presence flags. |
| `PreparationResult` | Each call creates `instances: Map<Element, PreparedInstance>` and `providedElements: Map<Element, CapturedAttributes>`. | Traversal passes each instance's existing attribute map or the provided-element collection directly to the corresponding processing path. No companion metadata map exists. Source fixtures inspect the records. Startup discards the result; there is no persistent game-state registry yet. |
| `CapturedAttributes` / `CapturedAttribute` | Types live in [configuration-data.ts](../src/configuration-data.ts). `processConfigurationAttribute(...)` constructs and stores one record directly from its kind and original/resolved strings, only for a present supported attribute. Each record has `kind`, string `originalValue` and string `resolvedValue`; `kind` is undefined for identities/settings. Extraction adds optional `extracted` content; parsing adds accepted labels and AST/rejection results within it. The outer key is the actual source Element; the inner key is its attribute name. | Per-element processing uses that same map and attribute objects. Missing keys represent absent attributes; empty strings represent authored empty values. Recognized owners remain in the outer maps even when their attribute maps are empty. Saved values remain independent of live attributes and removed wrappers. |
| `ExtractedConfiguration` | Extraction adds `{ expressionText }` or `{ items }`. Local entries retain `kind`, `labelText`, `expressionText`; standalone copies retain `kind` and `expressionText`. Parsing adds a validated `label` string to local entries, decoding quoted groups/colors and retaining the original `labelText`. It adds `expression`: an AST on success, `null` for a rejected scalar or empty selectable, and no field before parsing or for a bare group (whose text is `null`). Saved standalone-copy trees have two string-literal arguments. | The same attribute/content/items survive parsing. The existing mutable item array is compacted in place to discard rejected labels, list expressions and standalone copies with non-string-literal arguments while preserving survivor identity/order/duplicates. Accepted labels and ASTs remain on the caller-retained batch independently of DOM edits/removal. Structural diagnostics consume transient whole-item text; parser diagnostics reconstruct items from saved spelling. Expression errors also include expression text/offending AST nodes. There is no evaluator or registry consumer yet. |
| Attribute definitions | Module-level lists and clipboard-prefix classification in `configuration-data.ts` supply names, configuration kinds and dynamic-substitution permissions. | The processor uses them to select instance/provided attributes and exclude fixed-value settings from substitution. Traversal uses the provided-attribute table to recognize supported HTML elements. |
| Expression function definitions | Module-level `FUNCTION_ARITIES` in `configuration-data.ts` supplies WIC function names and accepted argument counts. It and `PROVIDED_ATTRIBUTES` are fixed null-prototype objects read by string key; unknown keys, including Object prototype names, return `undefined`. | Expression-tree validation uses the arities; `label-validation.ts` uses the same names to reject reserved counter labels. |
| Prepared-element and scope bookkeeping | Closure-owned `WeakSet<Element>` and `WeakMap<Element, string>` in `createPreparation(...)`. | Repeated calls use them to avoid reprocessing and to recover resolved ancestor scope IDs. These collections do not strongly retain removed elements. |
| `ConfigurationDiagnostic` | Detection sites supply actual `source`, optional `attributeName`/`attributeValue`, reason, offending part, and details. | The diagnostics service emits supplied context without rereading the DOM. Missing attribute values are `null`; authored emptiness remains `""`. Saved strings stay stable while `source` remains the actual element reference. |

The ID allocator is on demand. It preserves existing IDs, including empty ones, checks generated candidates
against the document, and shares one increasing sequence across tag names. Preparation allocates IDs for instances
and scopes; it does not assign IDs to every collected provided element.

## Configuration capture

`processConfigurationAttribute(...)` in [configuration-processing.ts](../src/configuration-processing.ts) reads each present supported attribute once, resolves permitted dynamic parameters and constructs a `CapturedAttribute` directly from its kind and complete original/resolved strings. It stores that record under the actual element through `instances.get(element).attributes` or directly in `providedElements`, without rereading the DOM or consuming a temporary originals map. Extraction and parsing immediately use that same record before processing selects another attribute.

| Captured owner | Supported attributes captured when present |
| --- | --- |
| Instance | `id`; expressions in `selectable`, `lock`, `force-select`, `freeze`, `hide`; contributions in `selected`; groups in `exclusive`; colors in `colors`. |
| Clipboard | `id` and present attributes identified by the four supported prefixes. Each full name remains its map key. |
| Counter display | `id`, `expression`, `colors`. |
| Cloner | `id`, `location`, `template`, `limit`, `mode`, `order`. |
| Cloner remover | `id`, `for`, `order`. |
| Summary / reset | Summary: `id`, `selector`. Reset: `id`. |

Each record retains complete string `originalValue` and `resolvedValue` fields; they are equal when no substitution changes the value. Missing attributes have no map entry; authored empty values retain `""`. Expression/list entries use `kind` values of `expression`, `contributions`, `groups`, or `colors`; identities/settings use `undefined`. Source and name come from the containing map keys. An owner's saved ID is its `id` entry when present. A recognized provided element with no supported attributes still has an empty map. Instance presence flags remain saved in the combined expansion record.

```ts
const selected = prepared.instances.get(element)?.attributes.get('selected');
// selected.originalValue and selected.resolvedValue contain the complete contribution-list strings.
```

Processing ends after local label parsing/validation, expression syntax, whole-tree and standalone-copy string-literal argument validation. Control/required-value validation, parsed-target registration, list-copy resolution, instance-state creation, evaluation and accepted-value presentation are unimplemented. The processor has no post-owner or post-traversal processing operations.

For example, `selected="@gold += 2"` is read once. Processing resolves its prefix using ancestor scopes, stores original/resolved strings, extracts the contribution item and saves the parsed number tree before moving to the next attribute. No expression is evaluated. Cross-attribute diagnostics follow the processor's attribute sequence rather than separate substitution/extraction/parsing passes; every diagnostic still retains its original source context.

## Configuration extraction

[configuration-extraction.ts](../src/configuration-extraction.ts) exports `extractConfigurationAttribute(element, attributeName, attribute, diagnostics): void`. The processor calls it for one saved record immediately after capture, then parses that attribute before continuing its attribute loop. Extraction consumes the saved `resolvedValue` without rereading the DOM and adds `extracted` to the existing expression/list record. Shared types belong to [configuration-data.ts](../src/configuration-data.ts); coordination stays in [configuration-processing.ts](../src/configuration-processing.ts).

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
  retain `expressionText: ''`. Extraction reports a kind-specific empty-list error for present values
  containing only whitespace or semicolons and retains an empty item array. Bare and explicitly empty list
  attributes are equivalent. Missing attributes have no map entries and cause no empty-list error. Settings are skipped.
- Lists split at unquoted semicolons, respecting single/double quotes and escaped characters inside strings.
  Empty segments are ignored. Contributions separate at the first unquoted `+=`; groups and colors use the first
  unquoted `:`. A bare group retains a `null` condition rather than an invented expression.
- Local entries retain label source text and expression text without a duplicate whole-item string. Extraction preserves quotes/escapes, item order and duplicate labels. The following parser checks identifier characters and reserved names, decodes quoted group and color labels, and preserves the saved source spelling separately.
- Structurally standalone `copy(...)` calls, including outer grouping parentheses, retain their full call text as `expressionText` on copy entries. Calls inside paired expressions remain part of those expressions. Extraction itself does not parse arguments; the following parser checks syntax/arity and requires string-literal standalone arguments. Target compatibility and target resolution remain unchecked.
- Missing required separators and empty pair components cause item diagnostics and discard only that item.
  An unclosed quoted string discards the current item through the attribute's end, retaining earlier complete items.
  Diagnostics use the actual element, attribute name, saved original attribute value and offending prepared item text.
  Extraction supplies that item text directly while processing it; no `rawValue` field remains on stored list items.

Empty-list detection runs before item rejection: nonempty malformed items keep their specific errors without an additional empty-input diagnostic, including when label validation later rejects every item. Empty-list diagnostics name the selected, mutual exclusion group or colors list and use the saved original attribute plus complete prepared value. Parsing adds accepted labels and trees to the extracted records and rejects standalone copies with non-string-literal arguments. Neither operation removes or rewrites live configuration attributes. Precedence, copy expansion, registration, evaluation and configuration presentation remain unimplemented.

## Configuration parsing

[configuration-parsing.ts](../src/configuration-parsing.ts) implements `parseConfigurationAttributeExpressions(element, attributeName, attribute, diagnostics): void`. The processor calls it for one attribute immediately after extraction, before continuing to the next attribute or descendants. The module configures `jse-eval` once for WIC's operators and disabled syntax. An iterative whole-tree validator visits operands, all conditional branches and call arguments, enforcing the defined node/function whitelist, operator set and call arities. It does not evaluate expressions, convert target arguments, look up targets or validate rounding argument values.

At the start of the existing list-compaction loop, parsing calls `parseListLabel(...)` from [label-validation.ts](../src/label-validation.ts) to validate each local label before parsing its paired expression. That module owns label diagnostics, identifier character checks and group/color-name decoding. It checks counter and unquoted group source spellings directly against its exported `IDENTIFIER_NAME` pattern; identifier escape sequences are unsupported. The names `true` and `false` are rejected as unquoted identifiers, and contributions additionally exclude the names in the shared `FUNCTION_ARITIES` table from `configuration-data.ts`. Groups permit WIC function names. Quoted groups accept any decoded string, including empty strings, whitespace and boolean spellings, without applying identifier checks to the decoded value. The private `readQuotedLabel(...)` helper decodes one complete JavaScript string, including escapes and line continuations, for both groups and colors. Its format-specific diagnostics distinguish malformed quoted groups from colors. The private `readColorLabel(...)` also accepts unquoted color names; only colors exclude the five reserved state-class names. Quoted-string escape rules are independent of identifier spelling. It does not validate CSS identifiers or HTML class tokens. Accepted names are saved as `label` without rewriting `labelText`. A rejected label removes only its item without attempting its expression; bare groups use the same label checks without receiving an AST. Existing accepted labels and ASTs are reused on repeated calls.

`configuration-parsing.ts` disables jsep's `null` literal and clears `this_str` on its parser class, leaving identifiers, JavaScript keywords, `null`, `this` and boolean literals to native token handling. There is no WIC token hook or identifier-escape decoder. The whole-tree validator checks identifier spelling against the label module's exported `IDENTIFIER_NAME` pattern to reject jsep's broader non-ASCII fallback. Parsing does not evaluate designer text or change saved expression strings.

After syntax and whole-tree validation succeed, `parseExpression(...)` checks the two arguments of each structurally standalone list copy for `Literal` nodes with string values. A failure uses the existing diagnostic path, retaining the complete original attribute value and resolved copy text and identifying the first offending argument node. The existing list compaction removes only that item. Copies within scalar or paired-list expressions still allow arbitrary supported expression arguments. This check uses the parsed call directly without another expression-tree or owner traversal, and finishes before the next attribute or descendants.

For example, after preparing `selected="gold += 2; wood += unknown(1)"`, the list contains only:

```ts
{
	items: [{
		kind: 'entry', labelText: 'gold', label: 'gold', expressionText: '2',
		expression: { type: 'Literal', value: 2, raw: '2' },
	}],
}
```

The wood item produces a diagnostic and is discarded. The captured complete original/resolved strings remain.
Parsing preserves the same maps, attribute/content objects, item array and surviving item objects. A rejected
scalar retains its source text with `expression: null`; before parsing the field is absent. Bare/empty/whitespace-only
`selectable` also retains `expression: null`, silently using its saved-presence default without inventing an AST
or copy target. Other blank scalar expressions are rejected. Bare exclusive groups keep `expressionText: null`
with no AST. Empty lists are diagnosed during extraction. Records with existing results are not parsed again,
and repeated preparation visits do not emit duplicate syntax errors.

Diagnostics retain the actual element and complete original attribute value. A local list item's whole text is reconstructed from its saved label spelling, format separator and expression; bare-group errors use only the saved label spelling. Label failures report their reason without expression-tree details. Expression failures include the expression text and an offending AST node when available. No source ranges or extra raw item strings are stored.

Decoded labels and parsed ASTs stay beside `expressionText` and `labelText` for the caller-retained batch's lifetime, including after DOM edits/removal. Startup discards the returned batch. No persistent target registry, evaluation or expression-copy consumer exists. Accepted standalone copies have string-literal arguments but their targets remain unresolved; control and required-value validation remain unimplemented. Saved attribute-presence flags and live configuration attributes are unchanged by rejection.

## Verification map

The table identifies the source suites and browser harnesses associated with the implemented boundaries. Their
existence alone does not establish a passing run. Recorded verification for the current implementation is summarized
below; command and browser-provisioning details are in [test.md](test.md).

| Area | Focused source coverage |
| --- | --- |
| Readiness and runtime lifetime | [readiness.test.ts](../tests/readiness.test.ts), [runtime.test.ts](../tests/runtime.test.ts), and its isolated runtime fixture. |
| Debug, IDs, diagnostics | [debug-settings.test.ts](../tests/debug-settings.test.ts), [id-allocator.test.ts](../tests/id-allocator.test.ts), [diagnostics.test.ts](../tests/diagnostics.test.ts). |
| Saved template definitions | [template-discovery.test.ts](../tests/template-discovery.test.ts) checks saved definitions and verifies through actual expansion that copied nested declarations never join discovery. |
| Template expansion and saved presence | [template-expansion.test.ts](../tests/template-expansion.test.ts) covers defaults, replacements/placeholders, independent content copies and post-default presence metadata through `expandInstance(...)`. A separate integration group checks nested forwarding, surviving supplied instances and terminating same-template defaults through `createPreparation(...)`. |
| Preparation operation lifetime | [element-preparation.test.ts](../tests/element-preparation.test.ts) covers document/element/fragment roots, saved services and retention policy, per-call records and repeated/later preparation. The retention cases include scope cleanup on copied debug and unknown WIC elements without processing their configuration. |
| Active nesting limit and unwinding | [template-nesting.test.ts](../tests/template-nesting.test.ts) checks the guard in isolation and, in a separate integration group, finite boundaries, growing/direct/alternating recursion, sibling allowance, refusal before configuration processing and exception recovery during actual expansion. |
| Scope presence, IDs and propagation | [traversal-scope-preparations.test.ts](../tests/traversal-scope-preparations.test.ts) checks scope establishment, shared allocation, authored IDs, ignored-value warnings and empty scope levels through actual traversal. Later subtree cases combine saved scope identities with current ancestry after a scope moves. |
| Dynamic configuration and expanded content | [dynamic-parameters.test.ts](../tests/dynamic-parameters.test.ts) exercises value substitution, permanent original/resolved strings and the three processor paths. An integration group checks ancestor scope context on expanded defaults and supplied replacement content. |
| Actual entry-point connection | [startup.test.ts](../tests/startup.test.ts) imports `index.ts` through an isolated startup fixture. Its coverage ends at preparation. |
| Configuration capture/maps | [configuration-capture.test.ts](../tests/configuration-capture.test.ts) runs actual preparation with integrated capture and inspects nested maps, metadata, parent/descendant timing, retained values and exclusion of provided owners in inert or discarded content. |
| Configuration extraction and empty-list diagnostics | [configuration-extraction.test.ts](../tests/configuration-extraction.test.ts) covers scalar/list structure, quoted delimiters and escapes in bare/conditional groups and colors, standalone copy boundaries, malformed-item/tail isolation, ordered duplicates, missing/empty values, saved-data independence and substitution/extraction before descendant processing. |
| Label validation | [label-validation.test.ts](../tests/label-validation.test.ts) calls `parseListLabel(...)` directly to check identifier characters and WIC reservations, rejection of escaped identifier labels, counter-function exclusions versus allowed group names, quoted group/color decoding, empty and whitespace group names, reserved color classes, malformed quoted labels, retained source spelling, diagnostics and repeated validation. A separate integration group checks label-before-expression rejection, bare-group diagnostics, saved source context, stable surviving records and actual preparation across every supported list owner under both retention settings, including ordering, repeated calls and later subtrees. |
| Configuration parsing | [configuration-parsing.test.ts](../tests/configuration-parsing.test.ts) covers dialect/precedence, calls/arities, nested tree rejection, directly written identifier expressions and rejection of escaped spellings, `null`/`this` identifiers, conditional-group ASTs and bare-group AST absence, equivalent decoded group labels and empty/whitespace names, quoted group scope substitution on instances and clipboards under both retention settings, standalone-copy string-literal arguments on every supported list owner, dynamic scalar/paired expression copies, scalar/list isolation, retained text/identities, saved diagnostic context, completion of an attribute before later substitution, parent-first preparation, repeated calls and later subtrees under both retention settings. Capture/extraction suites cover the connected parser results. |

Browser harnesses use Chrome for Testing 132.0.6834.159:

- [check-bundle.cjs](../tests/check-bundle.cjs): built classic-script loading, bundled dependencies, runtime errors,
  and unwanted globals.
- [check-runtime.cjs](../tests/check-runtime.cjs): native startup timing and one-time debug/template processing.
- [check-preparation.cjs](../tests/check-preparation.cjs): combined expansion, scoped values, directive handling, label/expression parsing and standalone-copy argument failures, accepted JavaScript keyword and `null`/`this` identifiers, and actual diagnostic sources through the built script under both retention settings.
- [check-playground.cjs](../tests/check-playground.cjs): Vite exercise-page resources and source execution.

Recorded verification for the current implementation includes passing TypeScript checking, the production build, all 387 root source cases (including 115 parser cases, 41 direct label-validation cases and eight label-validation integration cases), the rebuilt-bundle check and all 18 preparation browser fixtures on Chrome 132.0.6834.159. Source tests cover quoted group/color decoding, empty and whitespace group names, equal decoded group labels with retained source spellings, quoted group scope substitution and WIC reservations, Object prototype names accepted as labels and rejected as unsupported function calls, accepted JavaScript keywords and directly written Unicode identifiers, rejection of escaped identifier spellings, `null`/`this` expression identifiers, saved label spelling, bare groups, rejection before expression parsing, record/AST identity and repeated/later preparation. They also cover single-attribute extraction/parsing, shared definitions and the three processing paths, original/resolved strings, ID-first diagnostics, standalone-copy string-literal restrictions and preservation of dynamic expression-copy arguments. Browser fixtures check exact diagnostics and actual sources under both retention settings, including after source edits/removal. The two label fixtures each check 75 expected label/expression errors across all seven owner/format paths, valid neighboring configurations, quoted group names with separators, empty/whitespace values and scope substitution, scoped source context, accepted `null`/`this` expressions and continued preparation. The remaining fixtures cover standalone-copy restrictions, syntax/arity/tree errors, bare/empty/whitespace selectable, missing attributes, malformed-item isolation and preparation boundaries. Source tests inspect decoded labels, ASTs and saved text; browser tests establish the built startup connection through diagnostics and continued preparation. These checks do not establish control validation, target resolution, evaluation or game-state behavior. Detailed command output and per-run reports belong in task records rather than this map.
