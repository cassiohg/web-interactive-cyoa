# State and reactivity

This file owns click selection, instance states, live state logging, counter
totals, expression evaluation snapshots, numeric dependency validation, and
state reset.

**Dependencies:** [Configuration](configuration.md) supplies resolved saved
behavior. [Expressions](expressions.md) supplies typed trees.
[Copying](copying.md) resolves reusable expressions before runtime.
[Architecture](architecture.md) owns page-lifetime Solid ownership.

## Feature status

| Subfeature | Status |
| --- | --- |
| One document click listener and class toggling | Implemented foundation |
| Expanded-instance-only click eligibility | Planned change |
| Selection constraints and instance states | Planned |
| Live state transition logging | Planned |
| Live arithmetic contributions and counters | Planned |
| Typed query evaluation | Planned replacement |
| Full-expression counter dependency validation | Planned replacement |
| Instance state reset | Planned |

**Current implementation:** [src/selection.ts](../../src/selection.ts),
`handleSelectionClick()`, and [src/index.ts](../../src/index.ts), `start()`,
provide the click foundation. Current ordinary-element eligibility does not
satisfy the final rule below.

## Click selection

Every expanded instance has an internal marker. An instance opts into clicking
when its resulting DOM element currently has `selected` or `selectable`.

From an `Element` event target, click handling finds the closest ancestor that
has the instance marker and at least one click-opt-in attribute. Only that
instance handles the click. Consequently:

- ordinary and undeclared elements with `selected` or `selectable` are skipped;
- `wic-copy` is never eligible;
- content inside an opted-in instance directs the click to that instance;
- a closer opted-in nested instance prevents its opted-in ancestor from also
  handling the click, even when state constraints reject the closer instance's
  click;
- a nested instance without either opt-in attribute does not block an opted-in
  ancestor search; and
- a non-`Element` target or click without a match changes nothing.

The attributes' parsed values do not control click opt-in. Bare, empty, or
invalid `selected` and `selectable` attributes still opt into handling as
defined by [Configuration](configuration.md#attribute-presence).

Each click reads current attribute presence. Adding either attribute to an
already initialized marked instance can opt it into clicks, but save-once
configuration means the new text is not parsed. A newly added `selected` value
has no contributions, and a newly added `selectable` value does not replace the
saved query or its default. Removing one attribute removes only that opt-in;
the other may still opt the instance in. Presence changes never rewrite saved
configuration.

An opted-in click is accepted only while `selectable` is true and both `freeze`
and `select` are false. A rejected click leaves `selected` unchanged and does
not fall through to an ancestor. `hide` is not a separate click constraint;
the native `hidden` attribute prevents ordinary user interaction while it is
present.

WIC ignores clicks until the first reactive pass is complete and the initial
state-log baseline exists. Initialization details belong to
[Initial state and interaction readiness](#initial-state-and-interaction-readiness).

## Selection and instance states

Every expanded instance has five live Boolean states. `selectable`, `freeze`,
`hide`, and `select` continuously reflect their corresponding saved query
results. `selected` is mutable state reconciled from those results, its initial
class, and accepted clicks. Dependency changes reevaluate query states even
while the instance is frozen.

The default query-state values are:

| State | Value without a saved expression |
| --- | --- |
| `selectable` | `true` |
| `freeze` | `false` |
| `hide` | `false` |
| `select` | `false` |

An absent attribute and a present attribute with no surviving expression use
the same state default. Presence remains distinct because `selectable` can opt
an instance into clicks and normalization preserves supplied attributes.

Whenever relevant input changes, reconcile selection in this order:

```text
if freeze:
	keep selected unchanged
else if select:
	selected = true
else if not selectable:
	selected = false
else if an accepted click occurred:
	selected = not selected
else:
	keep selected unchanged
```

`freeze` therefore takes precedence over every selected-state update. While it
is true, clicks and changes to `select` or `selectable` cannot change
`selected`. When it becomes false, reconcile once from the current query-state
values; transitions that occurred while frozen are not queued or replayed.

State has these DOM and counter effects:

- `selected` exactly controls the `selected` class. Selecting activates the
  instance's effective counter contributions; deselecting removes its latest
  evaluated contributions.
- `freeze` exactly controls the `frozen` class. It does not pause query
  evaluation or live contribution arithmetic.
- `hide` exactly controls the native `hidden` attribute and has no state class.
  WIC owns that attribute on initialized instances: true adds it and false
  removes it, including an authored initial value. Hiding never changes
  `selected`.
- While not frozen, `select` exactly controls the `forceSelected` class. While
  frozen, WIC leaves that class unchanged even if `select` changes. Unfreezing
  synchronizes it to the current `select` value.
- A true `select` state forces `selected` only while not frozen. A false
  `select` state does not by itself deselect an instance.
- A false `selectable` state deselects the instance only while not frozen. A
  true `selectable` state does not by itself select it.

WIC owns membership in the `selected`, `frozen`, and `forceSelected` state
classes while preserving every unrelated class. The designer supplies their
visual presentation.

Consequently, raw `select` and the `forceSelected` class may intentionally
differ while frozen. A hidden or frozen selected instance remains selected and
continues contributing. Its contribution expressions remain live.

The `selected` and `selectable` attributes control click opt-in, but neither is
a prerequisite for live selected state. An initial `selected` class or a true
`select` query may select an instance without either attribute. Such an
instance contributes nothing unless it has a saved contribution recipe from
its template or instance configuration.

State-reading actions observe the target's live state without changing it:

- `${selected:selector}` reads `selected`;
- `${selectable:selector}` reads `selectable`;
- `${frozen:selector}` reads `freeze`;
- `${hidden:selector}` reads `hide`; and
- `${select:selector}` reads `select`.

Selectors are bound during initialization according to
[Copying](copying.md#common-target-selection). Any query or contribution
condition may read these states from any expanded instance in the document.
Ordinary elements and `wic-copy` are not state targets.

## Initial state and interaction readiness

The first reactive pass performs these steps before WIC accepts clicks:

1. Create the live query, selected, contribution, and counter computations from
   saved resolved configuration.
2. Initialize `selected` from the instance's existing `selected` class.
3. Evaluate the four query states and reconcile `selected` using the defined
   precedence above.
4. Reflect state into `selected`, `frozen`, and `forceSelected` classes and the
   native `hidden` attribute. If initial `freeze` is true, preserve the existing
   `forceSelected` class; otherwise synchronize it to `select`.
5. Record the five resulting values as the state-log baseline without logging
   an initial snapshot.
6. Activate click handling.

This is the first complete Solid propagation pass, not a guarantee that a live
state feedback cycle has converged. A cycle may continue changing states after
the baseline is recorded.

## State transition logging and feedback

After the initial baseline, write every Solid-observed Boolean transition of
`selectable`, `freeze`, `hide`, `select`, or `selected` to the browser console.
Each log identifies the instance by its final ID and element reference, names
the state, and includes its previous and new values. Recalculation that
produces the same value is not a transition and produces no log. State-class
or native-attribute writes are reflections, not additional state transitions.

Solid owns batching and propagation. The logging contract therefore covers
each committed transition observable by WIC, not intermediate writes that Solid
coalesces. Log order follows Solid's propagation order. Reactive computations
should have descriptive WIC, instance, and state names so Solid development
diagnostics can identify repeatedly running nodes.

Live state feedback cycles are permitted. WIC does not reject, stabilize, roll
back, or guarantee convergence for them. A cycle may settle, keep changing, or
cause Solid to diagnose or halt reactive propagation. Every observable state
transition after the baseline is still logged; repeated logs are the designer's
indication that the authored state graph is not settling. This policy does not
relax the separate rejection of structural copy cycles or numeric contribution
cycles.

## Counters and live contributions

A counter is the sum of the latest effective contribution from every selected
instance for that resolved label. A referenced counter with no contributions
has value zero.

Contribution arithmetic remains live while its instance is selected. If an
instance contributes `wood += bonus * 2` and `bonus` changes from `3` to `4`,
the instance's wood contribution changes from `6` to `8`. WIC changes the
global total by the difference, not by adding the complete new value again.

Deselecting the instance removes its latest amount. Selecting it evaluates its
candidate amounts from the current dependency snapshot.

Changes propagate through acyclic contribution dependencies and then through
queries that read affected counters. Evaluation order follows the resolved
dependency graph rather than DOM order.

## Query evaluation snapshots

Every occurrence of a counter in one query evaluation reads the same snapshot,
including repeated references and references on both sides of a comparison.

### `selectable`

Before evaluating whether an instance may become selected, compute all of its
hypothetical live contributions in dependency order. Each affected counter uses:

```text
prospective total = current total - current own contribution + candidate own contribution
```

The current own contribution is zero when unselected. This counts the candidate
exactly once whether the instance is currently selected or not. The computation
does not mutate counters or state.

All counter references and contribution conditions used by this `selectable`
evaluation read the same prospective snapshot. This prevents approval based on
values that would immediately change when selection activates the candidate.

### `freeze`, `hide`, and `select`

These queries retain the existing planned context: their counter snapshot uses
the current total plus the evaluated instance contribution. Every reference in
one evaluation uses that same attribute-specific snapshot.

Copied query expressions evaluate in the receiving instance and attribute
context. Copying a source expression does not read the source's query result.

## Conditional contribution evaluation

Syntax and static recovery belong to
[Expressions](expressions.md#first-match-conditional-values).

For an ordinary conditional chain, test conditions in order and evaluate only
the value belonging to the first true condition. Use the mandatory fallback if
none is true.

For `sumif(...)`, all conditions read one snapshot. Evaluate and sum the value
for every true condition. Use the fallback only when no condition is true; a
matching sum of zero remains zero.

Although inactive values are not evaluated at runtime, static dependency
validation includes every condition, value branch, and fallback because a later
state change may activate any of them.

## Counter dependency validation

All numeric contribution cycles are prohibited. WIC does not iterate a cyclic
system to see whether it happens to stabilize for current inputs.

**Current predecessor:** [src/logic.ts](../../src/logic.ts),
`validateCounterDependencies()`, checks the legacy number-or-counter-reference
format. The final validator must operate on complete typed contribution trees.

Build the dependency graph after:

1. template/instance and copy precedence chooses effective contributions;
2. structural copies are expanded;
3. dynamic counter identities are resolved; and
4. every contribution expression has a typed tree.

Every counter read in arithmetic, conditions, ordinary conditional branches,
and `sumif` branches creates a dependency, including currently inactive paths.
All expanded instances participate regardless of current selection state.

Only reads reachable from effective `selected` contribution expressions create
counter-to-counter dependency edges. Reads in standalone `selectable`,
`freeze`, `hide`, or `select` queries subscribe those queries to counter changes
but do not determine a counter value. A query expression copied into a
contribution condition is part of that contribution and does create its
corresponding edges.

An unused `wic-copy` recipe does not participate merely because it exists. Its
dependencies matter only after a consumer copies the recipe. A consumer's
failure never mutates the source or another consumer.

Determine all cycles before rejecting entries. Reject each effective
contribution entry that participates in a cycle, including direct
self-dependency, and preserve numeric or reference expressions outside cycles.
A dependency merely leading into or out of a cycle remains valid when its own
entry is not cyclic.

Diagnostics retain the original declaration source and identify the consuming
instance. Cycle rejection preserves the instance's `selected` attribute and
click eligibility even if no contribution survives.

Structural query or contribution copy cycles are a separate earlier check
owned by [Copying](copying.md#structural-copy-cycles).

## Instance state reset

**Status:** Planned. No public trigger or syntax is defined.

A future user-triggered reset restores every expanded instance to an initial
state snapshot within the existing page-lifetime runtime. The snapshot is
separate from immutable parsed configuration.

Reset must:

- preserve the Solid ownership root, expanded DOM, and document listener;
- reuse saved resolved configurations without rereading attributes, resolving
  selectors, or expanding copies again;
- restore instance state in place; and
- finish with counter totals, contributions, query results, state classes, and
  the native `hidden` attribute consistent with the restored state.

## Open reactivity decisions

- Define the reset trigger.
- Define exactly which mutable state is captured and when the initial snapshot
  is taken relative to first reactive evaluation.
- Define how reset restores the held `selected` and `forceSelected` reflections
  when `freeze` is true.
