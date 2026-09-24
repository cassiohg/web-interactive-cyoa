# Instance state and selection

This page owns click behavior, live states, DOM reflection, query evaluation
contexts, prospective selection, reactive propagation, and reset.
[Configuration](configuration.md) owns attribute presence,
[expressions](expressions.md) owns query operators, and
[contributions](contributions.md) owns live amounts and counter updates.

## Feature status

| Subfeature | Status |
| --- | --- |
| Document click listener and selected-class toggling | Implemented; existing E2E verified |
| Marked-instance lookup with either click opt-in attribute | Planned; current handler accepts broader elements |
| Five live states, defaults, selection priority, and query evaluation | Planned |
| State-driven classes and native hiding | Planned |
| Counter evaluation and prospective dependency ordering | Planned |
| Bounded propagation with browser yielding | Planned |
| Instance state reset | Planned; trigger and snapshot open |

Inspect [src/selection.ts](../../src/selection.ts), `handleSelectionClick()`, and
[src/index.ts](../../src/index.ts), `start()`. The present handler only toggles a
class. [tests/e2e/selection.spec.ts](../../tests/e2e/selection.spec.ts) records
existing behavior; its broad element eligibility is not the target contract.
No state/counter evaluator or reset implementation exists.

## Click selection

One document listener handles bubbled clicks. From the clicked element, find
the closest WIC-marked instance with a present `selected` or `selectable`
attribute. Only that instance is affected, subject to the
[state constraints](#state-constraints). Ordinary elements and `wic-copy` are
ineligible even with either attribute; continue past them to an eligible
ancestor. A DOM marker is sufficient and does not require a second instance tree.

- Clicking an eligible nested instance affects it without toggling an
  eligible ancestor. A nested instance with neither opt-in attribute does not
  block lookup. A chosen instance whose state prevents toggling does not pass
  the selection action to an ancestor.
- A click with no eligible instance, or a non-`Element` event target, changes
  no selection.
- Use the initial `selected` class as the initial selection value, then apply
  the state constraints. Preserve unrelated classes. An initially selected
  instance can be deselected by a click subject to those constraints.
- Read current DOM ancestry and attribute presence on each click. Adding or
  removing either opt-in attribute on an already marked instance affects
  eligibility, but does not reparse saved queries or contributions.

An unexpanded later element does not become an instance simply by carrying
either attribute. [Automatic expansion](architecture.md#later-insertions) is separate.
Templates may supply the opt-in; bare, empty, and invalid contents follow the
same [presence rules](configuration.md#attributes-and-presence).

The `selected` class represents selection; the attribute configures it.
Designers supply the class's appearance. The public handler's existing
signature is `handleSelectionClick(event: MouseEvent): void`; the final
implementation must enforce the eligible-instance and state rules here.

## State constraints

Each instance stores five live Boolean states separately from its saved
configuration. The `selectable`, `hide`, `freeze`, and `select` states reflect
their corresponding effective queries; `selected` holds actual selection.
The `selected` attribute supplies contributions and click opt-in, not a query
for the `selected` state.

When no effective query survives merging and recovery, use these runtime
defaults:

| Query state | Default |
| --- | --- |
| `selectable` | `true` |
| `hide` | `false` |
| `freeze` | `false` |
| `select` | `false` |

These defaults do not turn absent, empty, or rejected syntax into a Boolean
expression. Attribute presence remains a separate
[configuration fact](configuration.md#attributes-and-presence).

Reevaluate each query when its counter or state inputs change, and update its
state when the result changes. All four query states keep updating while the
instance is frozen, including `freeze` itself. Each of the five states can be
read from any WIC query or contribution condition through a
[state action](expressions.md#state-actions). Such reads observe the named
state; `selectable` alone does not describe complete clickability.

Apply the following rules to `selected` in priority order:

| First matching condition | Effect on `selected` |
| --- | --- |
| `freeze=true` | Preserve its current value; ignore clicks |
| `select=true` | Set it to `true`; clicks cannot deselect |
| `selectable=false` | Set it to `false`; ignore clicks |
| Otherwise | An eligible click toggles it; otherwise preserve its current value |

Thus forced selection wins over `selectable=false` when unfrozen. Becoming
selectable does not itself select an instance. When `select` becomes false,
it releases forced selection without itself deselecting; the remaining rules
still apply. On unfreezing, apply the current query states without replaying
changes that occurred while frozen.

`hide` has no effect on selection. Hidden or frozen instances that remain
selected still participate in counters. Their contribution amounts remain
live under the [contribution rules](contributions.md#live-amounts-and-counters);
freezing selection does not freeze those amounts. Forced or frozen selections
can therefore remain selected despite a failed `selectable` counter limit.

`selectable` is the general counter-limit mechanism; do not add a separate
limit format unless queries prove insufficient.

## DOM reflection

WIC reflects committed state on each instance as follows. Designers supply
the appearance of the classes.

| DOM output | Rule |
| --- | --- |
| `.selected` | Present exactly while `selected=true` |
| `.frozen` | Present exactly while `freeze=true` |
| `hidden` attribute | Present exactly while `hide=true`; no class is associated with `hide` |
| `.forceSelected` | Follows `select` while unfrozen; preserves its existing presence while frozen |

WIC adds or removes the native `hidden` attribute. It owns that attribute on
instances: `hide=false` removes it even if it was supplied by the designer or
template. Hiding remains responsive while frozen and does not deselect.

Freezing neither adds nor removes `.forceSelected`. If the class was present,
it remains present; if absent, it remains absent, regardless of changes to
`select`. On unfreezing, synchronize its presence with the current `select`
state. Its stored presence can therefore differ from `select` while frozen;
`${select:target}` still reads the query state, not the class.

## Query evaluation contexts

Evaluate all occurrences of a counter consistently in the query's context,
including repeated references and both comparison sides.

- `selectable` uses [prospective selection](#prospective-selection).
- `freeze`, `hide`, and `select` read actual current counter totals, with no
  extra addition of the evaluated instance's contribution.
- Ordinary live contribution conditions also read actual current totals.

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

Prospective evaluation does not commit hypothetical states, counters, or DOM
changes. Only the resulting real query-state change is eligible for
[transition logging](diagnostics.md#state-transition-logging).

## Reactive propagation

Counter and state changes reevaluate dependent expressions and propagate
their actual value changes. General state-feedback cycle validation is
[deferred](cycles.md#state-feedback-cycles). Such feedback may continue without
reaching a stable state; the runtime does not promise convergence or force a
stable result. Existing copy and counter-contribution cycle rejection remains
in effect.

Process live propagation in bounded batches and yield to the browser between
batches. Resume pending work in later batches so a non-settling cascade does
not monopolize the main thread and prevent the designer from inspecting the
page or console. Batch budgets and the yielding mechanism are implementation
details, not an additional designer-authored configuration format.

[State-transition logs](diagnostics.md#state-transition-logging) expose actual
changes. [Prolonged-update warnings](diagnostics.md#prolonged-updates) help the
designer notice continuing updates without claiming a cycle has been proved.

## Reset

A future user-triggered reset restores all instances to saved initial state
within the existing page-lifetime runtime. Save each initial state snapshot
separately from validated configuration. Interactions change live state while
that snapshot remains the baseline for every reset.

Reset restores state in place, preserving expanded DOM, Solid ownership, and
the document click listener. Reuse saved expressions and bindings without
rereading attributes or resolving copies again. Counters, query results, and
[DOM reflections](#dom-reflection), including any retained `.forceSelected`
presence, must be consistent with restored state on completion.

The trigger, snapshot contents, and capture timing relative to initial reactive
evaluation are [open](open-decisions.md#reset). No reset API or declarative
reset syntax has been chosen.
