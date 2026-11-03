# Stage 3: Configuration capture, parsing, and saved configuration

This document details the implementation and verification of [stage 3: Configuration capture, parsing, and saved configuration](plan.md#3-configuration-capture-parsing-and-saved-configuration).

## Purpose and outcome

After template expansion, WIC has prepared instances and provided elements whose configuration still lives in HTML attributes. This stage turns that markup into accepted configuration that remains usable after those attributes are removed or changed. It captures source information for diagnostics, extracts scalar expressions and list items, builds the expression parser, resolves standalone list copies, and applies configuration cleanup.

Configuration reading captures the original values and item context used by parsing and diagnostics. Accepted configuration retains that source information through validation, copying, and cleanup. Live expression evaluation and reactive state belong to stage 4.

The governing definitions are [objectives.md](../design/objectives.md), [Expressions](../design/behaviors.md#expressions), [Instance attributes](../design/behaviors.md#instance-attributes), [Copying](../design/behaviors.md#copying), [Provided elements](../design/behaviors.md#provided-elements), [Execution order](../design/behaviors.md#execution-order), [keep-configurations](../design/behaviors.md#keep-configurations), and [Errors](../design/behaviors.md#errors). Apply their necessary implications when a requirement is only summarized here.

## Example: capture, validate, and copy configuration

```html
<template id="gear-choice"></template>

<section id="trip-a" scope>
  <gear-choice id="@rope"
    selected="copy('rules', 'selected-gear'); @weight += 3; @bad += ("></gear-choice>

  <wic-clipboard id="rules"
    expression-cost="@base + 2"
    selected-gear="@gold += -copy('rules', 'expression-cost'); @weight += 1">
    <p>Gear rules.</p>
  </wic-clipboard>

  <wic-counter expression="@gold"></wic-counter>
</section>
```

Processing connects the concepts as follows:

1. Stage 2 expands the choice, gives it the resolved ID `trip_a__rope`, and substitutes scoped names. It also supplies the original attribute strings that contained `@` and the choice's saved `selected` presence.
2. Stage 3 reads the prepared elements. It captures each source element, attribute name, original complete value, and resolved value. List extraction identifies the three items in the choice's `selected` attribute before passing their expression text to the parser.
3. Parsing rejects the expression `(` in the `trip_a__bad` item. Its diagnostic identifies the actual choice element and retains the entire original `selected` value. The other items survive.
4. After the choice and later clipboard have both been parsed, resolve the standalone list copy. The effective choice list contains `trip_a__gold += -copy('rules', 'expression-cost')` and `trip_a__weight += 3`. The local weight overrides the copied weight.
5. Retain the embedded expression copy and the clipboard's parsed `trip_a__base + 2` expression for stage 4. This stage does not evaluate either expression or update the counter display.
6. With `keep-configurations` inactive, remove processed configuration attributes and promote the clipboard's paragraph into its place. Saved clipboard configuration remains available. With the setting active, retain the clipboard and show the effective accepted configuration, with expressions still represented as expressions.

## Prerequisites and boundaries

Use the [stage 1 foundation](stage1.md) and [stage 2 preparation](stage2.md):

| Source | Input available to this stage |
| --- | --- |
| Runtime foundation | Document readiness, saved debug settings, and the shared diagnostic service. |
| Preparation traversal | Instance records, reached provided elements, resolved attributes, and original values for WIC attributes processed by dynamic substitution. |
| Instance expansion | Saved instance identity and the `selectable`/`selected` presence captured after template defaults and before validation. |

The [preparation result](../../src/template-expansion.ts) supplies the element collections. Its original-value map is sparse: an unchanged attribute must be captured from its current value before cleanup. The [diagnostic service](../../src/diagnostics.ts) accepts the actual source element and original attribute context.

Process the following configuration:

| Owner | Configuration in this stage |
| --- | --- |
| Instance | `selectable`, `lock`, `force-select`, `freeze`, `hide`, `selected`, `exclusive`, and `colors`. |
| `wic-clipboard` | Attributes beginning with `expression-`, `selected-`, `exclusive-`, and `colors-`. |
| `wic-counter` | `expression` and `colors`. |

Retain the identities needed for saved configuration and later lookup. IDs and non-configuration attributes remain in the DOM. Debug settings have already been read, and stage 2 has handled its `scope` and ordinary `wic-dynamic` directives.

This stage finishes configuration processing before reactive evaluation. It builds syntax/tree validation and resolves standalone list copies. Runtime counter/state reads, rounding execution, expression-copy lookup and cycles, state defaults in action, DOM state effects, and display updates belong to [stage 4](plan.md#4-live-game-state-expression-evaluation-and-settled-effects). Control and summary configuration is implemented in stages 5–7.

## Implementation steps

### 1. Read prepared configuration and capture its source

Consume the actual preparation result and read the supported attributes from those elements. Identify their owner and configuration kind from the element and attribute name. Use the collected instance records to distinguish instances from ordinary HTML; a template declaration is not a runtime configuration target.

Capture original and resolved values before any configuration cleanup. An entry in preparation's original-value map supplies the original complete attribute value. Otherwise, the current attribute value is also its original value. Missing attributes have value `null`; an authored empty value remains an empty string. Preserve the actual source element by reference.

Use the captured inputs for configuration classification, read-time diagnostics, and item extraction. Associate each value with its owning element and attribute, and retain its original form for expression diagnostics. Preserve the expansion record's saved attribute-presence metadata independently of any later rejection.

**Deliverable:** a configuration-reading path with captured source, original values, resolved values, and configuration kinds.

**Focused verification:** prepare real markup, then capture inherited defaults, empty overrides, missing attributes, dynamically substituted values, unchanged values, and all supported owner kinds. Assert actual element identity and the distinction between original and resolved values. Verify that rejected or empty configuration cannot alter the saved presence metadata.

### 2. Extract scalar expressions and list items

Use the captured values to produce the inputs the expression parser will need. A scalar configuration supplies its resolved expression text directly. A list supplies item text, any label or class name, and the expression portion where applicable, associated with its captured attribute owner.

Split lists at semicolons outside quoted strings, respecting JavaScript string-literal escaping. For colors, the first unquoted colon separates the name from its expression. Semicolons, colons, and escaped quotes inside strings must remain part of their string. Recognize the contribution `+=` and optional group-condition separator without treating punctuation inside quoted text as structural separators.

If a quoted string is not closed before the end of the attribute, reject the current item and all remaining text as one invalid item, log its source context, and preserve previously completed valid items. Keep a candidate standalone copy as a complete item for later parser validation; do not execute it to discover its structure.

Retain the resolved item/expression text with the original complete attribute value. This lets a diagnostic identify the failing item after substitution without losing what the designer supplied. Pass the extracted text and its captured source context to the parser.

**Deliverable:** scalar and list-item inputs, with source association and structural error isolation, ready for the expression parser built next.

**Focused verification:** cover multiple items, delimiters inside expression strings, quoted color names, escaped quotation marks, optional group conditions, standalone-copy candidates, and unterminated quoted items after valid items. Verify extraction and structural diagnostics through step 1's capture path before relying on an expression parser.

### 3. Build expression parsing and whole-tree validation

Implement expression parsing with the specified `jse-eval` library. Configure WIC's syntax before parsing captured input. Remove the conflicting binary operators `&`, `|`, `^`, `??`, `<<`, `>>`, and `>>>`, unary `~`, and literal `null`. Then add the specified exponentiation and logical aliases:

| Operators | Meaning and grouping |
| --- | --- |
| `**`, `^` | Right-associative exponentiation, precedence 11. |
| `&` | Logical AND alias, left-associative, precedence 2. |
| `|` | Logical OR alias, left-associative, precedence 1. |

Preserve the other supported arithmetic, comparison, logical, and conditional syntax. Verify parsed grouping against the governing definitions. The saved tree must preserve the intended operation meanings for the evaluator implemented in stage 4; execution and short-circuit behavior are verified there.

Validate the entire parsed tree, including branches that a future evaluation might skip. Permit only `Literal`, `Identifier`, `BinaryExpression`, `UnaryExpression`, `ConditionalExpression`, and the specified direct `CallExpression` forms. Literals are numbers, booleans, or strings. Reject unsupported structures such as member access, arrays, compound expressions, assignments, and arbitrary or indirect calls. Reserved function names cannot become counter identifiers.

| Call | Accepted argument shape at this step |
| --- | --- |
| `selected`, `selectable`, `locked`, `forceSelected`, `frozen`, `hidden` | One expression. |
| `copy` | Two expressions. Standalone list copies receive the additional literal-string restriction in step 4. |
| `round`, `floor`, `ceil` | One or two expressions. Argument values are validated during evaluation in stage 4. |

Inspect every argument's tree too. Syntax or tree-validation failure rejects the whole expression and reports its captured element, attribute, original complete value, expression/item, reason, and identifiable offending part. Retain an accepted tree and the source information captured in the preceding steps for the owning configuration's lifetime.

Parsing performs no counter reads, state lookup, expression-copy target lookup, or rounding execution. A syntactically valid `selected('missing')`, `copy(target, attribute)`, or `round(1, -1)` remains available for the later evaluation rules.

**Deliverable:** a WIC parser accepting the captured/extracted inputs, returning validated trees or a distinct rejection, and reporting source-based syntax errors.

**Focused verification:** cover accepted node kinds, operator grouping and precedence, function names/arities, nested unsupported nodes, removed syntax, reserved names, and errors in unchosen branches. Use captured configuration for the integration cases and assert complete diagnostic context. Inspect parsed trees and syntax outcomes without evaluating expressions.

### 4. Validate local configuration using parsed expressions

Apply each container's rules to the parser's results:

| Configuration | Required local treatment |
| --- | --- |
| Instance state expression | Retain an accepted expression. Preserve absence, empty configuration, or rejection for the later defined default; do not manufacture a copyable default expression. |
| Contribution item | Require a valid JavaScript counter identifier, `+=`, and a parsed expression. Counter labels exclude the reserved expression-function names. Reject the item if its expression is discarded. |
| Exclusive-group item | Require a valid JavaScript group identifier. No condition means unconditional participation; a supplied condition must parse successfully. Reject an item whose condition is discarded. |
| Color item | Apply the quoting/escaping rules to its class name and require a parsed condition. Reject the reserved state classes and items with discarded expressions. |
| Standalone list copy | Require a whole `copy(id, attribute)` item with exactly two string-literal arguments. Keep their literal values for target resolution. |
| Clipboard attribute | Use its prefix to select the expression or list kind; discard content that does not match that kind, with the required item-level isolation for lists. |
| Counter display | Require `expression` and report its absence. Parse that expression and any `colors` list; display fallback belongs to stage 4. |

The reserved color classes are `selected`, `unselectable`, `locked`, `forceSelected`, and `frozen`. Preserve decoded quoted names for name equality and the original text needed for diagnostics and accepted-value presentation.

Distinguish a standalone list copy from an embedded expression copy. `copy('rules', 'selected-gear')` as a list item requires literal arguments and a compatible list target. In `gold += copy(target, attribute)`, the arguments are expressions and target validation waits for evaluation.

Do not decide expression result validity while parsing its container. For example, `gold += '3'`, `weight += true`, and `hours += 1 / 0` are syntactically valid contributions. They remain saved for stage 4, which applies zero and diagnostics to results that are not finite numbers. State defaults and runtime failure fallbacks likewise remain distinct from rejected syntax.

**Deliverable:** locally accepted scalar expressions and list candidates, with rejected content isolated and standalone copies identified for resolution.

**Focused verification:** cover every configuration kind, invalid labels, quoted class names, reserved classes, omitted group conditions, invalid literal-copy arguments, empty or invalid state configuration, missing display expressions, and valid syntax whose future evaluation will fail. Confirm that invalid local content does not erase neighboring accepted items or saved click/default metadata.

### 5. Publish the complete parsed target set

Register the locally validated configuration from step 4 for all supported elements in the initialization batch before resolving list copies in step 6. A forward reference must not fail because the target element appears later in document order.

Associate target identity, attribute, configuration kind, and parsed content with the saved owner. Distinguish a parsed list that still needs copy resolution from its final effective list. Use the following target boundaries:

| Kind | Permitted source configuration |
| --- | --- |
| Expression, retained for stage 4 lookup | An instance's expression attribute or a clipboard's `expression-` attribute. |
| Contributions | An instance's `selected` or a clipboard's `selected-` attribute. |
| Exclusive groups | An instance's `exclusive` or a clipboard's `exclusive-` attribute. |
| Colors | An instance's `colors` or a clipboard's `colors-` attribute. |

Templates, arbitrary DOM attributes, and other provided elements do not become copy targets because they contain similar text. `selected` is a contribution list, whereas `selected(id)` is a runtime state read. A discarded state expression is unavailable for copying even when its instance later receives a default state.

Preserve accepted configuration independently of live attributes. Clipboard removal later in this stage must not invalidate its saved identity or configuration. Keep target access tied to these actual saved records; runtime target availability is not made reactive by this storage.

**Deliverable:** a complete parsed target set with identity and kind checks, ready for list resolution and later expression lookup.

**Focused verification:** reorder receivers and targets; include same-kind and wrong-kind attributes, missing targets, discarded expression attributes, and unsupported target elements. Check that available expression configuration can be distinguished from an instance's saved default metadata without evaluating its state.

### 6. Resolve standalone list copies and precedence

Resolve each standalone copy against the complete target set. Validate target existence and compatible list kind using its decoded literal ID and attribute. A failure reports the arguments and reason and removes that copy item. Resolve nested list copies using saved parsed configuration, without rereading source attributes or evaluating the expressions inside local items.

Form the effective list by name:

- A local item overrides copied items with the same label or decoded class name, regardless of its position relative to the copy.
- Among repeated accepted local definitions, the last one wins.
- Among competing copies, the later copy supplies the winning item.

Use the copied list's effective accepted items. Preserve their parsed expressions and diagnostic origins, while retaining the receiving copy's source context for copy errors. Resolving a receiver must leave the source list usable by other receivers.

Track the active list-copy chain during resolution. When a cycle is reached, log the complete cycle and invalidate every participating copy call. Preserve unrelated valid local items and noncyclic copies. Resolve the effective output consistently with those invalidations; a copied result must not survive through a call that was identified as cyclic. Shared targets reached through completed independent branches are not active cycles. Unwind active resolution state after both success and failure.

This is resolution of standalone list copies during validation. Embedded expression copies remain in their saved trees, including possible runtime cycles that can only be checked when evaluation reaches them in stage 4.

**Deliverable:** effective contribution, group, and color lists with supported precedence, contextual copy errors, and isolated cycle failures.

**Focused verification:** cover nested copies, local overrides before and after copies, repeated locals, competing copies, quoted-name equality, partially accepted targets, and independent receivers. Exercise direct and indirect cycles, different attributes on one owner, shared acyclic targets, reordered declarations, and successful resolution after another chain fails. Assert the complete cycle and invalidation of each participating call.

### 7. Save accepted configuration and apply cleanup

Finalize the accepted expressions, effective lists, saved identities, and original source information before changing their HTML representation. Parsed configuration lives for its owning configuration's lifetime; its diagnostic source must remain usable after attribute or clipboard removal. Temporary extraction and active-resolution data need only survive their current processing unless accepted configuration or diagnostics still use them.

Apply the saved `keep-configurations` setting:

- When inactive, remove the WIC configuration attributes processed by this stage after their accepted content has been saved. Keep IDs and non-configuration attributes.
- When active, show only accepted designer-supplied configuration. List values reflect invalid-item removal, standalone-copy expansion, and precedence. Preserve expressions, including embedded expression copies, instead of writing evaluated results or internal defaults.
- Remove a whole expression attribute when its expression is discarded. For a list expression, remove its item while preserving other accepted content.

Serialize accepted lists with quoting and escaping that preserve names and expressions. The retained text must represent the effective accepted configuration.

When `keep-configurations` is inactive, remove clipboard wrappers and promote their children at the same positions after saving their configuration. Keep their saved targets available. With the setting active, retain the clipboards under the same accepted-value rules. Use the preparation result's already-collected descendants so wrapper removal does not cause rediscovery or skipped processing.

**Deliverable:** accepted configuration independent of the DOM, with the required normal/debug presentation and saved diagnostic context.

**Focused verification:** exercise both debug settings with partial errors, nested list copies, quoted names, and clipboard children containing prepared elements. Verify retained values by parsing their represented configuration, without evaluating it. After changing or removing attributes and wrappers, inspect the saved targets and original source context. Confirm that IDs, ordinary attributes, and saved presence metadata survive as required.

### 8. Integrate startup and verify the completed stage

Connect configuration processing directly after preparation in the [startup entry](../../src/index.ts). Consume its returned records through capture, extraction, parsing, complete target registration, list resolution, and cleanup. Keep the work inside the one-time initialization flow and process the collected elements. Ordinary runtime insertion does not trigger configuration processing.

Pass the accepted expressions, effective lists, and saved source context to stage 4. That stage binds them to counter and instance state and uses the source context for evaluation errors. Baseline capture and clone ownership are implemented in stages 5 and 7.

Verify both internal results and the production startup path. Prioritize these combined scenarios:

| Scenario | Required evidence |
| --- | --- |
| The worked example | Actual capture supplies the parser; the bad item is isolated; the later clipboard resolves; local precedence survives cleanup. |
| Scoped and plain configuration together | Resolved strings are parsed, while diagnostics preserve the original complete attribute values. |
| Unsupported syntax in an unchosen branch | Whole-tree validation rejects it without evaluating the expression. |
| A valid expression with a missing runtime target or invalid runtime value | Its syntax remains saved; no premature state/copy lookup or result fallback occurs. |
| Quoted delimiters and an unterminated final item | Correct item boundaries and preservation of completed valid items. |
| Forward, nested, conflicting, and cyclic list copies | Document-order independence, effective precedence, complete cycle errors, and surviving unrelated configuration. |
| Invalid state syntax with original attribute presence | Expression lookup has no accepted target, while click/default metadata remains intact. |
| Clipboard removal with prepared descendants | Saved targets and child processing survive wrapper promotion. |
| Accepted-value retention | Effective lists can be read back without changing their meaning; defaults and evaluated values are absent. |
| Source attributes changed after capture or cleanup | Saved configuration and diagnostic references remain independent of the live values. |

Use focused Bun suites for capture, extraction, parsing, local validation, target resolution, and saved records. Use prepared DOM fixtures across their boundaries, rather than only manually constructed parser inputs. Typechecking and a passing isolated parser suite do not establish stage completion.

Follow [docs/test.md](../test.md) for applicable build, source, bundle, runtime, preparation, and playground checks. Rebuild before testing distribution behavior after source changes. Exercise the connected configuration path in Chrome 132 without experimental flags, covering cleanup, actual diagnostic source identity, and one-time startup. Internal records can be inspected through source-level fixtures; keep the distributed library without a public export API.

Record executed commands, exit status, browser reports, failures, and unavailable verification in the implementation task's recovery log. Successful browser loading alone is insufficient unless the new configuration path actually executes.

## Open decisions

None currently identified.

## Completion and handoff

Stage 3 is complete when the connected capture-to-cleanup path and its required verification pass, producing:

- Accepted expression trees built from actual captured and extracted configuration.
- Effective contribution, group, and color lists after validation, copy resolution, and precedence.
- Saved instance/clipboard configuration identities and counter-display configuration, independently of live attributes.
- Original diagnostic context, actual source element references, and unchanged prevalidation presence metadata.
- Correct cleanup or accepted-value retention using the initial saved debug settings.

[Stage 4](plan.md#4-live-game-state-expression-evaluation-and-settled-effects) builds state and counter storage, then evaluates the saved configuration using that state and its captured diagnostic context.
