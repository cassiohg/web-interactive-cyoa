# State and reactivity

This file owns click selection, instance states, live counter totals, expression
evaluation snapshots, numeric dependency validation, and state reset.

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
when its resulting DOM element currently has `selected`.

From an `Element` event target, click handling finds the closest ancestor that
has both the instance marker and `selected`. Only that instance handles the
click. Consequently:

- ordinary and undeclared elements with `selected` are skipped;
- `wic-copy` is never eligible;
- content inside an eligible instance selects that instance;
- a closer eligible nested instance prevents its eligible ancestor from also
  handling the click;
- an unselected nested instance does not block an eligible ancestor search; and
- a non-`Element` target or click without a match changes nothing.

The attribute's parsed value does not control click eligibility. Bare, empty,
or invalid `selected` remains a cost-free click opt-in as defined by
[Configuration](configuration.md#attribute-presence).

Each click reads current attribute presence. Adding `selected` to an already
initialized marked instance can make it clickable, but save-once configuration
means the new text is not parsed; it has no contributions. Removing the
attribute prevents later click toggles without rewriting the saved configuration.

Existing `selected` classes survive initialization. Subject to the constraints
below, a click toggles that class and preserves all unrelated classes. WIC
supplies state classes; the designer supplies their visual presentation.

When reactive evaluation starts, an existing `selected` class initializes that
instance's live selected state. It activates any saved contributions, is visible
to `${selected:selector}`, and is the state a later click attempts to remove.
An initially selected instance without saved contributions is still selected
but contributes nothing. Reset snapshot timing relative to the first constraint
evaluation remains open.

## Selection and instance states

An instance may be selected, locked, hidden, and subject to a forced-selection
query. Query and state changes trigger reevaluation of dependents.

Planned state behavior is:

- Selecting an instance activates its effective counter contributions.
- Deselecting it removes its latest evaluated contributions.
- `selectable` controls whether a user selection is accepted.
- If a selected instance's `selectable` query becomes false, WIC deselects it.
- A true `lock` query applies the `locked` class and blocks click selection.
- If a selected instance becomes locked, WIC deselects it first.
- A true `hide` query applies the `hidden` class and prevents the instance from
  remaining selected.
- If a selected instance becomes hidden, WIC deselects it first.
- A true `select` query forces selection. A click cannot deselect the instance
  until that query becomes false.

Without a saved `selectable` query, the attribute imposes no selection
restriction. Without a saved `lock`, `hide`, or `select` query, that attribute
does not produce its corresponding state.

The `selected` attribute controls click opt-in and contribution declaration; it
is not a prerequisite for live selected state. An initial `selected` class or a
true `select` query may select an instance without that attribute. Such an
instance contributes nothing unless it has a saved contribution recipe from
its template/instance configuration.

State-reading actions observe the target's live state without changing it:

- `${selected:selector}` includes selection caused by `select`;
- `${locked:selector}` reads locked state; and
- `${hidden:selector}` reads hidden state.

Selectors are bound during initialization according to
[Copying](copying.md#common-target-selection).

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

### `lock`, `hide`, and `select`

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
counter-to-counter dependency edges. Reads in standalone `selectable`, `lock`,
`hide`, or `select` queries subscribe those queries to counter changes but do
not determine a counter value. A query expression copied into a contribution
condition is part of that contribution and does create its corresponding edges.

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
- finish with counter totals, contributions, query results, and state classes
  consistent with the restored state.

## Open reactivity decisions

- Define the reset trigger.
- Define exactly which mutable state is captured and when the initial snapshot
  is taken relative to first reactive evaluation.
- Define deterministic resolution when forced selection and lock or hide become
  true in a conflicting feedback chain.
- Define how general live state-query feedback cycles are detected or resolved;
  counter and structural-copy cycle rejection do not cover them.
