# Instance state and selection

This page owns click behavior, live states, DOM reflection, query evaluation
contexts, prospective selection, reactive propagation, and reset.
[Configuration](configuration.md) owns attribute presence,
[expressions](expressions.md) owns query operators, and
[contributions](contributions.md) owns live amounts and counter updates.

## Click selection

From the clicked element, find the closest expanded instance with
[click opt-in](configuration.md#attributes-and-presence). Only that instance is
affected, subject to the [state constraints](#state-constraints). Continue past
elements without opt-in to find an eligible ancestor.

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
either attribute. [Automatic expansion](runtime.md#later-insertions) is separate.
The `selected` class represents selection; the attribute configures it.
Designers supply the class's appearance.

## State constraints

Each instance has five live Boolean states. The `selectable`, `hide`, `freeze`,
and `select` states reflect their corresponding effective queries; `selected`
holds actual selection.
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

`hide` has no effect on selection. Counter participation and live amounts
follow the [contribution rules](contributions.md#live-amounts-and-counters).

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

WIC owns the native `hidden` attribute on instances: `hide=false` removes it
even if it was supplied by the designer or template.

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

Copied queries follow the [receiving-context rule](copying.md#sources-and-receiving-context).
State actions retain their [read semantics](expressions.md#state-actions).
The precise state values visible inside previews are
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
changes. Its diagnostics follow [transition logging](diagnostics.md#state-transition-logging).

## Reactive propagation

Counter and state changes reevaluate dependent expressions and propagate
their actual value changes. General state-feedback cycle validation is
[deferred](cycles.md#state-feedback-cycles). Such feedback may continue without
reaching a stable state; the runtime does not promise convergence or force a
stable result. Structural rejection follows the separate [cycle rules](cycles.md).

Live propagation must periodically yield to the browser and resume pending
updates so a non-settling cascade does not prevent interaction or inspection
of the page and console. Batching mechanisms and budgets belong to the
[technical scheduling design](../technical/reactivity.md#propagation-and-reset).

[State-transition logs](diagnostics.md#state-transition-logging) expose actual
changes. [Prolonged-update warnings](diagnostics.md#prolonged-updates) help the
designer notice continuing updates without claiming a cycle has been proved.

## Reset

The user-triggered reset restores all instances to their initial state within
the existing page-lifetime runtime. Interactions change live state while that
initial baseline remains the same for every reset.

Reset restores state in place, preserving expanded DOM, runtime ownership,
and click handling. Reuse initialized expressions and bindings without
rereading attributes or resolving copies again. Counters, query results, and
[DOM reflections](#dom-reflection), including any retained `.forceSelected`
presence, must be consistent with restored state on completion.

The trigger, snapshot contents, and capture timing relative to initial reactive
evaluation are [open](open-decisions.md#reset). No reset API or declarative
reset syntax is specified.
