# Target selection

This page owns target lookup for state actions, query copies, contribution
copies, and `wic-dynamic-id`. Read [scopes](scopes.md) only for dynamic ID
targets and [initialization](initialization.md#initialization-order) for binding
order. Expression delimiters belong to their syntax owners.

## Feature status

| Subfeature | Status |
| --- | --- |
| Document-wide CSS targets and first-match suitability | Planned |
| Standalone dynamic ID targets | Planned |
| Fixed bindings with live target state | Planned |

Current narrower lookup is in [src/logic.ts](../../src/logic.ts),
`resolveQueryAction()`. It does not implement this common targeting contract.

## Shared lookup contract

For every target independently:

1. Search the document using ordinary browser CSS selector matching.
2. Select the first matching element in DOM order.
3. Validate that element for the operation. An unsuitable first match rejects
   the use; do not continue to later matches for an eligible element.
4. Save the binding during initialization.

Later class, state, or attribute changes do not choose a new target. A state
action continues to read the changing state of its originally bound instance.
Forward references work because discovery uses the completed expanded DOM.

| Operation | Eligible target |
| --- | --- |
| `selected`, `selectable`, `select`, `freeze`, `hide` state actions | Expanded instance |
| Query copy | Instance or `wic-copy` supplying the named reusable query |
| Contribution copy | Instance or `wic-copy` supplying reusable `selected` content |
| Helper `for` | Ordinary receiving element, not WIC-controlled |
| Helper `from` | Element with an available complete final ID |

Missing, malformed, or unsuitable targets use
[logged omission](diagnostics.md). A copy source without the requested
declaration supplies nothing; the distinction between empty and absent source
diagnostics remains [open](open-decisions.md#empty-source-diagnostics).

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

All bindings observe final IDs but pre-normalization configuration attributes
and pre-assignment helper destinations. The shared phase is mandatory even
when selectors inspect attributes that WIC will subsequently rewrite.
