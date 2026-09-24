# Contributions and conditional amounts

This page owns contribution declarations, live numeric replacement, conditional
values, and `sumif`. Read [expressions](expressions.md) for numeric/Boolean
grammar, [configuration](configuration.md#contributions) for merging, and
[cycles](cycles.md#contribution-dependencies) for dependency validation.
Selection previews belong to [state](state.md#prospective-selection).

## Feature status

| Subfeature | Status |
| --- | --- |
| Contribution text and arithmetic values | Planned |
| Live totals and contribution deltas | Planned |
| First-match conditions and `sumif` | Planned |
| Prospective dependency-ordered evaluation | Planned |

Inspect [src/logic.ts](../../src/logic.ts), `resolveSelected()` and
`validateCounterDependencies()`, for existing configuration plumbing. No live
counter or conditional evaluator exists in the current source.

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

Whitespace may improve readability. Split only at top-level semicolons,
protecting quoted counter names, action/copy braces, function parentheses,
and quoted or escaped selector content. An attribute selector containing `;`
must remain intact. Counter destinations and references use
[label rules](expressions.md#counter-labels), including dynamic names.

`+=` declares this instance's current amount; it is not a command to repeatedly
add the whole amount on every update. Merging chooses one effective expression
per label. Duplicate direct entries do not implicitly sum; their winner is
[not yet specified](open-decisions.md#duplicate-declarations).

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

The effects of hiding, freezing, and forced selection on counter participation
follow the [selection rules](state.md#state-constraints). Contribution amounts
remain live for every instance whose actual `selected` state is true.

Ordinary contribution conditions use actual current totals. Their numeric
reads and values in a `selectable` preview use the
[hypothetical evaluation context](state.md#prospective-selection). Saved
expressions remain fixed while values change.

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

The chain is right-associative:

```text
condition1 ? value1 : (condition2 ? value2 : defaultValue)
```

Use the first true condition's value, or the final fallback if none matches.
The fallback is mandatory. Evaluate only the chosen value branch. Conditions
and chosen amounts update reactively as their inputs change.

If validation removes an entire condition or its associated left value is
invalid, discard that case and use the right branch. A chain continues to the
next case or final fallback. Log rejected content. An invalid final fallback
invalidates the entire contribution.

This recovery requires recognizable boundaries. Missing delimiters or a
missing `:` are syntax errors; do not guess where branches begin or end.
An invalid operand removed from a condition follows ordinary
[Boolean recovery](diagnostics.md#query-recovery); the case disappears only
when no condition survives or its value is invalid.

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

An invalid condition or associated value removes that case. An invalid final
fallback invalidates the entire contribution. Validate every surviving case
and fallback for [cycles](cycles.md#contribution-dependencies), regardless of
which cases currently match.

Outside `sumif`, conditional chains keep first-match behavior. Numeric
conditionals can compose through arithmetic, for example
`(condition1 ? value1 : 0) + (condition2 ? value2 : 0)` where the named
conditions stand for Boolean expressions and values for numeric expressions.
