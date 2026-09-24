# Query and numeric expressions

This page owns shared grammar, counter labels, state actions, and arithmetic.
[Contributions](contributions.md) owns conditional numeric values and `sumif`;
[copying](copying.md) owns query-copy substitution. Read
[diagnostics](diagnostics.md) when implementing parsing and recovery, and
[state](state.md#query-evaluation-contexts) when implementing live evaluation.

## Feature status

| Subfeature | Status |
| --- | --- |
| Plain expression grammar and typed expression nodes | Planned |
| CSS-targeted state actions and explicit query-copy actions | Planned |
| Arithmetic, division rule, and decimal rounding | Planned |
| Live Boolean and numeric evaluation | Planned |

Inspect [src/queries.ts](../../src/queries.ts), `QueryExpression` and
`parseQueryValue()`. Its existing syntax validation was verified for a different
format; it is not this parser or an evaluator.

## Grammar and types

Queries combine numeric literals, counter references, actions, arithmetic,
comparisons, Boolean operators, and parentheses:

```html
<my-choice selectable='${selected:#choice1} & (gold >= 5 | wood * 3 / 2 + 2 <= 2)'></my-choice>
```

Precedence, highest first:

| Level | Syntax |
| --- | --- |
| 1 | Parentheses and primaries: numbers, counters, actions, numeric calls |
| 2 | Unary `!`, `+`, `-` |
| 3 | `*`, `/` |
| 4 | `+`, `-` |
| 5 | `<`, `<=`, `>`, `>=` |
| 6 | `==`, `!=` |
| 7 | `&` |
| 8 | `\|` |
| 9 | `condition ? value : fallback` for numeric conditional values |

Binary multiplication/division and addition/subtraction associate left to
right. Conditional chains associate right to left. Parentheses override
grouping. `&` and `|` are logical AND/OR; there are no bitwise operations.
Unary `!` negates a Boolean expression, including a whole action or copied
query. Unary signs and arithmetic operate on numbers.

Comparisons produce Booleans. Boolean operators and conditions require
Booleans; contribution value branches require numbers. There is no implicit
numeric/Boolean coercion and no arbitrary JavaScript evaluation. Write
`1 < gold & gold < 5`, not `1 < gold < 5`.

Repeated reads are allowed, including both sides of a comparison:
`gold + bonus >= gold * 2`. Each occurrence reads the same appropriate counter
value in its evaluation context. Reading alone is not a contribution edge;
[cycle validation](cycles.md) concerns structural dependencies.

## Counter labels

WIC labels are not restricted to JavaScript identifiers. Unquoted labels must
be distinguishable from numbers and contain no whitespace or expression
syntax characters. Leading `@` characters select [dynamic scopes](scopes.md).
Plain unprefixed labels identify global counters.

Double quotes identify an entire counter name containing syntax characters:

```text
"gold-bonus" + 2 >= 5
"monday__my-week1__slot" <= 1
```

Quoted names are counter references, not string values. Keep bound names in
counter-reference nodes. Never substitute a generated name into raw arithmetic
text and reparse its hyphens as subtraction. The
[serializer](initialization.md#inspector-output) quotes names unambiguously.
HTML attribute quoting/escaping remains necessary around the expression.

`copy` is protected wherever a counter could be declared or referenced because
it names the contribution-copy directive. `inherit` is an ordinary available
counter label. Labels such as `__proto__` must remain ordinary string keys,
not acquire object-prototype behavior.

The complete numeric literal, unquoted-label, and quoted-escape rules remain
[open](open-decisions.md#lexical-boundaries); do not silently adopt JavaScript's
complete lexical grammar.

## State actions

Actions use `${action:target}`:

| Action | Boolean result |
| --- | --- |
| `${selected:target}` | Bound instance's selected state |
| `${selectable:target}` | Bound instance's `selectable` query state |
| `${select:target}` | Bound instance's forcing `select` query state |
| `${freeze:target}` | Bound instance's `freeze` query state |
| `${hide:target}` | Bound instance's `hide` query state |

Only instances qualify. `wic-copy` and ordinary HTML elements do not. State
actions read their bound target's live state without changing it. They can
occur in any WIC query, including contribution conditions. `selectable` reads
its query state rather than complete click eligibility, and `select` reads its
forcing query state rather than selected state or DOM reflection. Negation uses
the normal operator, for example `!${selected:#choice1}`. Lookup follows
[targets](targets.md); state meanings and reflection are defined in
[state constraints](state.md#state-constraints) and
[DOM reflection](state.md#dom-reflection).

The exact state values visible inside a prospective selection calculation
remain [undecided](open-decisions.md#prospective-state-actions).

The other supported query actions explicitly copy one attribute:
`copyfreeze`, `copyhide`, `copyselectable`, and `copyselect`. Their meaning is
defined in [query copying](copying.md#query-copies). `copy` is not a query action.

### Action scanning

Find an action's closing brace while respecting quoted text, escapes, and CSS
comments. A brace inside `[data-symbol="}"]`, or an escaped brace, does not
end the action. Selector-function parentheses are target syntax, not grouping
in the surrounding expression. Reject malformed syntax through the
[recovery rules](diagnostics.md), without inventing delimiter boundaries.

## Division and rounding

At each evaluated division, replace a zero divisor, including negative zero,
with one. Thus `10 / 0` is `10` and `0 / 0` is `0`. Other divisors retain their
actual value, even when very small. Apply this at runtime using current counter
values; a zero divisor neither invalidates nor permanently removes an expression.

Bare division performs no explicit decimal-place rounding. Designers choose
the rounding boundary with:

| Function | Result |
| --- | --- |
| `ceil(value, places)` | Round toward positive infinity |
| `floor(value, places)` | Round toward negative infinity |
| `round(value, places)` | Round to nearest, halfway ties away from zero |

`value` is numeric. `places` is a nonnegative integer number of decimal places,
defaulting to zero when omitted. Apply the zero-divisor rule before a
surrounding rounding function.

```text
round(1.21, 1)  -> 1.2
round(1.25, 1)  -> 1.3
round(-1.21, 1) -> -1.2
round(-1.25, 1) -> -1.3
```

Rounding may wrap any numeric subexpression. `ceil(a / b, 2) / c` and
`ceil(a / b / c, 2)` intentionally round at different stages. Precision limits
and non-finite results beyond division by zero are
[undecided](open-decisions.md#numeric-limits).
