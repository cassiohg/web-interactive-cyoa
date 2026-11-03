# Stage 3: Expression engine

This is the detailed plan for [stage 3 of the implementation plan](plan.md#3-expression-engine). It describes implementation and verification to perform, not completed runtime behavior. Use the coordinating model and reasoning recommendation in the macro plan.

## Purpose and outcome

WIC lets designers express conditions and calculations in HTML configuration. An expression can read counters, inspect instance states, call a rounding function, or evaluate another saved expression through `copy`. WIC must recognize its permitted syntax, preserve the parsed expression, and evaluate it against the current receiving context.

This stage supplies that expression engine. It separates an unusable expression from a valid parsed expression whose current evaluation fails. Configuration parsing in stage 4 uses the engine; stage 5 supplies reactive counter and instance-state reads. The engine must allow those reads to happen during evaluation so Solid can track them later.

The governing definitions are [Expressions](../design/behaviors.md#expressions), [Rounding divisions](../design/behaviors.md#rounding-divisions), [Counters](../design/behaviors.md#counters), [Copying expressions](../design/behaviors.md#copying-expressions), [Reactivity](../design/behaviors.md#reactivity), and [Errors](../design/behaviors.md#errors). The specification and its necessary implications remain authoritative when this plan summarizes a rule.

## Example: evaluate one saved expression against changing state

A designer can use this expression in a numeric configuration:

```javascript
round(gold / 3, 2) + (selected("camp") ? bonus : 0)
```

Processing connects the concepts as follows:

1. Parse the expression and validate its entire tree, including both conditional branches. Save the accepted tree for reuse.
2. Supply a context in which `gold` is 10, `bonus` is 2, and instance `camp` exists and is deselected.
3. Read `gold`, round its quotient to 3.33, and read `camp`'s selected state. The false branch contributes zero; `bonus` is not read. The result is 3.33.
4. Evaluate the same saved tree with `camp` selected. This evaluation also reads `bonus`, producing 5.33.
5. If `camp` is missing when the state call is evaluated, report the resolved target and invalidate that evaluation. The configuration using the expression applies its own invalid-expression rule.

The example uses supplied readers. Creating signals, scheduling reevaluations, and updating counters or the page belong to later stages. The engine's responsibility is to preserve the result and the reads performed by each evaluation.

## Prerequisites and boundaries

Use the foundation's [diagnostic service](../../src/diagnostics.ts). The [stage 2 preparation result](../../src/template-expansion.ts) supplies elements with resolved configuration strings and original values for attributes changed by dynamic substitution. Stage 4 captures the remaining source context and calls this engine.

The repository already declares `jse-eval`; inspect the installed package's types and implementation when beginning this stage. Its general JavaScript support is broader than WIC's permitted language. Do not equate a successful library parse with an accepted WIC expression.

The division of responsibilities is:

| Stage | Responsibility |
| --- | --- |
| 3 | Configure syntax, validate and save expression trees, evaluate through supplied readers, implement function contracts and rounding, and report expression failures. |
| 4 | Parse configuration containers, publish accepted copy targets, resolve standalone list copies, and implement expression-copy lookup and cycle handling through the engine. |
| 5 | Supply live counter/state access, tracked computations, configuration-specific result handling, and state changes. |

Stage 3 must support expression-copy evaluation through a supplied operation, including argument evaluation and failure propagation. It does not create the configuration registry or implement list copying. It does not evaluate all configuration during parsing, initialize game state, or add retry scheduling.

## Implementation steps

### 1. Establish saved-expression and evaluation contracts

Choose small internal interfaces for parsing and evaluating an expression. A successful parse must retain the validated tree and the context needed for later diagnostics. Retain the expression text and, for list expressions, the enclosing item and label when applicable. The original whole attribute value remains available even when the parsed text has undergone dynamic substitution.

Keep parsing and evaluation outcomes distinguishable:

- A syntax or tree-validation failure discards the whole expression.
- A valid tree can produce different values on successive evaluations.
- An evaluation failure invalidates that evaluation; it does not by itself discard the saved tree.
- A successful falsy result must remain distinguishable from failure. The consumer must also be able to apply the specified handling of an `undefined` result.

Define the supplied operations needed for counter reads, instance-state lookup, and expression copies. Their consumers are evaluation and diagnostics; saved trees and source context live as long as the accepted configuration that owns them. Active evaluation and copy-call context lasts only for the evaluation using it. Avoid retaining a separate snapshot of game-state values.

**Deliverable:** an internal contract that stage 4 can use to save expressions and stage 5 can evaluate without reparsing or DOM reads.

**Focused verification:** distinguish parse failure, evaluation failure, and successful `false`, `0`, and empty-string results. Reuse one tree with changed supplied values and confirm that the result changes without parsing again.

### 2. Configure the permitted syntax

Configure `jse-eval` before parsing WIC configuration. Remove the binary operators `&`, `|`, `^`, `??`, `<<`, `>>`, and `>>>`, the unary operator `~`, and the `null` literal as specified. Add WIC's replacement meanings only after removing the conflicting defaults:

- `**` and `^` are right-associative exponentiation with precedence 11.
- `&` is a left-associative alias of logical AND, using the specified precedence 2.
- `|` is a left-associative alias of logical OR, using the specified precedence 1.

Retain the specification's parser configuration for the aliases and the existing supported arithmetic, comparisons, logical operations, and conditional expressions. Verify the installed API's precedence and associativity behavior rather than assuming the example registration alone proves the resulting language.

Logical aliases must preserve the logical operations' short-circuit behavior and returned operand values. The installed evaluator treats custom binary callbacks differently from its built-in `&&` and `||` branches; account for that when integrating the aliases. An unevaluated right operand must not read a counter, invoke a state function, or resolve a copy.

**Deliverable:** one consistently configured parser/evaluator language with WIC's operator meanings.

**Focused verification:** cover arithmetic and comparison precedence, `2 ^ 3 ^ 2` and `2 ** 3 ** 2`, mixed logical operations, and conditional expressions. Verify that aliases agree with their logical counterparts on values and skipped reads. Reject the removed syntax, including `null`, without accidentally restoring its original meaning.

### 3. Validate the complete parsed tree

Walk the full parsed expression before accepting it. Permit only the node kinds and direct function calls listed in [Expressions](../design/behaviors.md#expressions). Inspect children in every branch, including branches that the first evaluation would skip. The whitelist excludes such library-supported forms as member access, arrays, compound expressions, assignments, and arbitrary calls.

Validate function shape and argument count:

| Function | Required arguments |
| --- | --- |
| `selected`, `selectable`, `locked`, `forceSelected`, `frozen`, `hidden` | One target-ID expression. |
| `copy` | Two expressions, for target ID and attribute name. |
| `round`, `floor`, `ceil` | One numeric-value expression and an optional precision expression. |

Function calls must have an allowed identifier as their callee. Check each argument's tree too. Literal-string restrictions for a standalone list copy belong to stage 4; an expression copy may calculate both arguments.

Tree validation establishes syntax, not the availability of a target or the result of a runtime expression. A syntactically valid call to a currently missing instance is saved and validated for target availability when it is actually evaluated.

**Deliverable:** accepted trees containing only supported expressions, with contextual diagnostics for parse or validation errors.

**Focused verification:** cover every accepted node and function, invalid arities, indirect/member calls, unsupported nodes nested inside otherwise-valid expressions, and an invalid node in an unchosen conditional branch. Confirm that validation discards the entire expression, leaving list-item isolation to its caller.

### 4. Evaluate through the receiving context

Resolve counter identifiers through the supplied counter reader. An uncontributed counter reads as zero without being created. Counter labels cannot shadow the reserved function names. Ensure that ordinary identifier lookup does not expose unrelated properties or functions from the implementation's context object.

For each evaluated instance-state call, evaluate its target argument, convert it using JavaScript `String(value)`, and look up the current target through the supplied state access. A missing instance invalidates that evaluation and reports the function, resolved target ID, and reason. A valid target returns the requested current state, including its later state-precedence behavior; the engine does not calculate that behavior itself.

For an expression copy, evaluate both arguments in the receiver's context and convert their results with `String(value)`. Pass the resolved ID and attribute to the supplied copy operation. The copied tree must execute in the same receiving context. Stage 4 supplies target compatibility checks, saved configuration, and the active copy-chain guard.

Perform reads only as evaluation reaches them. Preserve lazy conditional and logical evaluation, including inside call arguments and copied expressions. The engine must not precompute every counter or state, move a copy outside its caller's evaluation, or cache a previous result as the value of a later evaluation.

Target lookup itself is not a reactive dependency. A missing target or failed copy does not schedule a retry. If a caller evaluates the tree again, use the then-current arguments and targets.

**Deliverable:** reusable evaluation that can later run inside Solid's tracked computations without changing receiving-context semantics.

**Focused verification:** use supplied readers that record calls. Check zero reads without counter creation, all six state functions, computed and string-converted IDs, skipped branches, copy-argument reads, and a copied expression evaluated under two different receiving contexts. Verify a missing target can succeed on a later explicit evaluation without reparsing or an engine-created retry.

### 5. Implement rounding and preserve numeric semantics

Provide `round`, `floor`, and `ceil` in the expression context. The first argument is the number to round. Precision defaults to zero and, when supplied, must be an integer greater than or equal to zero. Invalid arguments invalidate the containing evaluation.

Apply exactly the specified calculation: multiply by `10 ** precision`, apply the corresponding JavaScript `Math` operation, and divide by the same factor. Preserve JavaScript floating-point effects, including the behavior of negative values. Do not add decimal correction, precision clamping, or a different rounding rule.

Keep numeric evaluation separate from the consumer's acceptance rule. In particular, stage 4/5 contribution handling must reject any result that is not a finite number, including strings and booleans; the engine must not silently coerce those values or replace every non-finite arithmetic result with zero.

**Deliverable:** all three rounding functions with the specified calculation and argument validation.

**Focused verification:** cover omitted and zero precision, positive decimal precision, negative inputs, floating-point boundary cases, nested rounding, and nonnumeric or invalid precision arguments. Compare with the specified `Math` formula. Verify that an invalid rounding call invalidates its containing expression, including through a copy.

### 6. Preserve diagnostic context and consumer recovery

Use the shared diagnostic service for every detected expression error. Retain the actual source element, attribute name, original complete attribute value, expression or list item, and identifiable offending part. Missing attribute values remain `null`; authored empty values remain empty strings. Function failures also carry the resolved arguments and reason required by their definitions.

Preserve source context when evaluating saved trees after configuration attributes have changed or been removed. Copies must retain enough receiver and target context to identify the offending configuration and, in stage 4, the complete active cycle.

Return an invalid evaluation to the owning configuration instead of selecting one universal fallback. State expressions use their defaults; invalid contributions become zero; invalid group/color conditions become false; and `wic-counter` uses an empty string. Those behaviors belong to their consumers and must not be confused with a valid expression returning one of those values.

**Deliverable:** consistent error propagation with saved source context and no loss of valid configuration elsewhere.

**Focused verification:** assert actual element identity and complete diagnostic payloads for parse, tree, state-call, copy-operation, and rounding failures. Repeat an evaluation after source-attribute mutation/removal and confirm that diagnostics retain the captured original value. Verify that another saved expression can still be evaluated after a failure.

### 7. Verify the engine and stage boundary

Use focused source suites for syntax, tree validation, evaluation, rounding, and diagnostics. The core acceptance scenarios are:

| Scenario | Required observation |
| --- | --- |
| One parsed expression evaluated with changed supplied state | Current values are used without reparsing. |
| Logical aliases and conditional branches | Results agree with their defined operators; unchosen branches perform no reads or lookups. |
| Unsupported syntax inside a branch that would be skipped | Validation still rejects the whole expression. |
| Missing state target or failed copy operation | Only the current evaluation is invalid; resolved arguments and original source context are reported. |
| A copied tree with counter/state reads | Reads occur in the receiver's evaluation context. |
| Rounding and non-finite arithmetic | The specified numeric operations are preserved; consumer-specific fallbacks are not applied by the engine. |
| Source DOM edited after parsing | Saved trees and diagnostic values remain usable independently of the attributes. |

Follow the actual commands and environment guidance in [docs/test.md](../test.md). Typechecking does not replace expression tests. Verify the engine in Chrome 132 without experimental flags as well as in Bun. If production startup does not yet call the engine, use a focused browser fixture that imports the engine; a passing bundle check that never executes it does not establish engine compatibility. Preserve the distributed library's lack of a public export API.

Run relevant foundation checks when integration affects startup or shared services. Record the commands, results, and browser evidence in the implementation task's recovery log. Full configuration-copy integration is verified in stage 4, and reactive scheduling is verified when stage 5 supplies the live model.

## Open decisions

None currently identified for this stage. Record actual behavioral gaps before implementing affected cases; ordinary parser adaptation and consequences of the existing definitions are implementation work, not new public behavior.

## Completion and handoff

Stage 3 is complete when the required syntax, validation, evaluation, rounding, and diagnostics pass their focused and browser verification, and callers can:

- Parse a resolved configuration expression once and retain its validated tree and source context.
- Evaluate that tree against current supplied readers while preserving branch-dependent reads.
- Distinguish discarded syntax, a failed evaluation, and a successful value.
- Supply expression-copy resolution without changing the receiver's context.
- Apply the owning configuration's invalid-result rule without reparsing or rereading the DOM.

[Stage 4](stage4.md) adds configuration parsing, saved target lookup, list-copy expansion, expression-copy validation, and cycle detection. [Stage 5](plan.md#5-reactive-game-model) connects the same engine to reactive counter and instance-state access.
