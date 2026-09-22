# Instance state and selection

This page owns click behavior, state constraints, query evaluation contexts,
prospective selection, and reset. [Configuration](configuration.md) owns
attribute presence, [expressions](expressions.md) owns query operators, and
[contributions](contributions.md) owns live amounts and counter updates.

## Feature status

| Subfeature | Status |
| --- | --- |
| Document click listener and selected-class toggling | Implemented; existing E2E verified |
| Marked-instance-only click lookup | Planned; current handler accepts broader elements |
| Constraints, state actions, and query evaluation | Planned |
| Counter evaluation and prospective dependency ordering | Planned |
| Instance state reset | Planned; trigger and snapshot open |

Inspect [src/selection.ts](../../src/selection.ts), `handleSelectionClick()`, and
[src/index.ts](../../src/index.ts), `start()`. The present handler only toggles a
class. [tests/e2e/selection.spec.ts](../../tests/e2e/selection.spec.ts) records
existing behavior; its broad element eligibility is not the target contract.
No state/counter evaluator or reset implementation exists.

## Click selection

One document listener handles bubbled clicks. From the clicked element, find
the closest WIC-marked instance with a present `selected` attribute. Only that
instance is affected. Ordinary elements and `wic-copy` are ineligible even
with `selected`; continue past them to an eligible ancestor. A DOM marker is
sufficient and does not require a second instance tree.

- Clicking an eligible nested instance affects it without toggling an
  eligible ancestor. A nested instance without `selected` does not block lookup.
- A click with no eligible instance, or a non-`Element` event target, changes
  no selection.
- Preserve initial `selected` classes and unrelated classes. An initially
  selected instance can be deselected by a click subject to reactive rules.
- Read current DOM ancestry and attribute presence on each click. Adding or
  removing `selected` on an already marked instance affects eligibility, but
  does not reparse its saved contributions.

An unexpanded later element does not become an instance simply by carrying
`selected`. [Automatic expansion](architecture.md#later-insertions) is separate.
Templates may supply the opt-in; bare, empty, and invalid contents follow the
same [presence rules](configuration.md#attributes-and-presence).

The `selected` class represents selection; the attribute configures it.
Designers supply the class's appearance. The public handler's existing
signature is `handleSelectionClick(event: MouseEvent): void`; the final
implementation must enforce the eligible-instance and state rules here.

## State constraints

Selected instances supply their effective contributions; deselection removes
their latest amounts. Counter changes reevaluate dependent queries, including
changes propagated through contribution references. Selected, hidden, and
locked state changes reevaluate queries reading those states.

| Query/state | Required behavior |
| --- | --- |
| `selectable` | Constrain selection using a hypothetical selected calculation; automatically deselect if it becomes false while selected |
| `lock` / locked | Apply `locked` class; prevent click selection; deselect a selected instance first when it becomes locked |
| `hide` / hidden | Apply `hidden` class; the instance cannot remain selected; deselect it first when it becomes hidden |
| `select` | Force selection while true; clicks cannot deselect until it becomes false |

State actions observe these states, including selection forced by `select`.
Absent queries provide no expression; omission is not a Boolean result.
`selectable` is the general counter-limit mechanism; do not add a separate
limit format unless queries prove insufficient.

The interaction of simultaneous forced selection and incompatible constraints,
and general feedback among state queries, needs the
[open state policy](open-decisions.md#state-feedback). Do not infer a conflict
priority from the table order.

## Query evaluation contexts

Evaluate all occurrences of a counter consistently in the query's context,
including repeated references and both comparison sides.

- `selectable` uses [prospective selection](#prospective-selection).
- For `lock`, `hide`, and `select`, retain the existing planned counter rule:
  current counter total plus the evaluated instance contribution. This is not
  the `selectable` subtraction-and-replacement formula.
- Ordinary live contribution conditions read actual current totals.

Copied query syntax uses the receiving query/condition's context, not the
source's evaluation context. Reading a state action instead reads the state of
its bound target. The precise state values visible inside previews remain
[undecided](open-decisions.md#prospective-state-actions).

## Prospective selection

Before `selectable`, calculate the hypothetical selected configuration in
dependency order, including live arithmetic and conditional contributions.
Then evaluate the query against the resulting totals without changing actual
selection or counters. Count the candidate's contribution exactly once:

```text
prospective total = current total - current contribution + candidate contribution
```

The current contribution is zero when unselected. The candidate amount comes
from its formula in the hypothetical context, not a cached amount calculated
against previous actual totals. Dependent contributions must see the resulting
hypothetical counter values consistently.

With actual gold 3 and candidate declarations
`gold += 2; wood += gold >= 5 ? 10 : 1`, prospective gold is 5 and prospective
wood contribution is 10. Computing wood as 1 from old gold would be incorrect.

For a fixed contribution of 4 and actual gold 6 while unselected, compare
against 10. Once selected with actual gold 10, still compare against 10. The
formula prevents double counting while dependency ordering handles amounts
that themselves change during the preview.

## Reset

A future user-triggered reset restores all instances to saved initial state
within the existing page-lifetime runtime. Save each initial state snapshot
separately from validated configuration. Interactions change live state while
that snapshot remains the baseline for every reset.

Reset restores state in place, preserving expanded DOM, Solid ownership, and
the document click listener. Reuse saved expressions and bindings without
rereading attributes or resolving copies again. Counters, query results, and
state classes must be consistent with restored state on completion.

The trigger, snapshot contents, and capture timing relative to initial reactive
evaluation are [open](open-decisions.md#reset). No reset API or declarative
reset syntax has been chosen.
