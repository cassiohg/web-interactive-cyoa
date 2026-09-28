# Target selection

This page owns target lookup for state actions, query copies, contribution
copies, and `wic-dynamic-id`. Read [scopes](scopes.md) only for dynamic ID
targets and [initialization](initialization.md#initialization-order) for binding
order. Expression delimiters belong to their syntax owners.

## Shared lookup contract

For every target independently:

1. Search the document using ordinary browser CSS selector matching.
2. Select the first matching element in DOM order.
3. Validate that element for the operation. An unsuitable first match rejects
   the use; do not continue to later matches for an eligible element.
4. Fix the target under [binding lifetime](initialization.md#binding-lifetime).

Lookups use the shared [initialization phase](initialization.md#initialization-order).

| Operation | Eligible target |
| --- | --- |
| `selected`, `selectable`, `select`, `freeze`, `hide` state actions | Expanded instance |
| Query copy | Instance or `wic-copy` supplying the named reusable query |
| Contribution copy | Instance or `wic-copy` supplying reusable `selected` content |
| Helper `for` | Ordinary receiving element, not WIC-controlled |
| Helper `from` | Element with an available complete final ID |

Missing, malformed, or unsuitable targets use [logged omission](diagnostics.md).
Missing copy-source content follows [copy omission](diagnostics.md#copy-omission).

## CSS and dynamic targets

Pass ordinary CSS selectors through unchanged, including classes, attribute
selectors, selector functions, and positional selectors. CSS structural
positions do not add a general index into an arbitrary result list.

Dynamic substitution is supported only when `#@name`, `#@@name`, or a deeper
reference occupies the entire target. `.panel #@name` is unsupported. A normal
selector may still name a known final ID using ordinary CSS syntax.

A standalone dynamic target denotes an exact resolved ID. Preserve that
identity even when generated punctuation would have meaning as CSS syntax;
do not accidentally interpret it as another selector. Its scope ancestry and
missing-level behavior come from [scope lookup](scopes.md#scope-lookup).

Each source in a contribution-copy list is a separate target. Its scanner
must protect CSS commas as specified in [copying](copying.md#contribution-copies).
Action closing-brace scanning follows [expressions](expressions.md#action-scanning).
