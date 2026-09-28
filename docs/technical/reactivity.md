# Reactive runtime design

This page owns click-handler integration, live-state separation, and scheduling
constraints. Behavioral owners define [state and selection](../behavior/state.md)
and [contributions](../behavior/contributions.md).

## State status

| Subfeature | Status |
| --- | --- |
| Document click listener and selected-class toggling | Implemented; E2E verified |
| Marked-instance lookup with either click opt-in attribute | Planned; current handler accepts broader elements |
| Five live states, defaults, selection priority, and query evaluation | Planned |
| State-driven classes and native hiding | Planned |
| Counter evaluation and prospective dependency ordering | Planned |
| Bounded propagation with browser yielding | Planned |
| Instance state reset | Planned; trigger and snapshot open |

## Contribution status

| Subfeature | Status |
| --- | --- |
| Contribution text and arithmetic values | Planned |
| Live totals and contribution deltas | Planned |
| First-match conditions and `sumif` | Planned |
| Prospective dependency-ordered evaluation | Planned |

**Sources:** [src/selection.ts](../../src/selection.ts), `handleSelectionClick()`;
[src/index.ts](../../src/index.ts), `start()`;
[src/logic.ts](../../src/logic.ts), `resolveSelected()` and
`validateCounterDependencies()` for current configuration plumbing.
No state/counter evaluator, conditional evaluator, or reset implementation exists.

## Current click handler

`handleSelectionClick(event: MouseEvent): void` ignores a non-`Element` target,
then uses `event.target.closest('[selected]')` and toggles that element's
`selected` class. The document listener is installed by
[startup](runtime.md#startup-and-ownership).

The current handler accepts ordinary and undeclared elements with `selected`,
including later insertions, and does not consult configuration or query state.
It does not yet implement [marked-instance traversal](../behavior/state.md#click-selection)
or `selectable` opt-in. [tests/e2e/selection.spec.ts](../../tests/e2e/selection.spec.ts)
records this existing behavior. Its passing status does not establish the
planned selection contract.

The handler signature remains the selection entry point. The planned
[DOM marker](templates.md#instance-marker) supports eligible-instance traversal
without another instance tree.

## Runtime state and evaluation

Keep mutable instance state separate from the
[saved configuration forms](initialization.md#saved-forms). Solid 2 supplies
internal reactivity inside the [document ownership root](runtime.md#startup-and-ownership).
Reusable definitions hold recipes without receiving live instance state.

The behavioral specification owns [selection priority](../behavior/state.md#state-constraints),
[counter deltas](../behavior/contributions.md#live-amounts-and-counters),
[evaluation contexts](../behavior/state.md#query-evaluation-contexts), and
[prospective dependency ordering](../behavior/state.md#prospective-selection).
Evaluator interfaces and dependency storage beyond these constraints remain
implementation work. State reads during previews are an
[unresolved behavioral choice](../behavior/open-decisions.md#prospective-state-actions).

## Propagation and reset

Implement the [propagation contract](../behavior/state.md#reactive-propagation)
with bounded batches that yield to the browser and resume pending work.
Batch budgets and the yielding mechanism are internal choices, with no
additional designer-authored configuration format. Initial configuration
completion and listener registration must not wait for convergence.

Instrumentation uses the [diagnostic contracts](../behavior/diagnostics.md#state-transition-logging)
for committed transitions and prolonged activity; observation budgets belong
to [diagnostic implementation](validation.md#diagnostic-provenance).

Store a reset baseline separately from mutable state and configuration.
Implement [reset](../behavior/state.md#reset) within the existing Solid root.
Snapshot contents, trigger, and capture timing remain
[open](../behavior/open-decisions.md#reset); no API is chosen here.
