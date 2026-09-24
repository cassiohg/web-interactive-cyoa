# Recovery and runtime diagnostics

This page owns general omission boundaries, state-transition logging,
prolonged-update warnings, and diagnostic content. Syntax
owners define [conditional recovery](contributions.md#first-match-conditional-values)
and [sumif recovery](contributions.md#sum-of-matching-cases);
[cycles](cycles.md) owns structural rejection. Read those sections only when
implementing the relevant errors.

## Feature status

| Subfeature | Status |
| --- | --- |
| Log errors and retain independent valid content | Implemented for current syntax; syntax verified previously |
| Expression-language recovery and source/consumer diagnostics | Planned |
| Attribute-preserving normalized results | Planned |
| Logs for actual transitions of all five instance states | Planned |
| Prolonged-update warnings | Planned |

Current inspection points are [src/queries.ts](../../src/queries.ts),
`parseQueryValue()`, and [src/logic.ts](../../src/logic.ts),
`initializeLogic()`, `resolveSelected()`, `resolveQueryAction()`,
`validateCounterDependencies()`, and `counterContributionOrigins`.

## Recovery objective

Produce a usable, unambiguous surviving configuration. Reject invalid pieces
at well-defined boundaries, log errors, and preserve unrelated valid content.
Keep supplied attributes present even when all effective content disappears.
Empty content alone is valid absence, not a Boolean result.

Log parsing and resolution errors through `console.error`. Configuration
contains surviving typed values or absence, not cached error objects. Processed
empty results remain cached so reuse does not reparse attributes or repeat
initial diagnostics. Preserve source information until reporting is complete.

If no effective query survives, its live state uses the
[runtime default](state.md#state-constraints). Retaining attribute presence
also retains any [click opt-in](configuration.md#attributes-and-presence);
recovery does not remove that opt-in by emptying an attribute.

## Query recovery

- If Boolean operand boundaries remain clear, omit an invalid operand and
  retain valid siblings in order with their grouping.
- Invalid arithmetic invalidates its containing comparison. Do not remove
  arbitrary numeric tokens and accidentally create a different equation.
- If broken grouping makes reliable recovery impossible, invalidate that
  query declaration's configuration rather than guessing structure.
- Missing, invalid, cyclic, or unsuitable copies disappear, even when negated.
- A Boolean group with no surviving operands supplies no expression. Log the
  invalid empty group after its failing operands.
- A group reduced to one operand has that operand's result. If the group is
  negated, negate that remaining result.
- Omission is not `false`, `true`, or an implicit identity element.

For example, `gold >= 5 | ${copyhide:#missing}` retains `gold >= 5`.
`!${copyhide:#missing}` alone supplies no expression. Removing an invalid AND
operand may make a restriction easier to satisfy; that is an accepted
consequence, not a reason to substitute `false`.

## Contribution recovery

Keep valid entries independently where declaration boundaries are clear.
Invalid direct entries have no precedence over valid copied or template
entries. A valid zero remains a valid override.

Invalid numeric syntax rejects the containing numeric value instead of
deleting terms. Conditional case removal and mandatory-fallback rejection use
the [contribution rules](contributions.md#first-match-conditional-values).
`sumif` likewise discards invalid cases but requires a valid final fallback.
Missing delimiters do not authorize guessing branch boundaries.

Missing copy content supplies no entries. Structural errors follow the
[cycle rules](cycles.md), preserving unrelated entries and source recipes.
The exact diagnostics for deliberately empty versus absent copy-source
attributes remain [undecided](open-decisions.md#empty-source-diagnostics).

## Diagnostic content

Retain enough original authored information to debug the error before
normalization overwrites DOM text. Identify the owning element, attribute,
offending value, and original location within its declaration. Skipping an
earlier operand must not shift the authored location reported for a later one.

When relevant, identify the reusable source, consuming instance, and the
reference/cycle chain. A consumer-specific failure must not be reported or
applied as if the recipe were invalid in every context. Keep diagnostics
understandable without requiring the designer to reconstruct normalized
expressions back into original declarations.

## State-transition logging

Log every actual value change of each instance's `selected`, `selectable`,
`select`, `freeze`, and `hide` states, including both selection and deselection.
Each console entry identifies the instance by its final ID, the state name,
and its previous and new Boolean values. Include the DOM element itself as
an inspectable console argument, rather than only a textual element description.

For example, a sequence of committed changes can appear as:

```text
[WIC] #my-choice1 selected: false -> true
[WIC] #my-choice1 select: true -> false
[WIC] #my-choice1 selected: true -> false
[WIC] #my-choice1 select: false -> true
```

Use the existing [final-ID rules](scopes.md#final-ids), including automatic
IDs for instances without authored IDs. IDs exist before initial reactive
evaluation. The element argument still identifies the exact instance when
designer-supplied or generated IDs collide; logging does not change the
[collision policy](scopes.md#missing-scopes-and-collisions).

Use `console.log` for these transitions. Emit an entry only when an actual
state value changes, not for each evaluation with an unchanged result.
Hypothetical calculations inside a selection preview do not produce committed
state-transition entries. A preview's eventual real `selectable` state change
is logged normally.

The log describes query states even when freezing holds selection and
`.forceSelected` in place. See [DOM reflection](state.md#dom-reflection) for
the distinction between the `select` value and that retained class.

## Prolonged updates

Warn through `console.warn` when reactive updates continue for a prolonged
period without settling. For example:

```text
WIC updates are continuing without settling; inspect the recent state changes.
```

This warning reports continuing activity, not proof of a cycle or a list of
its participants. The observation budget is an implementation detail. It
does not stop propagation, discard declarations, or force a stable state.
Pending work continues under the [bounded propagation policy](state.md#reactive-propagation),
which keeps the browser available for inspection.
