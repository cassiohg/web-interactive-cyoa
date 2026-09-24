# Configuration lifecycle

This file owns public configuration attributes, attribute presence, reusable
and resolved saved forms, template/instance merging, error metadata, caching,
and DOM normalization.

**Dependencies:** [Templates](templates.md) supplies template-side and
instance-side declarations. [Expressions](expressions.md) owns parsing and
local recovery. [Copying](copying.md) supplies reusable sources and expanded
copy operands. [Dynamic identity](dynamic-scope.md) supplies receiver-specific
substitution. [Initialization](initialization.md) owns their order.

## Feature status

| Subfeature | Status |
| --- | --- |
| Direct query and contribution attributes | Planned replacement |
| Attribute-presence preservation | Planned change |
| Cleaned recipe and resolved configuration cache | Planned replacement |
| Template/instance query merge | Planned |
| Template/instance contribution merge | Planned |
| Normalized plain-text DOM output | Planned |

The current `src/logic.ts` cache and parser implement an older JSON and
inheritance design. They are useful implementation history, not the target
contract described here.

## Configuration attributes

An expanded instance may have:

- `selectable`, a Boolean query controlling whether selection is accepted;
- `freeze`, a Boolean query controlling frozen state;
- `hide`, a Boolean query controlling hidden state;
- `select`, a Boolean query controlling forced selection; and
- `selected`, both click opt-in and the declaration of counter contributions.

The presence of `selectable` is also a click opt-in. Query evaluation and the
remaining click constraints belong to
[State and reactivity](reactivity.md#click-selection).

`wic-copy` may carry the same five attributes as reusable recipes, but it has
no instance state. Ordinary elements are not parsed merely because they use an
attribute with one of these names.

All five values use the plain-text language in
[Expressions](expressions.md). JSON is not accepted as an alternative syntax.
`data-logic`, `data-common`, and special `inherit` behavior do not exist.

## Attribute presence

Presence is tracked separately from a surviving parsed expression.

A `selected` or `selectable` attribute on an expanded instance opts it into
[click selection](reactivity.md#click-selection), even when it is bare, empty,
malformed, emptied by recovery, supplied only by a missing copy, or emptied by
cycle rejection. An empty `selected` produces no counter contributions. An
empty `selectable` has no saved expression, so its live state uses the default
value defined by reactivity. Neither case revokes click opt-in.

A supplied query attribute likewise remains present if no expression survives.
The absence of a surviving expression is not a parsed Boolean constant. The
corresponding behavior has no saved query, and runtime uses that state's
documented default.

Configuration processing never removes a supplied attribute. The cache records
at least these distinct states:

- the attribute was absent;
- it was present but produced no saved expression or contribution; or
- it was present and produced a saved value.

That metadata prevents repeated parsing and lets later normalization preserve
the public DOM contract.

## Saved forms

Every parsed declaration has two independent forms.

### Cleaned reusable recipe

The recipe is saved after syntax validation and recoverable omissions, but
before receiver-specific `@` substitution. It retains parsed counter, action,
and dynamic-target nodes. Copies always read this form.

A recipe is immutable after initialization. Copy expansion creates independent
trees and never mutates its source.

### Resolved configuration

The resolved configuration belongs to one consuming instance. It contains the
result after:

1. parsing template-side and instance-side recipes;
2. binding selectors for that consumer, including selectors reached through
   reusable recipes;
3. rejecting structural copy cycles in the consumer's bound graph;
4. expanding surviving copies into independent trees;
5. applying template/instance and copy precedence;
6. resolving dynamic counter names against the receiver's ancestors; and
7. rejecting invalid effective counter dependencies.

Runtime behavior reads only this form. A failure that occurs only in one
consumer must not damage the reusable source or another consumer.

## Template and instance merging

Templates may provide any configuration attribute. Expansion must preserve the
template and instance source declarations separately until this merge occurs.

### Queries

For each query attribute, combine the surviving instance expression and
template expression with logical `&`:

```text
(instance expression) & (template expression)
```

If only one side survives, keep it without a redundant Boolean wrapper. If
neither survives, save no expression while preserving supplied attribute
presence.

This rule applies uniformly:

- `selectable` becomes more restrictive when both sides exist;
- `freeze` and `hide` become true only when both sides are true; and
- `select` likewise requires both sides.

An empty or malformed instance expression contributes no operand and does not
clear a valid template expression.

This automatic template/instance conjunction is distinct from query copying.
A copy action occupies exactly its authored operand position and never receives
an extra `&` wrapper from WIC.

### Contributions

Resolve one effective contribution expression per counter label. Only valid
entries participate. Priority from highest to lowest is:

1. direct instance entries;
2. direct template entries;
3. entries copied by the instance, with later sources winning; and
4. entries copied by the template, with later sources winning.

Direct entries beat copied entries regardless of textual position. Within one
direct declaration, the last valid entry for a repeated label wins. A malformed
entry is omitted before precedence and cannot hide a valid lower-priority
entry. A valid zero is a real winning value.

An empty or malformed instance declaration contributes no entries and does not
clear valid template entries. Merging creates the instance's saved recipe and
resolved configuration; it never changes the template or a source definition.

[Copying](copying.md#contribution-copying) defines source ordering and failure
behavior for `copy:` entries.

## Error handling and diagnostics

WIC reports recoverable configuration faults through diagnostics and saves only
surviving typed nodes. Error objects are never part of a saved recipe or
resolved configuration.

Diagnostics identify:

- the owning or consuming element;
- the attribute;
- the reusable source when an error originated in a copy;
- the original source text; and
- a stable expression or entry location from that source text.

Removing an earlier operand must not renumber later diagnostic locations.
Copied errors retain source provenance while also identifying the affected
consumer.

Expression-local recovery belongs to [Expressions](expressions.md#error-recovery).
Structural copy cycles belong to [Copying](copying.md#structural-copy-cycles),
and live counter cycles belong to
[State and reactivity](reactivity.md#counter-dependency-validation).

## Normalization

After saving configurations, WIC rewrites processed configuration attributes to
canonical plain text:

- an expanded instance displays its resolved configuration;
- `wic-copy` displays its cleaned reusable recipe with dynamic references still
  unresolved; and
- an attribute with no surviving value stays present with an empty normalized
  value.

Normalization is not JSON serialization. It must preserve parse meaning,
explicitly group copied expressions when needed, and quote generated counter
names when printing them unquoted would change their meaning.

Exact insignificant whitespace is an implementation choice, but output must be
stable so the DOM explains what WIC saved.

Target selectors are bound before normalization. An authored selector that
matches original configuration text is therefore not changed by an earlier
element's normalization. [Initialization](initialization.md) owns this ordering.

## Configuration lifetime

Parse and save each instance and `wic-copy` once per initialization. Cache an
empty record when nothing survives so later reads do not repeat parsing or
diagnostics.

After initialization:

- editing a source attribute does not alter an existing recipe or copy;
- changing an ID or moving a node does not retarget an action;
- reset reuses the saved configuration instead of rereading the DOM; and
- live counters and instance states remain reactive inputs to evaluation.

Later inserted instances require the separate discovery feature described in
[Architecture](architecture.md#dynamic-instance-insertion).
