# Stage 4: Configuration parsing and copying

This is the detailed plan for [stage 4 of the implementation plan](plan.md#4-configuration-parsing-and-copying). It describes implementation and verification to perform, not completed runtime behavior. Use the coordinating model and reasoning recommendation in the macro plan.

## Purpose and outcome

After template expansion, WIC has instances and provided elements with resolved configuration strings. Those strings must become saved configuration that remains usable after WIC removes the attributes or a designer changes the page. A configuration can contain expressions, named list items, and copies of configuration from other instances or clipboards.

This stage parses those containers, retains valid content, resolves list copies with their precedence rules, and supplies expression-copy lookup during evaluation. It then applies configuration cleanup or accepted-value retention according to the saved debug settings. Reactive state, player interaction, and the behavior of cloners and summaries remain later stages.

The governing definitions are [objectives.md](../design/objectives.md), [Instance attributes](../design/behaviors.md#instance-attributes), [Copying](../design/behaviors.md#copying), [Provided elements](../design/behaviors.md#provided-elements), [Execution order](../design/behaviors.md#execution-order), [keep-configurations](../design/behaviors.md#keep-configurations), and [Errors](../design/behaviors.md#errors). Use [stage 3](stage3.md) for the expression engine. The specification and its necessary implications remain authoritative.

## Example: reuse a contribution list and override one item

```html
<template id="gear-choice"></template>

<wic-clipboard id="rules"
  expression-price="base + 2"
  selected-common="gold += -copy('rules', 'expression-price'); weight += 1"
  colors-common="'cost:high': gold < 0">
  <p>Equipment rules.</p>
</wic-clipboard>

<gear-choice id="tent"
  selected="copy('rules', 'selected-common'); weight += 3"
  colors="copy('rules', 'colors-common')">
</gear-choice>
```

Processing connects the concepts as follows:

1. Stage 2 expands `tent`, records its `selected` attribute presence, and collects the clipboard and instance for configuration processing.
2. Parse and save the clipboard expressions and lists and the instance's lists. Make all parsed targets available before resolving cross-element list copies.
3. Expand the standalone copy in `tent`'s `selected` list. Its effective contributions are `gold += -copy('rules', 'expression-price')` and `weight += 3`: the local `weight` item overrides the copied item.
4. Save the copied color item with the class name `cost:high`. Its quoted colon belongs to the name, not the name/expression separator.
5. Keep the expression copy as an expression. When that contribution is evaluated later with `base` equal to 4, its value is -6 in the receiving context. Configuration parsing itself does not select `tent` or apply contributions.
6. With `keep-configurations` inactive, remove the processed configuration attributes and promote the clipboard's paragraph into its place. The saved clipboard remains available to copies. With the setting active, retain the clipboard and show effective accepted lists, still containing expressions rather than evaluated numbers.

## Prerequisites and boundaries

Use the saved debug settings, diagnostics, and template definitions from the foundation and stage 2, plus the expression engine from stage 3. The existing [PreparationResult](../../src/template-expansion.ts) already contains new instance records, recognized provided elements, and a sparse map of original values changed by dynamic substitution. Resolved values remain in the DOM for this stage to read.

The current [startup entry](../../src/index.ts) invokes preparation without consuming its result. Connect configuration processing directly to that returned result. Do not rediscover instances or clipboards through another document traversal. Preserve the instance records' saved attribute presence even when parsing discards configuration.

The required processing order is:

1. Consume prepared elements, capture source context, and parse their configuration without evaluating reactive expressions.
2. Make parsed target configuration available across the whole initialization batch, together with previously saved configuration when preparing a later subtree.
3. Resolve and validate standalone list copies, retaining effective accepted configuration.
4. Apply attribute cleanup or accepted-value retention and remove clipboard wrappers when required.
5. Hand saved configuration to later state registration and reactive setup.

Cross-element list validation needs all potential parsed targets, including forward references. Expression-copy target validation needs the arguments and available targets of the current evaluation, so it remains in evaluation. Selector-based initialization needs the settled page described by the execution order and remains with later stages.

## Implementation steps

### 1. Capture configuration and its source context

Process the elements already collected by preparation. Identify each supported configuration by its element kind and attribute name; a template declaration is a source of instance defaults, not a runtime copy target.

| Owner | Configuration to save |
| --- | --- |
| Template instance | State expressions `selectable`, `lock`, `force-select`, `freeze`, and `hide`; contribution, group, and color lists `selected`, `exclusive`, and `colors`; instance identity and saved attribute-presence metadata. |
| `wic-clipboard` | Every recognized `expression-`, `selected-`, `exclusive-`, and `colors-` attribute, with its corresponding expression or list kind and saved identity. |
| `wic-counter` | The `expression` and `colors` configuration and saved identity. |
| `wic-cloner` | `location`, `template`, `limit`, `mode`, `order`, and saved identity. |
| `wic-cloner-remover` | `for`, `order`, and saved identity. |
| `wic-summary` and `wic-reset` | Saved identity, plus the summary's `selector`. |

For each value, retain the source element, attribute name, original complete value, and resolved value needed for parsing. Use preparation's original-value map when an entry exists; otherwise capture the current attribute value before cleanup. Missing values are `null`, distinct from authored empty strings. Preserve list-item source text and labels as parsing identifies them.

Keep the records useful to their actual consumers. Saved expressions and effective lists serve evaluation and copying for the owner's lifetime. Original values serve later diagnostics. Temporary raw list-resolution state lasts only through validation. Avoid parallel registries or retained DOM scans that have no consumer.

**Deliverable:** typed configuration inputs with reliable original diagnostic context and the existing instance metadata intact.

**Focused verification:** cover instances with inherited defaults, explicit empty overrides, dynamically substituted values, plain values absent from the original-value map, all clipboard prefixes, and provided elements with no dynamic parameters. Verify that saved `selectablePresent` and `selectedPresent` do not change when their configuration is rejected.

### 2. Parse expressions and list items with local error isolation

Send state, clipboard-expression, and `wic-counter` expressions to the stage 3 engine. Retain accepted parsed expressions without evaluating them. Missing or empty state configuration uses its defined default later; defaults do not manufacture an expression that can be copied. Report a missing `wic-counter` `expression` as required.

Read semicolon-separated lists while respecting quoted strings and JavaScript string-literal escapes. If a quoted string is unterminated, discard the current item and all remaining text as one invalid item, log the error, and preserve previously completed valid items. Do not split at semicolons inside that string.

Parse the supported item forms:

| List kind | Local item |
| --- | --- |
| Contributions | A valid JavaScript counter identifier, `+=`, and a numeric-result expression. Reserved expression-function names cannot be counter labels. |
| Exclusive groups | A valid JavaScript group identifier, optionally followed by `:` and a condition. An omitted condition means participation is true. |
| Colors | A class name, the first unquoted `:`, and a condition. Names containing `:`, `;`, or quotation marks must use the specified quoting and escaping. |

All three list kinds also permit a standalone `copy(id, attribute)` item. Recognize that form as a complete call with exactly two string-literal arguments. An expression copy embedded in a local item's expression follows stage 3's more general argument rules. Do not treat punctuation inside strings or nested expressions as a list or name separator.

Reject the reserved color classes `selected`, `unselectable`, `locked`, `forceSelected`, and `frozen`. Discard an invalid local item while preserving other accepted items. A parsed expression's current numeric value or truthiness is not a parse-time decision: a valid contribution expression remains saved even if a later evaluation produces a nonnumeric or non-finite result.

**Deliverable:** parsed expressions and lists containing valid local items and standalone copy items, with invalid portions isolated at their specified boundary.

**Focused verification:** cover every list form, optional group conditions, quoted color names with delimiters and escaped quotes, delimiters inside expression strings, malformed expressions, invalid labels, reserved classes, invalid standalone-copy arguments, and an unterminated quoted item after valid items. Distinguish an entire invalid expression attribute from an invalid item inside a list.

### 3. Make saved targets available before cross-element validation

Publish parsed instance and clipboard configuration using its saved identity and configuration kind. Make the whole initialization batch available before resolving list copies so source document order does not determine whether a valid target is found. A later explicit subtree can resolve targets from both its own batch and existing saved configuration.

Apply the copy-target restrictions:

| Copy kind | Allowed targets |
| --- | --- |
| Expression copy | An expression attribute on an instance, or an `expression-` attribute on a clipboard. |
| Contribution-list copy | An instance's `selected`, or a clipboard's `selected-` attribute. |
| Group-list copy | An instance's `exclusive`, or a clipboard's `exclusive-` attribute. |
| Color-list copy | An instance's `colors`, or a clipboard's `colors-` attribute. |

An arbitrary DOM attribute, a template declaration, or another provided element is not an additional copy target merely because it contains similar text. In particular, `selected` is a contribution list, not an instance-state expression attribute. State functions and configuration copies have distinct lookups and meanings.

Discarded expressions are unavailable as copy targets. An instance can still have its defined default state, and remain eligible for clicks, without providing an expression to `copy`. A partially accepted list exposes its valid effective items after list resolution.

**Deliverable:** saved configuration lookup with explicit target kinds and complete batch visibility.

**Focused verification:** reorder targets before and after receivers; copy all three list kinds and valid expression attributes; reject wrong-kind, missing, discarded, and unsupported targets. Verify that `selectable("choice")` and `copy("choice", "selectable")` can have different validity when the authored expression was discarded but the instance's state still exists.

### 4. Resolve standalone list copies and precedence

Resolve standalone copies during list validation, using their literal target ID and attribute strings. Resolve nested copies against saved configuration, without rereading target attributes or evaluating the local items' expressions.

Apply precedence by item label or decoded class name:

- A local item overrides every copied item with the same name, regardless of where the copy appears.
- Among repeated local definitions, the last accepted local definition wins.
- Among competing copies, the later copy supplies the winning item.

Use the target list's effective accepted content. Preserve expression and diagnostic context when items are reused; expanding a list copy must not modify the saved target's configuration or substitute an earlier evaluation result for its expressions.

Track the active copy chain while resolving lists. Identify a cycle by the configurations and copy calls actually being resolved, log the whole cycle, and invalidate every participating copy call. Remove those copy items while preserving unrelated valid local items and noncyclic copies. A repeated target on a completed branch is not an active cycle. Resolution must unwind its active state on success and failure so later independent lists remain usable.

**Deliverable:** effective accepted contribution, group, and color lists with resolved copy precedence and isolated cycle errors.

**Focused verification:** cover local overrides before and after copies, repeated local labels, competing copies, nested copies, decoded quoted class names, and targets with rejected items. Verify direct, indirect, and cross-attribute cycles, preservation of unrelated valid items, shared acyclic dependencies, reordered declarations, and independent resolution after a cycle error. Assert the complete cycle and each participating invalid copy, not just a generic failure message.

### 5. Connect expression-copy lookup to evaluation

Implement the copy operation expected by stage 3. Each time a copy is evaluated, use its current string-converted ID and attribute arguments to find an accepted expression of an allowed target kind. Evaluate the saved target tree in the receiver's context. Counter and state reads in the arguments and copied expression remain part of that receiving evaluation.

Check target existence and compatibility on every evaluated call. Missing, discarded, wrong-kind, or otherwise invalid targets invalidate the containing expression for that evaluation and report the resolved arguments and reason. Do not replace failed calls with a permanent parsed fallback or discard an otherwise valid caller tree.

Track the active expression-copy chain during evaluation. Log a complete detected cycle and invalidate all participating calls; propagate the failed evaluated copy through its containing expression. Only reached calls enter the chain, so an unchosen conditional or short-circuited branch does not cause a runtime copy error. Preserve target source context as well as the receiver's call context, and unwind the chain after every exit.

Target availability does not create a reactive dependency. Adding or removing saved configuration does not schedule a retry. A later evaluation uses current arguments and currently available targets, following normal Solid dependency tracking once stage 5 is connected.

**Deliverable:** real expression-copy evaluation through saved configuration, with runtime validation, receiving-context semantics, and active-chain cycle detection.

**Focused verification:** cover computed IDs and attributes, JavaScript string conversion, nested expression copies, two receivers of the same expression, changing targets between explicit evaluations, and valid/invalid calls in chosen versus unchosen branches. Verify direct and indirect cycles, complete diagnostics, and successful independent evaluation after failure. A target appearing alone must not trigger a new evaluation.

### 6. Save accepted values and apply DOM cleanup

Keep accepted configuration independently of its source attributes. Save IDs and the WIC-defined values of provided elements for their later consumers. Apply defined conversions and static validation when their inputs are available; preserve saved selector strings for the later selector-initialization step. Do not evaluate selectors or bind selector-dependent behavior against the page before the required state settling.

Use the already saved `keep-configurations` flag:

- When inactive, remove processed WIC configuration attributes after saving what their consumers need. Keep IDs and non-configuration attributes. Stage 2 has already handled its scope and ordinary dynamic directives.
- When active, retain only accepted designer-supplied configuration. Render effective lists after invalid-item removal, copy expansion, and precedence. Keep expressions as expressions and preserve valid quoting/escaping; do not write evaluated results or internal defaults into attributes.
- Discarding an expression that occupies a whole attribute removes that attribute. Discarding a list expression removes its item while preserving the other accepted items.

Without `keep-configurations`, remove each clipboard wrapper after its configuration is saved, promoting its child nodes at the same position. Keep its saved configurations available through their saved identity. With the flag active, retain the clipboard under the accepted-value rules. Removing a clipboard wrapper is configuration cleanup, not removal of its saved configuration owner.

Runtime evaluation failures follow the consuming configuration's defined fallback for that evaluation. They do not rewrite saved expressions or turn debug attributes into a stream of evaluated values.

**Deliverable:** DOM-independent accepted configuration and correct default/debug presentation.

**Focused verification:** check both debug settings with expressions, partially invalid lists, list copies, quoted names, and clipboard children. Parse retained accepted list text again in a focused check to confirm it represents the effective configuration. Mutate or remove source attributes and clipboard elements afterward; copies, saved provided-element values, and original diagnostic context must remain usable. Verify that internal defaults are absent from retained attributes.

### 7. Integrate initial processing and prepare the later ownership handoff

Connect this processing after the existing preparation call in startup. Complete parsing, registration, list validation, and configuration cleanup before later reactive evaluation. Reuse the foundation's debug settings and diagnostics; do not repeat initial debug handling or template discovery.

Return saved configuration and the new records needed by later state registration and provided-element initialization. The next stage must be able to distinguish accepted expressions from state defaults and apply these result rules:

| Consumer | Invalid expression/result handling |
| --- | --- |
| Instance state | Use its defined default, including the saved-presence rule for `selectable`; state precedence remains applicable. |
| Contribution | A discarded expression removes the item. An invalid evaluation or a result that is not a finite number contributes zero and logs the required source, label, and available resolved value. |
| Exclusive group or color | A discarded expression removes the item. An invalid evaluation is false. A group with no condition remains unconditionally participating. |
| `wic-counter` | Invalid expressions or an `undefined` result display an empty string; a missing expression is an error. |

Keep configuration ownership identifiable for later explicit subtree initialization and WIC-initiated removal. This includes clipboard configurations whose original wrappers have already been removed. New subtree processing must preserve existing accepted configuration and report only its new owned records. Stage 7 later removes records belonging to removed clones, including saved clipboard targets, and later evaluations then follow the ordinary missing-target rules.

Use the existing preparation operation for an explicitly supplied new subtree; do not add general runtime DOM discovery. External DOM removals do not automatically delete saved configuration or trigger WIC cleanup. Keep ownership information tied to the records that need it, without introducing cloner controls, observers, or reset behavior in this stage.

**Deliverable:** initial configuration processing plus a reusable handoff for state setup and later clone ownership.

**Focused verification:** initialize a batch, then an explicit second batch that copies existing configuration. Confirm that the first batch is unchanged, forward references inside the second batch work, and its records remain distinguishable after clipboard removal. Verify configuration processing preserves the saved click/default metadata, reset-related source data, and one-time startup boundaries. Include saved contributions such as `gold += '3'`, `weight += true`, and `hours += 1 / 0`: parsing preserves these expressions, and evaluation exposes their actual results for the consumer's zero-contribution fallback and diagnostics, without coercing them into usable contributions.

### 8. Verify the integrated stage

Use source suites to inspect saved records, effective lists, evaluator results, ownership handoff, and full diagnostics. Add browser coverage for the connected startup path and observable DOM effects. Prioritize these combined scenarios:

| Scenario | Required observation |
| --- | --- |
| The worked clipboard example, in both debug modes | Local precedence, quoted class name, unevaluated expression copy, correct clipboard promotion/retention, and saved targets after cleanup. |
| Template defaults plus scoped copied configuration | Parsing uses resolved strings; runtime errors retain original source values; copied expressions use the receiver's context. |
| Quoted delimiters and an unterminated final item | Completed valid items survive; the unterminated remainder is discarded as one item. |
| Forward and nested list copies with duplicate names | Declaration order is irrelevant; local and later-copy precedence produce the effective list. |
| Cyclic copies beside valid configuration | Full cycle diagnostics and required invalidation, with unrelated accepted configuration still usable. |
| Discarded state expression with saved attribute presence | Default/click metadata survives, while expression-copy lookup rejects the discarded target. |
| A runtime copy changes from missing to available | No retry is scheduled; a later evaluation validates against current saved configuration. |
| Source attributes and clipboard wrappers removed or edited | Saved expressions, lists, provided-element values, and actual diagnostic source references remain valid. |
| An explicitly prepared new subtree | Existing records remain unchanged; new targets and ownership can be handed to later cloning/removal. |

Follow [docs/test.md](../test.md) for actual commands and environment requirements. Run TypeScript/build checks and relevant source suites, then the affected bundle, runtime, preparation, and playground checks against the rebuilt artifact. Verify the connected configuration behavior in Chrome 132 without experimental flags. Internal records can be verified through source-level fixtures; do not add a public application API solely to expose them in the distribution.

Record commands, results, browser reports, and unavailable verification in the implementation task's recovery log. Passing parser tests alone does not establish correct configuration cleanup or startup ordering. Reactive scheduling, player-visible selection, clone removal, and reset behavior receive their complete integration verification in their owning stages.

## Open decisions

None currently identified for this stage. Record an actual behavioral gap before implementing the affected case. Apply the existing definitions and their necessary implications before proposing additional specification rules.

## Completion and handoff

Stage 4 is complete when the required parsing, copying, error isolation, storage, cleanup, and startup integration pass their focused and browser verification, and subsequent stages can consume:

- Accepted expression trees and effective named lists independent of the DOM.
- Saved instance metadata and provided-element configuration, with original diagnostic context.
- Configuration lookup supporting literal list copies and evaluation-time expression copies of permitted kinds.
- Copy-cycle handling that reports complete cycles and preserves unrelated valid configuration.
- New configuration records whose ownership can later be attached to a clone and removed with it.

[Stage 5](plan.md#5-reactive-game-model) connects these records to counters, instance states, contributions, groups, and colors. Stage 6 completes the initial reactive setup and interaction path. Stage 7 supplies cloning/removal, and stage 9 uses the saved configuration alongside the once-recorded settled reset baseline.
