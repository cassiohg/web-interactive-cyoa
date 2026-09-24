# Reusable configuration and target binding

This file owns `wic-copy`, common CSS target selection, query and contribution
copy expansion, source ordering, and structural copy-cycle rejection.

**Dependencies:** [Configuration](configuration.md) owns saved forms and final
template/instance precedence. [Expressions](expressions.md) owns copy syntax.
[Dynamic identity](dynamic-scope.md) owns the restricted `#@name` target
extension. [Initialization](initialization.md) owns binding time.

## Feature status

| Subfeature | Status |
| --- | --- |
| `wic-copy` reusable definitions | Planned |
| Document-wide CSS target binding | Planned replacement |
| Explicit query-copy actions | Planned |
| Contribution copy lists and precedence | Planned |
| Structural copy-cycle detection | Planned |

## `wic-copy`

`wic-copy` stores reusable configuration without becoming an instance:

```html
<wic-copy
	id="requirements"
	selectable="gold >= 5 | wood >= 3"
	selected="bonus += 2"
></wic-copy>
```

It may carry `selected`, `selectable`, `freeze`, `hide`, and `select`.

`wic-copy`:

- is hidden by WIC's default presentation;
- remains a definition if designer CSS makes it visible;
- has no `selectable`, `freeze`, `hide`, `select`, or `selected` state;
- contributes no counters;
- receives no expanded-instance marker;
- cannot be a state-action target;
- may copy other recipes; and
- may be a query-copy or contribution-copy source.

Definitions are discovered after template expansion. References do not depend
on source order in the document.

An expanded instance may also be a copy source. Its source value is its cleaned,
effective reusable recipe, including template/instance merging and valid copy
structure before receiver-specific dynamic substitution. Copying does not read
whether that source is currently selected or its current resolved counter names.

## Common target selection

Every state action, query copy, contribution copy, and `wic-dynamic-id` target
accepts a CSS selector. WIC performs document-wide selection and binds the first
match in DOM order, with browser `querySelector()` semantics.

Target eligibility applies to that first match:

| Use | Eligible first match |
| --- | --- |
| State action | Expanded instance |
| Query-copy action | Expanded instance or `wic-copy` carrying the named source attribute |
| Contribution copy | Expanded instance or `wic-copy` carrying `selected` |
| `wic-dynamic-id` destination | Ordinary non-WIC-controlled element |
| `wic-dynamic-id` source | Element with a final ID |

If the first match has the wrong kind, WIC reports the problem and omits the
operation. It does not scan later matches looking for an eligible source.

Selectors bind once during initialization while configuration attributes still
contain authored text. Later class, state, ID, attribute, or DOM-position changes
do not retarget saved actions.

"Once" is per resolved consumer, not once for a reusable source globally. A
selector authored directly for an instance binds for that instance. A selector
inside a recipe copied into several instances binds independently for each
receiver, and a dynamic target uses each receiver's ancestor scopes. The source
recipe retains its reusable unbound selector node.

An ordinary selector is passed unchanged to the browser. A target consisting
entirely of `#@name`, `#@@name`, and so on first receives dynamic substitution as
defined in [Dynamic targets](dynamic-scope.md#dynamic-targets). Substitution
inside a larger selector such as `.panel #@name` is unsupported.

Invalid selector syntax, a missing match, a wrong-kind match, or a missing
source attribute is recoverable. The operation is omitted and unaffected
configuration survives. A present but empty source attribute quietly supplies
no expression or contribution.

## Query copying

Four actions name the exact source attribute:

| Action | Source attribute |
| --- | --- |
| `${copyfreeze:selector}` | `freeze` |
| `${copyhide:selector}` | `hide` |
| `${copyselectable:selector}` | `selectable` |
| `${copyselect:selector}` | `select` |

There is no generic query-copy action.

The copied parsed expression replaces the action node at exactly that position.
It remains one grouped operand regardless of its internal precedence. WIC does
not automatically combine it with `&` or evaluate it at copy time.

For example, copying `gold >= 5 | wood >= 3` into:

```text
${copyselectable:#requirements} & stone >= 2
```

produces the equivalent tree:

```text
(gold >= 5 | wood >= 3) & stone >= 2
```

The expression evaluates in the receiver's query context. Dynamic counter names
bind to the receiver's ancestors. Query-copy actions read the source's saved
cleaned expression, never its current query result. Therefore copying an
instance's `freeze` expression is different from reading that source instance's
freeze state; `${freeze:selector}` performs the live state read.

Unary `!` may negate the entire copied operand. A missing copy is omitted even
when negated and does not become a Boolean constant.

## Contribution copying

One source uses:

```text
copy:#base
```

Several sources use:

```text
copy:{#base, #extra}
```

The parser splits only top-level copy-list commas. Commas inside quoted text,
attribute selectors, selector functions, brackets, or other nested CSS syntax
remain part of one selector. In the braced form, each top-level item is one
source and its first match is bound independently.

Each valid source supplies its effective reusable `selected` recipe. Merge
sources from left to right, with later copied values replacing earlier copied
values for the same label. Direct declaration priority is then applied by
[Configuration](configuration.md#contributions):

1. direct instance entries;
2. direct template entries;
3. instance copy results; and
4. template copy results.

Valid direct entries always beat copied entries. Invalid direct entries are
removed before precedence and do not mask a copied value.

A missing source or a source without `selected` supplies nothing. Copying an
instance is independent of its current selection state.

## Structural copy cycles

All structural copy cycles are forbidden, including self-copy, cross-element
cycles, cross-query-attribute cycles, and cycles in branches that currently
evaluate false.

The graph node is an element plus one configuration attribute. Every surviving
copy reference creates a directed edge to its selected source attribute. Query
actions can cross attributes:

```text
A.freeze -> B.hide -> A.freeze
```

`selected` copies connect `selected` nodes. Referring to another attribute on
the same element is not a cycle unless a path leads back to the original node.

Build the graph for each resolved consumer from parsed recipes after
consumer-local selector and dynamic-target binding, but before recursively
expanding copied expressions. Reject every copy reference that participates in
a cycle and retain unrelated operands, direct entries, and acyclic copies.
Different dynamic scopes may therefore produce different bound graphs. Results
within one graph must not depend on parse or DOM order.

There is no conditional reachability analysis. An always-false branch does not
make a structural cycle valid.

Structural copy cycles are distinct from numeric counter dependency cycles.
The latter are checked after copy expansion and dynamic counter resolution by
[Counter dependency validation](reactivity.md#counter-dependency-validation).

## Source lifetime and provenance

Copy expansion creates independent typed trees. Rejection or later evaluation
in one consumer does not modify the source or another consumer.

Diagnostics preserve the original source element, attribute, and expression
location while also identifying the consumer whose expansion failed. Once
saved, later source-attribute edits do not propagate to existing consumers.
