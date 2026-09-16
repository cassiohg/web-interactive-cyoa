# State and reactivity

This file owns click selection and the planned runtime use of validated logic:
instance states and reset, counters, query evaluation, and conditional contribution transformations.
See the [project overview](../design.md) for objectives and terminology.

**Dependencies:** [Logic parsing and inheritance](logic-configuration.md)
owns syntax, target validation, inherited configuration, and error recovery.
[Initialization](architecture.md#initialization-and-runtime-ownership) owns
startup and lifecycle. [Template attributes](templates.md#template-attribute-inheritance)
can provide the click-selection opt-in.

## Feature status

| Subfeature | Implementation status | Detailed definition |
| --- | --- | --- |
| Opt-in click selection | Implemented; E2E verified | [Definition](#click-selection) |
| Selection constraints and counters | Planned | [Definition](#selection-and-state) |
| Instance state reset | Planned | [Definition](#instance-state-reset) |
| Live counter references and contribution updates | Planned | [Definition](#counters-and-live-references) |
| Query evaluation | Planned | [Definition](#query-expressions) |
| State actions and inherited query evaluation | Planned | [Definition](#query-actions) |
| Conditional contribution transformations | Planned | [Definition](#conditional-contribution-transformations) |

## Click selection

**Implementation:** [src/selection.ts](../../src/selection.ts),
`handleSelectionClick()`; [src/index.ts](../../src/index.ts),
`start()` registers the document click listener.

**Verification:** [tests/e2e/selection.spec.ts](../../tests/e2e/selection.spec.ts)
covers attribute forms, initial class state, template defaults, ordinary and
undeclared elements, nearest-target behavior, and changes after startup.

An element opts into click selection with the `selected` attribute. Declare it
on a template to enable clicking for all matching instances through
[template attribute inheritance](templates.md#template-attribute-inheritance):

```html
<template id="wic-choice" selected>
	<p>Rope</p>
</template>

<wic-choice></wic-choice>
<wic-choice></wic-choice>
```

Both instances receive `selected` during expansion. Clicking either toggles
that instance's `selected` class independently; the attribute does not need to
be repeated on each instance. Designers can also declare it directly on an
instance, for example when its template supplies no click opt-in.

Attribute presence on the resulting DOM element enables the behavior,
regardless of whether the attribute was authored on the template or instance.
Its optional JSON counter contributions, empty forms, and validation belong to
[Counter contributions](logic-configuration.md#counter-contributions).

Selection follows these rules:

- One document listener handles clicks that bubble to it. From the clicked
  element, `closest('[selected]')` checks that element and then its ancestors.
  Only the nearest match has its `selected` class toggled.
- Any element with a `selected` attribute is eligible, including ordinary elements and
  undeclared custom elements. Template discovery and expansion are not required
  for this class toggle.
- Clicking content inside a clickable element toggles that element,
  unless a closer element also carries `selected`.
- A clickable nested element handles selection within its content without
  toggling a clickable ancestor. A nested instance without `selected` does
  not block the search: its clicks can toggle the nearest ancestor with that attribute.
- A click with no matching element, or whose event target is not an `Element`,
  changes no selection.
- Existing `selected` classes are preserved at initialization. Clicking an
  initially selected target removes the class. Other classes are preserved.
- Each click reads the current DOM and attribute presence. Adding or removing
  `selected`, or inserting an eligible element later, affects subsequent clicks
  through the existing listener. This does not expand newly inserted instances;
  automatic expansion is a separate [planned feature](architecture.md#dynamic-instance-insertion).
  Counter contributions continue to use their
  [saved configuration](logic-configuration.md#initial-configuration-reuse).

Click eligibility does not change which elements count as WIC instances for
[logic declarations and state-action targets](logic-configuration.md#query-actions).

The library supplies the class; the designer supplies its appearance.

The HTML `selected` attribute enables click handling. The planned
`data-logic.selectable` query will constrain whether selection is allowed.
Query evaluation, counters, and locked or hidden state constraints are
still planned and do not affect these clicks yet.

## Planned declarative reactivity

This section specifies runtime evaluation, which remains planned. Declaration
and action parsing, explicit inheritance, and configuration caching are
implemented as described in
[Logic attributes and inheritance](logic-configuration.md#logic-attributes-and-inheritance).

### Selection and state

**Implementation:** Not implemented beyond [click selection](#click-selection).
The existing [handleSelectionClick()](../../src/selection.ts) toggles a class;
it does not evaluate queries, update counters, or enforce reactive states.

Click opt-in and class toggling are implemented in [Click selection](#click-selection).
The following behavior remains planned:

- A selected instance adds its effective counter contributions to the
  corresponding counters.
- Deselecting it removes those contributions.
- Changes to counters reevaluate queries that depend on those
  counters, including changes propagated through live counter references.
- Changes to an instance's selected, hidden, or locked state
  reevaluate queries that read that state through an action.
- A `selectable` query evaluates counters as if its instance were selected,
  counting its contribution once, as described in
  [Query expressions](#query-expressions).
- If an already selected instance's `selectable` query becomes false, it is
  automatically deselected.
- A locked instance has the `locked` class and cannot be selected by a click.
- A hidden instance has the `hidden` class and cannot remain selected.
- If a selected instance becomes locked or hidden, it is deselected first.
- A `select` query forces selection while true. The instance cannot be
  deselected by a click until the query becomes false.

The `selectable` query is the planned general mechanism for counter limits. A
separate limit format should not be added unless the query mechanism proves
insufficient.

### Instance state reset

**Implementation:** Not implemented. [src/logic.ts](../../src/logic.ts),
`initializeLogic()` and `initialConfigurations`, currently save validated logic
configuration. They do not capture mutable instance state or implement reset.

A future user-triggered reset restores all WIC instances to their saved initial
state within the existing [page-lifetime runtime](architecture.md#initialization-and-runtime-ownership).
The runtime records an initial state snapshot for each instance separately from
its validated logic configuration. Later interactions change live state while
the saved initial snapshot remains the baseline for every reset.

Reset restores instance state in place, preserving the Solid ownership root,
expanded DOM, and document click listener. It reuses the
[initial logic configuration](logic-configuration.md#initial-configuration-reuse)
without rereading attributes or resolving inheritance again. Counters,
dependent query results, and state classes must be consistent with the restored
state when reset completes.

The reset trigger, exact snapshot contents, and capture timing are
[open design decisions](#open-design-decisions). No reset API or declarative
syntax is defined yet.

### Counters and live references

**Implementation:** Not implemented. [src/logic.ts](../../src/logic.ts),
`initializeLogic()` preserves declarations for future evaluation; it does not
maintain counter values or propagate reference changes.

Effective counter contributions are produced by
[counter contribution parsing and merging](logic-configuration.md#counter-contributions).
Their numeric values and references supply the contributions described here.

A referenced counter that does not exist contributes zero.

Counter references stay live while an instance is selected. For example, with
`selected='{"gold":"bonus"}'`, the instance's `gold` contribution follows
the current value of the `bonus` counter. If `bonus` changes from 3 to 5, that
instance's contribution to `gold` changes from 3 to 5, increasing the `gold`
counter by 2. Changes propagate through further counter references and dependent queries.
Deselecting the instance removes its latest contribution.

References must satisfy the implemented
[counter dependency validation](logic-configuration.md#counter-dependency-validation)
contract, including dependencies across instances.

### Query expressions

**Implementation:** Not implemented. [src/queries.ts](../../src/queries.ts),
`parseQueryValue()` validates shapes without calculating Boolean results or
counters.

Accepted expression shapes belong to
[logic configuration](logic-configuration.md#query-expressions). The following
rules define their planned evaluation.

Planned Boolean operators are `and`, `or`, `not`, `!and`, `and!`, `!or`, and
`or!`:

- `!and` negates the result of `and`.
- `and!` negates every operand before applying `and`.
- `!or` negates the result of `or`.
- `or!` negates every operand before applying `or`.
- `not` reads its first expression operand; later operands are ignored.

Planned counter-inequality names are `lt`, `gt`, `lte`, `gte`, `eq`, and `neq`.
The operand may be a static number or the current value of another counter.

For `selectable`, each compared counter is evaluated as if the instance
were selected. Its contribution is counted exactly once, including when the
instance is already selected:

```text
prospective counter value = current counter value - current contribution + candidate contribution
```

The current contribution is the value this instance already contributes to the
counter, or zero when unselected. The candidate contribution is its
effective value when selected. This calculation does not change selection or
counter values. For example, an unselected instance contributing 4 to a `gold`
counter whose value is 6 is checked against 10. Once selected, the counter
value of 10 is still checked against 10.

For `lock`, `hide`, and `select`, comparisons retain the
planned rule of using the current counter value plus the evaluated
instance contribution.

Multiple entries in one counter-comparison object combine with OR: any
comparison may pass. For example, `{"gold":["lte",10],"weight":["lt",5]}`
passes when either comparison passes. An object with no valid comparisons
logs an error during parsing and is omitted.

The implemented [self-comparison restriction](logic-configuration.md#counter-self-comparisons)
also applies to these expressions.

### Query actions

**Implementation:** Not implemented. [src/logic.ts](../../src/logic.ts),
`resolveQueryAction()` copies inherited syntax and validates state targets;
it does not read live state or evaluate the resulting expression.

[Action syntax and target validation](logic-configuration.md#query-actions) are
implemented during configuration. The following Boolean behavior remains planned.

| Action | Target | Boolean result |
| --- | --- | --- |
| `inherit` | Ancestor WIC tag name or `#ID` | Result of the same query key's expression in the target's `data-common` |
| `selected` | Instance `#ID` | Whether the target instance is selected, including through forced selection |
| `hidden` | Instance `#ID` | Whether the target instance is hidden |
| `locked` | Instance `#ID` | Whether the target instance is locked |

State actions read the target's state without changing it. For example,
`"selected:#choice1"` returns whether `choice1` is selected, and
`"!locked:#choice1"` negates its locked state. State targets identify WIC
instances by ID and are not restricted to ancestors. A target is not a
general CSS selector. The `selected` action reads selection state whether
selection resulted from a click or a `select` query.

The inherited expression occupies the exact position of the action in the
local query. It is evaluated for the instance using that query, including
the containing query key's counter-value rules. Reading inherited logic does
not read the source instance's own state. The designer controls composition
with the surrounding Boolean operators; WIC adds no automatic `and` wrapper.
An inheritance action can also be the entire query.

The [nested inheritance example](logic-configuration.md#query-actions) passes
when either the `gold` comparison or the inherited
`selectable` expression passes, and the `wood` comparison also passes.
Replacing the inheritance action with `"!inherit:wic-day"` negates only the
inherited expression's result.

### Conditional contribution transformations

**Implementation:** Not implemented; no transformation evaluator exists in the current source.

A counter contribution may eventually have a condition-controlled transformation.
The planned operations are:

- `set`: replace the original contribution.
- `add`: add an operand to the original contribution.
- `mul`: multiply the original contribution by an operand.
- `div`: divide the original contribution by an operand.

An operand may be a static number or another counter value. Division may
round `up`, `down`, or to the `closest` value at a specified number of decimal
places. A place of zero rounds at the integer position, one at tenths, two at
hundredths, and so on.

When a transformation condition becomes false, its effect is removed. If the
instance is selected, the corresponding counter values must be adjusted
immediately.

## Open design decisions

- The final JSON shape for conditional contribution transformations.
- How the user triggers instance state reset.
- Which mutable state values are saved and restored directly, and when the
  initial snapshot is captured relative to the first reactive evaluation.
- Whether reset also covers ordinary elements with `selected` outside WIC instances.
