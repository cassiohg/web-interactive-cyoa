# Recovery and runtime diagnostics

This page owns general omission boundaries, state-transition logging,
prolonged-update warnings, and diagnostic content. Syntax
owners define [conditional recovery](contributions.md#conditional-recovery);
[cycles](cycles.md) owns structural rejection. Read those sections only when
implementing the relevant errors.

## Recovery objective

Produce a usable, unambiguous surviving configuration. Reject invalid pieces
at well-defined boundaries, log errors, and preserve unrelated valid content.
[Attribute presence](configuration.md#attributes-and-presence) and
[runtime defaults](state.md#state-constraints) apply to the surviving result.
Log parsing and resolution errors through `console.error`.

## Query recovery

- If Boolean operand boundaries remain clear, omit an invalid operand and
  retain valid siblings in order with their grouping.
- Invalid arithmetic invalidates its containing comparison. Do not remove
  arbitrary numeric tokens and accidentally create a different equation.
- If broken grouping makes reliable recovery impossible, invalidate that
  query declaration's configuration rather than guessing structure.
- Unusable copies follow [copy omission](#copy-omission), even when negated.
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
Merge retained entries using [configuration precedence](configuration.md#contributions).

Invalid numeric syntax rejects the containing numeric value instead of
deleting terms. Conditional chains and `sumif` use
[conditional recovery](contributions.md#conditional-recovery).
Structural errors follow the [cycle rules](cycles.md).

## Copy omission

A missing, invalid, cyclic, or unsuitable copy supplies no expression or
contribution entries. A source with no surviving requested declaration also
supplies nothing. Query occurrences follow [query recovery](#query-recovery).
Consumer-specific rejection follows [recipe isolation](copying.md#sources-and-receiving-context).

The exact diagnostics for deliberately empty versus absent copy-source
attributes are [undecided](open-decisions.md#empty-source-diagnostics).

## Diagnostic content

Identify the owning element, attribute, offending value, and original authored
location within its declaration, even after DOM normalization. Skipping an
earlier operand must not shift the authored location reported for a later one.

When relevant, identify the reusable source, consuming instance, and the
reference/cycle chain. A consumer-specific failure must not be reported as if
the recipe were invalid in every context. Keep diagnostics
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

The element argument identifies the exact instance under the
[ID collision policy](scopes.md#missing-scopes-and-collisions).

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
its participants. It does not stop propagation, discard declarations, or force
a stable state. Updates follow the [propagation policy](state.md#reactive-propagation).
