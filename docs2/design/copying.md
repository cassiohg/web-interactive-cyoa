# Reusable configuration copies

This page owns copy syntax and substitution semantics. Required contracts are
[saved reusable forms](initialization.md#saved-forms), [targets](targets.md),
and [merge precedence](configuration.md#template-and-instance-merging).
Read [copy cycles](cycles.md#copy-cycles) before implementing expansion.

## Feature status

| Subfeature | Status |
| --- | --- |
| Query copies with explicit source attributes | Planned |
| Contribution copies and grouped source lists | Planned |
| Receiver-context substitution and contextual copy graph | Planned |

Implementation points are [src/logic.ts](../../src/logic.ts),
`resolveQueryAction()`, `resolveSelected()`, and `initialConfigurations`.
They do not implement the specified copy system.

## Sources and receiving context

Instances and `wic-copy` can supply reusable declarations and can themselves
use copies. Copy saved reusable configuration, never source display text or
its bound runtime configuration. A source instance supplies its merged recipe
regardless of whether it is selected.

Copied expressions evaluate in the receiving context. Explicit non-dynamic
references retain their authored targets. Dynamic counter and target
references bind using the receiving instance's ancestors, not the source's.
Apply this consistently through nested copies. Later source attribute edits
do not update an existing copy.

Syntactic cleanup belongs to reusable data; missing dynamic targets and other
consumer-specific rejection must not erase recipes usable by another
consumer. Missing source content supplies nothing. See
[diagnostics](diagnostics.md) for omission rather than Boolean substitution.

## Query copies

| Action | Reusable source attribute |
| --- | --- |
| `${copyfreeze:target}` | `freeze` |
| `${copyhide:target}` | `hide` |
| `${copyselectable:target}` | `selectable` |
| `${copyselect:target}` | `select` |

The action explicitly selects an attribute on an instance or `wic-copy`.
If that source has no surviving expression, omit the copy occurrence. Insert
the copied query as a complete expression node at exactly that occurrence,
preserving grouping:

```text
Source selectable: gold >= 5 | wood >= 3
Receiver query:    ${copyselectable:#requirements} & stone >= 2
Effective query:   (gold >= 5 | wood >= 3) & stone >= 2
```

A copy does not automatically AND itself with surrounding content, evaluate
early, or replace the entire receiver query. Template AND merging is a
separate [configuration rule](configuration.md#queries).

The action chooses source syntax, not the source's runtime context. A copied
query reevaluates in the receiver's [evaluation context](state.md#query-evaluation-contexts).
Copying `freeze` need not equal reading that source through `${freeze:target}`;
copying `hide` need not equal reading it through `${hide:target}`. Those
[state actions](expressions.md#state-actions) observe the bound instance's
state rather than substituting its query syntax.

Negating a copy negates the whole inserted expression. If the copy is omitted,
negation does not turn the absence into a Boolean value. These explicit copy
actions also work in contribution conditions, where the receiver attribute is
`selected`. There is no generic query-copy action.

## Contribution copies

A single source uses `copy:#base`; multiple sources use a grouped list:

```text
copy:{#base, #extra}
```

Resolve each target independently and copy its reusable `selected` content.
A source without that declaration supplies no entries. Recursive copying is
allowed subject to [cycle rejection](cycles.md#copy-cycles).

Later list sources take precedence over earlier sources within their copy
layer. Direct entries and template/instance layers use the single precedence
definition in [configuration](configuration.md#contributions). A copied
instance's own direct declarations remain part of the receiver's copy layer.

Commas separate targets only outside protected CSS structures. Commas in
`[data-label="a,b"]` or selector-function arguments belong to that target.
Respect quotes, escapes, and selector structure. Semicolons inside selectors
must also survive the outer [contribution scanner](contributions.md#declarations).
Naive splitting on every comma or semicolon is insufficient.

The behavior of repeated separate `copy:` directives within one attribute is
[undecided](open-decisions.md#duplicate-declarations); the rules above apply
to a single directive's multiple-source list.
