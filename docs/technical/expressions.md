# Expression representation and parsing design

This page owns expression representations and parser integration. The
[expression specification](../behavior/expressions.md),
[contribution syntax](../behavior/contributions.md), and
[recovery rules](../behavior/diagnostics.md) own accepted inputs and results.

## Feature status

| Subfeature | Status |
| --- | --- |
| Current JSON query validation | Implemented; syntax verified |
| Plain expression grammar and typed expression nodes | Planned |
| CSS-targeted state actions and explicit query-copy actions | Planned |
| Arithmetic, division rule, and decimal rounding | Planned |
| Live Boolean and numeric evaluation | Planned |

## Current parser

**Source:** [src/queries.ts](../../src/queries.ts), `QueryExpression`,
`ActionExpression`, and `parseQueryValue()`.

The implemented format is decoded JSON: action strings, Boolean-operation
arrays, and counter-comparison objects. `parseQueryValue()` checks these values
recursively, returns a surviving `QueryExpression` or `undefined`, and accepts
an optional action resolver that can omit or replace a checked action. Original
paths are passed through validation so filtering does not renumber diagnostics.
No live query evaluation is implemented.

Current actions are `inherit`, `selected`, `hidden`, and `locked`; current
comparison names are `lt`, `gt`, `lte`, `gte`, `eq`, and `neq`. `not` uses its
first operand. Current code reserves `inherit` and rejects a comparison of a
counter with itself. These describe the existing parser and its syntax tests;
they do not implement the specified plain-expression grammar, protected `copy`
label, or repeated counter reads.

The [configuration cache](initialization.md#current-configuration-cache)
connects this parser to DOM attributes and ancestor inheritance.

## Planned representation

Use typed Boolean and numeric expression nodes under the
[architecture boundaries](../technical-design.md#architecture-boundaries).
Represent copied queries as whole expression subtrees so insertion preserves
the [copy grouping contract](../behavior/copying.md#query-copies).

Keep bound counter names in counter-reference nodes. Never substitute a
generated name into raw arithmetic text and reparse its punctuation as
operators. Serialization from nodes must satisfy the
[inspector-output contract](../behavior/initialization.md#inspector-output).

Parsing and evaluation are separate stages. Shared reusable syntax can be
cleaned before consumer resolution; consumer-dependent validation works on
resolved forms under the [saved configuration model](initialization.md#saved-forms).
No arbitrary JavaScript evaluator is part of the expression implementation.

## Scanner boundaries

Implement delimiter-aware scanning for [actions](../behavior/expressions.md#action-scanning),
[contribution declarations](../behavior/contributions.md#declarations), and
[copy-source lists](../behavior/copying.md#contribution-copies). Splitting on
every brace, comma, or semicolon cannot implement those syntax contracts.
Concrete lexer/parser interfaces remain implementation work; the unresolved
[lexical rules](../behavior/open-decisions.md#lexical-boundaries) must be settled
when the parser depends on them.
