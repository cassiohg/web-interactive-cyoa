# Contributions and conditional amounts

This page owns contribution declarations, live numeric replacement, conditional
values, and `sumif`. Read [expressions](expressions.md) for numeric/Boolean
grammar, [configuration](configuration.md#contributions) for merging, and
[cycles](cycles.md#contribution-dependencies) for dependency validation.
Selection previews belong to [state](state.md#prospective-selection).

## Declarations

`selected` is a semicolon-separated list. Direct entries use
`label += numericExpression`; [copies](copying.md#contribution-copies) use
`copy:`:

```html
<my-choice selected='
	gold += 2;
	copy:{#base, #extra};
	wood += bonus * 2 + extra
'></my-choice>
```

Whitespace may improve readability. Only top-level semicolons separate
entries; semicolons inside quoted counter names, action/copy braces, function
parentheses, and quoted or escaped selector content belong to that content.
An attribute selector containing `;` remains intact. Counter destinations and
references use [label rules](expressions.md#counter-labels), including dynamic names.

`+=` declares this instance's current amount; it is not a command to repeatedly
add the whole amount on every update. Effective declarations are selected by
[configuration precedence](configuration.md#contributions).

## Live amounts and counters

A counter is the total of selected instances' effective contributions and may
be positive or negative. A referenced counter that does not exist has value
zero. Literal finite numeric amounts are fixed; references and arithmetic are
live. Valid zero is a contribution with no effect on the total.

While selected, reevaluate affected expressions when counter/state inputs
change, replace the previous amount, and adjust totals by the difference.
For `wood += bonus * 2`, changing `bonus` from 3 to 4 changes the amount from
6 to 8, increasing global wood by 2. Propagate through dependent contributions
and queries. Deselecting removes the latest amount, not an initial amount.

Selection follows the [state constraints](state.md#state-constraints).
Counter reads follow the receiving [evaluation context](state.md#query-evaluation-contexts).

## First-match conditional values

Use `condition ? value : fallback`. Conditions are Boolean query expressions
and values are numeric expressions:

```html
<my-choice selected='
	wood += ${selected:#choice1} ? bonus * 2 + extra :
		${selected:#choice2} & gold >= 5 ? bonus * 2 :
		1
'></my-choice>
```

The [grammar's associativity](expressions.md#grammar-and-types) groups the chain as:

```text
condition1 ? value1 : (condition2 ? value2 : defaultValue)
```

Use the first true condition's value, or the final fallback if none matches.
The fallback is mandatory. Evaluate only the chosen value branch. Conditions
and chosen amounts update reactively as their inputs change.

Invalid cases follow [conditional recovery](#conditional-recovery).

## Sum of matching cases

`sumif(...)` wraps the same conditional-chain notation but sums every true
case's value:

```html
<my-choice selected='
	wood += sumif(
		${selected:#choice1} ? bonus * 2 + extra :
		${selected:#choice2} & gold >= 5 ? bonus * 2 :
		1
	)
'></my-choice>
```

| Matching cases | Amount |
| --- | --- |
| First only | `bonus * 2 + extra` |
| Second only | `bonus * 2` |
| Both | `bonus * 4 + extra` |
| Neither | `1` |

All conditions read the same counter/state snapshot. Evaluate and sum only
true cases' values, then replace the instance's prior contribution once.
Earlier cases must not change totals used by later conditions.

The final value is used only when no condition matches. It is not an
unconditional addition. If matching values sum to zero, keep zero rather
than choosing the fallback.

Invalid cases follow [conditional recovery](#conditional-recovery).
Structural validation follows [contribution dependencies](cycles.md#contribution-dependencies).

Outside `sumif`, conditional chains keep first-match behavior. Numeric
conditionals can compose through arithmetic, for example
`(condition1 ? value1 : 0) + (condition2 ? value2 : 0)` where the named
conditions stand for Boolean expressions and values for numeric expressions.

## Conditional recovery

For both first-match chains and `sumif`, if validation removes an entire
condition or its associated value is invalid, discard that case. A first-match
chain continues to its right branch; `sumif` retains the other cases. Log
rejected content. An invalid final fallback invalidates the entire contribution.

Recovery requires recognizable boundaries. Missing delimiters or a missing
`:` are syntax errors; do not guess where branches begin or end. Invalid
operands within a condition follow [Boolean recovery](diagnostics.md#query-recovery);
the case disappears only when no condition survives or its value is invalid.
