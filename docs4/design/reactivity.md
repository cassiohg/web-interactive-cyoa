# State and reactivity

This file owns click selection, instance states, state-change logging, live
counter totals, expression evaluation snapshots, numeric dependency validation,
and state reset.

**Dependencies:** [Configuration](configuration.md) supplies resolved saved
behavior. [Expressions](expressions.md) supplies typed trees.
[Copying](copying.md) resolves reusable expressions before runtime.
[Architecture](architecture.md) owns page-lifetime Solid ownership.

## Feature status

| Subfeature | Status |
| --- | --- |
| One document click listener and class toggling | Implemented foundation |
| Expanded-instance-only click eligibility from either opt-in attribute | Planned change |
| Selection constraints and instance states | Planned |
| Live state-change logging | Planned |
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
has the instance marker and either opt-in attribute. Only that instance handles
the click. Consequently:

- ordinary and undeclared elements with either attribute are skipped;
- `wic-copy` is never eligible;
- content inside an eligible instance directs the click to that instance;
- a closer eligible nested instance prevents its eligible ancestor from also
  handling the click, even if its current state blocks toggling;
- a nested instance without either opt-in attribute does not block an eligible
  ancestor search; and
- a non-`Element` target or click without a match changes nothing.

The presence of either attribute opts into clicking regardless of whether its
text yields a saved value. Bare, empty, or invalid `selected` or `selectable`
still opts in as defined by [Configuration](configuration.md#attribute-presence).
The live state constraints below decide whether a matched click can toggle.

An opted-in click toggles `selected` only while `selectable` is true and both
`freeze` and `select` are false. A blocked click leaves `selected` unchanged and
does not fall through to an eligible ancestor. `hide` does not add a selection
constraint; the native `hidden` attribute prevents ordinary user interaction
while present.

Each click reads current attribute presence. Adding either attribute to an
already initialized marked instance can opt it into clicking, but save-once
configuration means the new text is not parsed and cannot add a query or
contributions. Removing one attribute prevents later click toggles only when
the other is also absent. These presence changes do not rewrite saved behavior.

WIC accepts clicks only after the first reactive evaluation has applied the
initial state rules. [Initial state and interaction readiness](#initial-state-and-interaction-readiness)
defines this boundary.

Subject to the state constraints below, a click toggles the selected state. The
`selected` class follows that state; WIC preserves unrelated classes. The
designer supplies the visual presentation of state classes.

When reactive evaluation starts, an existing `selected` class initializes that
instance's live selected state. It activates any saved contributions, is visible
to `${selected:selector}`, and is the state a later click attempts to remove.
An initially selected instance without saved contributions is still selected
but contributes nothing. An existing `forceSelected` class is preserved if the
instance starts frozen; otherwise the first unfrozen evaluation reconciles it
with the `select` state. Reset snapshot timing relative to the first constraint
evaluation remains open.

## Selection and instance states

Every instance stores the current Boolean results of its `selectable`, `freeze`,
`hide`, and `select` queries as separate live states, plus a mutable `selected`
state. Saved expressions are evaluated again when their live dependencies
change. Without a surviving query, `selectable` defaults to true and `freeze`,
`hide`, and `select` default to false. Query-state changes trigger reevaluation
of dependents.

The selection and class rules apply in this priority order:

1. While `freeze` is true, user clicks cannot toggle selection. Keep both the
   current `selected` value and current presence of `forceSelected`, even if
   `selectable` or `select` changes. Apply the other rules when `freeze` becomes
   false.
2. Otherwise, while `select` is true, set `selected` to true and add
   `forceSelected`. This overrides `selectable=false`, and clicks cannot
   deselect the instance.
3. Otherwise, remove `forceSelected`. If `selectable` is false, set `selected`
   to false and block clicks. If `selectable` is true, preserve `selected` until
   a permitted click toggles it.

The `frozen` class is present exactly while `freeze` is true. The `selected`
class is present exactly while `selected` is true. WIC leaves unrelated classes
alone. When `select` becomes false, it does not itself deselect the instance;
the `selectable` rule or a later click may do so.

The `hide` state independently controls the native `hidden` attribute: it is
present exactly while `hide` is true. WIC removes an authored `hidden`
attribute from an expanded instance when `hide` is false. There is no class for
`hide`, and hiding does not change selection. A selected hidden instance keeps
its active counter contributions. Hiding also does not stop its query states
from updating.

Selecting an instance activates its effective counter contributions;
deselecting removes its latest evaluated contributions. Holding `selected`
under `freeze` does not stop an active contribution's numeric value from
reacting to its dependencies.

Neither opt-in attribute is a prerequisite for live selected state. An initial
`selected` class or a true `select` query can select an instance without them.
Such an instance contributes nothing unless it has a saved contribution recipe
from its template/instance configuration.

State-reading actions observe any bound expanded instance's stored current
`selectable`, `freeze`, `hide`, `select`, or `selected` value. Reading a state
does not recursively evaluate its query. Selectors are bound during
initialization according to [Copying](copying.md#common-target-selection).

## Initial state and interaction readiness

Before accepting clicks, WIC creates the live computations from saved resolved
configuration. It seeds the four query states with their defaults, initializes
`selected` from the existing `selected` class, and retains the existing
`forceSelected` class until reconciliation. The initial selected value activates
its saved contributions, so `freeze`, `hide`, and `select` can read actual
counter totals in their first evaluations.

WIC then evaluates query states, applies the selection priority above, and
reflects the resulting values into `selected` and `frozen` classes and the
native `hidden` attribute. It preserves the initial `forceSelected` class if
`freeze` becomes true; otherwise it synchronizes that class to `select`. Each
committed state change after seeding is logged, including one caused by the
first query evaluation. The document click handler becomes active after this
first pass. Feedback may continue changing states afterward.

The exact timing of the future reset snapshot relative to this first pass
remains open.

## State feedback and logging

Live state reads may create feedback through other states or through counters.
WIC permits feedback that never settles. It does not reject, roll back, or
force convergence of these state cycles. The structural copy and numeric
counter cycle checks below still apply to their own graphs.

Log every committed change to an instance's `selectable`, `freeze`, `hide`,
`select`, or `selected` state in the browser console. Each log names the
instance by its final ID and element reference, the state, and its new Boolean
value. The initial seed is a baseline rather than a transition. Reevaluating a
query without a state change produces no log; class and native-attribute updates
are reflections of state and do not produce separate state logs.

Solid owns batching and propagation. The logging contract covers committed
state transitions observable by WIC, not intermediate writes that Solid
coalesces or its internal recomputations. Repeated state-change logs expose a
feedback loop to the designer without requiring WIC to count Solid updates.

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

These queries read actual current counter totals. If the instance is selected,
its current contribution is already included once; WIC does not add a
hypothetical contribution. Every counter reference in one evaluation reads the
same current snapshot.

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
counter-to-counter dependency edges. Reads in standalone `selectable`, `freeze`,
`hide`, or `select` queries subscribe those queries to counter changes but do
not determine a counter value. A query expression copied into a contribution
condition is part of that contribution and does create its corresponding edges.
State reads in contributions or queries do not create numeric dependency edges;
feedback through stored instance states follows
[State feedback and logging](#state-feedback-and-logging).

An unused `wic-copy` recipe does not participate merely because it exists. Its
dependencies matter only after a consumer copies the recipe. A consumer's
failure never mutates the source or another consumer.

Determine all cycles before rejecting entries. Reject each effective
contribution entry that participates in a cycle, including direct
self-dependency, and preserve numeric or reference expressions outside cycles.
A dependency merely leading into or out of a cycle remains valid when its own
entry is not cyclic.

Diagnostics retain the original declaration source and identify the consuming
instance. Cycle rejection preserves its opt-in attributes and click eligibility
even if no contribution survives.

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
- Define how reset restores held `selected` and `forceSelected` values when
  `freeze` is true.
