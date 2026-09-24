# Expression and contribution language

This file owns lexical forms, types, operators, arithmetic functions, action
syntax, contribution-list syntax, conditional values, and local error recovery.

**Dependencies:** [Configuration](configuration.md) supplies attribute context.
[Copying](copying.md) owns selector binding and copy expansion.
[Dynamic identity](dynamic-scope.md) owns `@` substitution after parsing.
[State and reactivity](reactivity.md) owns live values and dependency updates.

## Feature status

| Subfeature | Status |
| --- | --- |
| Raw query expression grammar | Planned replacement |
| Typed arithmetic and Boolean parsing | Planned |
| Action scanner and state actions | Planned replacement |
| Contribution-list grammar | Planned replacement |
| Conditional values and `sumif` | Planned |
| Recoverable expression parsing | Planned replacement |

The current `src/queries.ts` parses an obsolete JSON expression model. The
final language below is raw text and requires a new typed parser.

## Expression types and roots

The language has distinct numeric and Boolean expression types.

- Numbers, counter reads, arithmetic operators, and rounding functions produce
  numeric values.
- Comparisons and state or copy query actions produce Boolean values.
- `!`, `&`, and `|` operate on Boolean expressions.
- A query attribute must resolve to a Boolean expression.
- The right side of `label += expression` must resolve to a numeric expression.
- A conditional condition is Boolean and every value branch is numeric.

WIC does not coerce numbers to Booleans or Booleans to numbers. For example,
`1 < gold < 5` is invalid because the first comparison is Boolean. Write:

```text
1 < gold & gold < 5
```

## Counter references

An unquoted counter name may be broader than a JavaScript identifier, but it
must remain distinguishable from:

- numeric literals;
- whitespace;
- expression operators and delimiters;
- function names and call syntax; and
- the `${...}` action form.

Leading `@` characters are dynamic-scope selectors and are not part of the
underlying label. `copy` is reserved for the contribution directive and cannot
be a counter label. `inherit` has no special meaning and may be treated like an
ordinary name when it satisfies the final lexical grammar.

A name containing `-` or another syntax character is a double-quoted counter
reference:

```text
"gold-total" >= 5
"gold-total" += bonus * 2
```

The exact allowed unquoted characters and quoted escaping rules remain an open
grammar decision. The parser must represent counter references as nodes so
dynamic substitution never requires reparsing a generated name.

Repeated reads of the same counter are valid, including several occurrences
on either side of a comparison. The removed JSON parser's self-comparison ban
must not be retained.

## Operators and precedence

From highest to lowest precedence:

| Priority | Syntax | Type |
| --- | --- | --- |
| Highest | Literals, counter reads, actions, function calls, and grouped expressions | Declared operand type |
| | Unary `!` | Boolean to Boolean |
| | Unary `+`, unary `-` | Number to number |
| | `*`, `/` | Numbers to number |
| | Binary `+`, `-` | Numbers to number |
| | `<`, `<=`, `>`, `>=` | Numbers to Boolean |
| | `==`, `!=` | Numbers to Boolean |
| | `&` | Booleans to Boolean |
| | `|` | Booleans to Boolean |
| Lowest | `condition ? value : fallback` | Boolean and numeric branches to number |

Multiplication, division, addition, and subtraction associate left to right.
Conditional expressions associate right to left. WIC's single `&` and `|` are
logical operators; the language has no bitwise operators.

Queries are raw text:

```html
selectable="${selected:#choice1} & (gold >= 5 | wood * 3 / 2 + 2 <= 2)"
```

They are not JSON strings and do not use named operators such as `and`, `or`,
`lte`, or `eq`.

## Arithmetic functions and division

The numeric language provides:

```text
ceil(value, places)
floor(value, places)
round(value, places)
```

`places` is a nonnegative integer and defaults to zero. The function applies at
the exact point where it appears, so these differ:

```text
ceil(a / b, 2) / c
ceil(a / b / c, 2)
```

`ceil` rounds toward positive infinity, `floor` toward negative infinity, and
`round` selects the nearest value with halfway ties away from zero:

```text
round(1.21, 1)  -> 1.2
round(1.25, 1)  -> 1.3
round(-1.21, 1) -> -1.2
round(-1.25, 1) -> -1.3
```

At evaluation time, replace a zero divisor, including negative zero, with `1`.
Thus `10 / 0` is `10` and `0 / 0` is `0`. An enclosing rounding function runs
after that substitution.

Overflow and non-finite results from operations other than zero division remain
an open decision.

## Actions

An action is `${action:selector}`. Unary `!` can negate the resulting Boolean
operand:

```text
!${freeze:#choice1}
```

The scanner finds the action's matching `}` while respecting CSS quoted text,
escapes, comments, brackets, and nested selector constructs. It must not stop at
a brace that belongs to quoted or escaped selector text.

State-reading actions are:

| Action | Result |
| --- | --- |
| `${selectable:selector}` | The target instance's live selectable state |
| `${freeze:selector}` | The target instance's live freeze state |
| `${hide:selector}` | The target instance's live hide state |
| `${select:selector}` | The target instance's live select state |
| `${selected:selector}` | The target instance's live selected state, including forced selection |

State actions read the target's stored current value, including during a
feedback cycle. They do not recursively evaluate the target's query. Their
selectors bind once, but their values remain reactive as described in
[State and reactivity](reactivity.md#selection-and-instance-states).

Only expanded instances are eligible state targets. A missing, malformed, or
wrong-kind target removes that action operand. Negating a missing action does
not manufacture a Boolean value. Any query or contribution condition may read
these states from any expanded instance in the document through the common
bound-selector rules. Ordinary elements and `wic-copy` do not acquire live
state by carrying similarly named attributes.

Query-copy actions are:

| Action | Source attribute |
| --- | --- |
| `${copyfreeze:selector}` | `freeze` |
| `${copyhide:selector}` | `hide` |
| `${copyselectable:selector}` | `selectable` |
| `${copyselect:selector}` | `select` |

There is no generic query `${copy:...}` action. [Copying](copying.md#query-copying)
defines valid sources, expression insertion, and cycles.

## Contribution-list syntax

The `selected` value is a semicolon-separated list:

```html
selected="gold += 2; copy:{#base, #extra}; wood += bonus * 2 + extra"
```

A direct entry is:

```text
counter-label += numeric-expression
```

This declares the instance's one current contribution expression for that
label. `+=` is declarative; it does not repeatedly mutate a stored number.
Configuration precedence chooses one effective expression per label.

A copy entry is:

```text
copy:selector
copy:{selector, selector}
```

Its source and merge behavior belong to
[Contribution copying](copying.md#contribution-copying).

Only top-level semicolons split entries. Semicolons inside counter-name quotes,
action braces, parentheses, or selector syntax do not split. Copy-list commas
are likewise recognized only at their copy-list level.

An invalid direct entry is omitted without discarding valid sibling entries.
Attribute presence remains governed by
[Configuration](configuration.md#attribute-presence).

## First-match conditional values

A numeric contribution may select the first matching value:

```text
condition1 ? value1 : condition2 ? value2 : fallback
```

This parses as:

```text
condition1 ? value1 : (condition2 ? value2 : fallback)
```

The final fallback is mandatory. At runtime, the first true condition supplies
the result; if none is true, the fallback does. Only the chosen value branch is
evaluated.

Recover a structurally recognizable chain as follows:

- removing a complete invalid condition also removes its associated value and
  continues with the right branch;
- an invalid associated value likewise continues with the right branch;
- an invalid final fallback invalidates the entire contribution; and
- an unclosed delimiter or missing `:` cannot assume a branch boundary and
  follows ordinary syntax-error recovery.

Static dependency validation still inspects every condition and branch,
including ones not currently selected.

## Summed conditional values

`sumif(...)` evaluates every condition and sums all matching values:

```text
wood += sumif(
	${selected:#choice1} ? bonus * 2 + extra :
	${selected:#choice2} & gold >= 5 ? bonus * 2 :
	1
)
```

All conditions read one state and counter snapshot. Only values for true
conditions are evaluated. The final fallback is used only if no condition is
true; it is not added to matching values and is not used merely because their
sum equals zero.

An invalid condition or associated value removes that case. An invalid final
fallback invalidates the whole contribution. Dependency analysis includes all
conditions, values, and the fallback.

Outside `sumif`, an ordinary conditional stops at its first true condition.

## Error recovery

The parser builds typed nodes and returns only surviving structures. It reports
diagnostics using the original source locations.

For query expressions:

- Invalid arithmetic invalidates its containing comparison. WIC must not drop
  arbitrary arithmetic tokens and reinterpret a different equation.
- When Boolean operand boundaries remain clear, omit an invalid operand and
  preserve valid siblings.
- One surviving Boolean operand has its own value; an enclosing `!` negates it.
- No surviving operands means no expression, not `true` or `false`.
- Broken grouping or another error that destroys reliable operand boundaries
  invalidates the whole query configuration.
- Missing copies and invalid action targets follow the same operand omission
  rules.

Omitting an invalid `&` operand can make the surviving query easier to satisfy.
That is accepted recovery behavior and makes clear diagnostics essential.

Contribution entry and conditional recovery follow their dedicated sections
above. Errors in one attribute do not stop parsing other attributes or
instances.

## Serialization requirements

Normalization prints a tree without changing its parse:

- retain or add parentheses required by precedence;
- print copied expressions as complete operands;
- quote any counter name whose generated spelling would otherwise parse as
  arithmetic or another token; and
- retain unresolved leading `@` references in reusable `wic-copy` output.

Generated text is never reparsed to discover dynamic identity. Substitution
updates typed counter or target nodes directly.

## Open language decisions

- Define the complete unquoted counter-name character set.
- Define quoted counter-name escape syntax and canonical serialization.
- Define overflow and other non-finite arithmetic behavior beyond the settled
  zero-divisor rule.
