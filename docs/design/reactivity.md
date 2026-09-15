# State and reactivity

This file owns click selection and the planned runtime use of validated logic:
instance states and reset, label totals, query evaluation, and conditional transformations.
See the [project overview](../design.md) for objectives and terminology.

**Dependencies:** [Logic parsing and inheritance](logic-configuration.md)
owns syntax, target validation, inherited configuration, and error recovery.
[Initialization](architecture.md#initialization-and-runtime-ownership) owns
startup and lifecycle. [Template attributes](templates.md#template-attribute-inheritance)
can provide the click-selection opt-in.

## Feature status

| Subfeature | Implementation status | Detailed definition |
| --- | --- | --- |
| Opt-in click selection | Implemented; attribute refactor unverified | [Definition](#click-selection) |
| Selection constraints and label totals | Planned | [Definition](#selection-and-state) |
| Instance state reset | Planned | [Definition](#instance-state-reset) |
| Live label references and contribution updates | Planned | [Definition](#label-totals-and-live-references) |
| Query evaluation | Planned | [Definition](#query-expressions) |
| State actions and inherited query evaluation | Planned | [Definition](#query-actions) |
| Conditional label transformations | Planned | [Definition](#conditional-label-transformations) |

## Click selection

**Implementation:** [src/selection.ts](../../src/selection.ts),
`handleSelectionClick()`; [src/index.ts](../../src/index.ts),
`start()` registers the document click listener.

An element opts into click selection with the `selected` attribute. For example:

```html
<template id="wic-choice">
	<p>Rope</p>
</template>

<wic-choice selected></wic-choice>
<wic-choice></wic-choice>
```

Clicking the first instance toggles its `selected` class. In this example, the
second instance has no ancestor with a `selected` attribute, so clicking it
changes no selection. Attribute presence enables the behavior. Its optional
JSON label declarations, empty forms, and validation belong to
[Label declarations](logic-configuration.md#label-declarations).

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
- A `selected` attribute supplied by a template follows normal template
  attribute inheritance and participates in the same nearest-element lookup.
- Each click reads the current DOM and attribute presence. Adding or removing
  `selected`, or inserting an eligible element later, affects subsequent clicks
  through the existing listener. This does not expand newly inserted instances;
  automatic expansion is a separate [planned feature](architecture.md#dynamic-instance-insertion).
  Label declarations continue to use their
  [saved configuration](logic-configuration.md#initial-configuration-reuse).

Click eligibility does not change which elements count as WIC instances for
[logic declarations and state-action targets](logic-configuration.md#query-actions).

The library supplies the class; the designer supplies its appearance.

The HTML `selected` attribute enables click handling. The planned
`data-logic.selectable` query will constrain whether selection is allowed.
Query evaluation, label totals, and locked or hidden state constraints are
still planned and do not affect these clicks yet.

## Planned declarative reactivity

This section specifies runtime evaluation, which remains planned. Declaration
and action parsing, explicit inheritance, and configuration caching are
implemented as described in
[Logic attributes and inheritance](logic-configuration.md#logic-attributes-and-inheritance).

### Selection and state

**Implementation:** Not implemented beyond [click selection](#click-selection).
The existing [handleSelectionClick()](../../src/selection.ts) toggles a class;
it does not evaluate queries, update label totals, or enforce reactive states.

Click opt-in and class toggling are implemented in [Click selection](#click-selection).
The following behavior remains planned:

- A selected instance contributes its effective label values to the global
  label totals.
- Deselecting it removes those values.
- Changes to global label totals reevaluate queries that depend on those
  labels, including changes propagated through live label references.
- Changes to an instance's selected, hidden, or locked state
  reevaluate queries that read that state through an action.
- A `selectable` query evaluates label totals as if its instance were selected,
  counting its contribution once, as described in
  [Query expressions](#query-expressions).
- If an already selected instance's `selectable` query becomes false, it is
  automatically deselected.
- A locked instance has the `locked` class and cannot be selected by a click.
- A hidden instance has the `hidden` class and cannot remain selected.
- If a selected instance becomes locked or hidden, it is deselected first.
- A `select` query forces selection while true. The instance cannot be
  deselected by a click until the query becomes false.

The `selectable` query is the planned general mechanism for label limits. A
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
without rereading attributes or resolving inheritance again. Label totals,
dependent query results, and state classes must be consistent with the restored
state when reset completes.

The reset trigger, exact snapshot contents, and capture timing are
[open design decisions](#open-design-decisions). No reset API or declarative
syntax is defined yet.

### Label totals and live references

**Implementation:** Not implemented. [src/logic.ts](../../src/logic.ts),
`initializeLogic()` preserves declarations for future evaluation; it does not
maintain totals or propagate reference changes.

Effective label declarations are produced by
[label declaration parsing and merging](logic-configuration.md#label-declarations).
Their numeric values and references supply the contributions described here.

A referenced label that does not exist contributes zero.

Label references stay live while an instance is selected. For example, with
`selected='{"gold":"bonus"}'`, the instance's `gold` contribution follows
the current global `bonus` total. If `bonus` changes from 3 to 5, that instance's
contribution to `gold` changes from 3 to 5, increasing the global `gold` total
by 2. Changes propagate through further label references and dependent queries.
Deselecting the instance removes its latest contribution.

References must satisfy the implemented
[label dependency validation](logic-configuration.md#label-dependency-validation)
contract, including dependencies across instances.

### Query expressions

**Implementation:** Not implemented. [src/queries.ts](../../src/queries.ts),
`parseQueryValue()` validates shapes without calculating Boolean results or
label totals.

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

Planned inequality names are `lt`, `gt`, `lte`, `gte`, `eq`, and `neq`. The
other operand may be a static number or another label's current global total.

For `selectable`, each compared label total is evaluated as if the instance
were selected. Its contribution is counted exactly once, including when the
instance is already selected:

```text
prospective total = global total - current contribution + candidate contribution
```

The current contribution is the value this instance already contributes to the
global total, or zero when unselected. The candidate contribution is its
effective value when selected. This calculation does not change selection or
global totals. For example, an unselected instance contributing 4 to a global
`gold` total of 6 is checked against 10. Once selected, the global total of 10
is still checked against 10.

For `lock`, `hide`, and `select`, comparisons retain the
planned rule of using the current global label total plus the evaluated
instance label value.

Multiple entries in one label-comparison object combine with OR: any
comparison may pass. For example, `{"gold":["lte",10],"weight":["lt",5]}`
passes when either comparison passes. An object with no valid comparisons
logs an error during parsing and is omitted.

The implemented [self-comparison restriction](logic-configuration.md#label-self-comparisons)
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
the containing query key's label-total rules. Reading inherited logic does
not read the source instance's own state. The designer controls composition
with the surrounding Boolean operators; WIC adds no automatic `and` wrapper.
An inheritance action can also be the entire query.

The [nested inheritance example](logic-configuration.md#query-actions) passes
when either the `gold` comparison or the inherited
`selectable` expression passes, and the `wood` comparison also passes.
Replacing the inheritance action with `"!inherit:wic-day"` negates only the
inherited expression's result.

### Conditional label transformations

**Implementation:** Not implemented; no transformation evaluator exists in the current source.

A label contribution may eventually have a condition-controlled transformation.
The planned operations are:

- `set`: replace the original contribution.
- `add`: add an operand to the original contribution.
- `mul`: multiply the original contribution by an operand.
- `div`: divide the original contribution by an operand.

An operand may be a static number or another global label total. Division may
round `up`, `down`, or to the `closest` value at a specified number of decimal
places. A place of zero rounds at the integer position, one at tenths, two at
hundredths, and so on.

When a transformation condition becomes false, its effect is removed. If the
instance is selected, the corresponding global totals must be adjusted
immediately.

## Open design decisions

- The final JSON shape for conditional label transformations.
- How the user triggers instance state reset.
- Which mutable state values are saved and restored directly, and when the
  initial snapshot is captured relative to the first reactive evaluation.
- Whether reset also covers ordinary elements with `selected` outside WIC instances.
