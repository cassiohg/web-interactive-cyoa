# Reusable configuration copies

This page owns reusable recipes, copy syntax, consumer isolation, and
substitution semantics. Related contracts are [targets](targets.md),
[merge precedence](configuration.md#template-and-instance-merging),
[binding lifetime](initialization.md#binding-lifetime), and [copy cycles](cycles.md#copy-cycles).

## Sources and receiving context

Instances and `wic-copy` can supply reusable declarations and can themselves
use copies. A source instance supplies its effective template/instance merged
recipe regardless of whether it is selected. Copying uses the cleaned authored
declarations with unresolved dynamic references, independently of source
[inspector text](initialization.md#inspector-output) or source-bound runtime
configuration. It does not evaluate the source's recipe; explicit state
references inside that recipe keep their normal meaning.

For example, a source may display `"monday__my-week1__gold"` while its reusable
recipe retains `@gold`. Tuesday's consumer binds that recipe to Tuesday's scope.

Copied expressions evaluate in the receiving context. Explicit non-dynamic
references retain their authored targets. Dynamic counter and target
references bind using the receiving instance's ancestors, not the source's.
Apply this consistently through nested copies.

Syntactic errors can be removed from the shared reusable recipe. Missing
dynamic targets, dependency errors, and other consumer-specific rejection
apply only to that consumer's effective configuration; they must not erase a
recipe usable by the source or another consumer. Missing source content uses
[copy omission](diagnostics.md#copy-omission).

## Query copies

| Action | Reusable source attribute |
| --- | --- |
| `${copyfreeze:target}` | `freeze` |
| `${copyhide:target}` | `hide` |
| `${copyselectable:target}` | `selectable` |
| `${copyselect:target}` | `select` |

The action explicitly selects an attribute on an instance or `wic-copy`.
Insert the copied query at exactly that occurrence, preserving grouping:

```text
Source selectable: gold >= 5 | wood >= 3
Receiver query:    ${copyselectable:#requirements} & stone >= 2
Effective query:   (gold >= 5 | wood >= 3) & stone >= 2
```

A copy does not automatically AND itself with surrounding content, evaluate
early, or replace the entire receiver query. Template AND merging is a
separate [configuration rule](configuration.md#queries).

For example, copying `freeze` need not equal reading that source through
`${freeze:target}`; copying `hide` need not equal reading it through
`${hide:target}`. [State actions](expressions.md#state-actions) read live state,
while copies use the [receiving context](#sources-and-receiving-context).

Negating a copy negates the whole inserted expression. Unusable copies follow
[query recovery](diagnostics.md#query-recovery). These explicit copy actions
also work in contribution conditions, where the receiver attribute is
`selected`. There is no generic query-copy action.

## Contribution copies

A single source uses `copy:#base`; multiple sources use a grouped list:

```text
copy:{#base, #extra}
```

Resolve each target independently and copy its reusable `selected` content.
Recursive copying is allowed subject to [cycle rejection](cycles.md#copy-cycles).
Source-list ordering and declaration layers use the single
[precedence definition](configuration.md#contributions).

Commas separate targets only outside protected CSS structures. Commas in
`[data-label="a,b"]` or selector-function arguments belong to that target.
Respect quotes, escapes, and selector structure. Semicolons inside selectors
must also survive the outer [contribution scanner](contributions.md#declarations).

The behavior of repeated separate `copy:` directives within one attribute is
[undecided](open-decisions.md#duplicate-declarations); the rules above apply
to a single directive's multiple-source list.
