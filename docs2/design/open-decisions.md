# Open specification decisions

These are public behavior boundaries, not missing implementation permission.
The six language/runtime items below remain unsettled in
[`last-context2.md`](../../docs/last-context2.md#remaining-specification-boundaries).
Reset and insertion questions survive from the original design. Clarify the
relevant boundary when implementation depends on it; ordinary internal
choices may follow the project design.

Do not silently turn a recommendation, an example, or an older implementation
accident into an additional agreed rule. These gaps do not reopen established
merging, first-match targeting, parent-only scopes, missing-scope substitution,
attribute presence, or structural cycle prohibition.

## Lexical boundaries

Finalize the complete unquoted-label character rule, quoted-name escapes, and
numeric literal forms, including ambiguous numeric spellings. The settled
commitments are broad WIC labels distinct from numbers, leading dynamic `@`
prefixes, protected syntax, and double quotes for names containing characters
such as `-`. Do not assume JavaScript's identifier or literal grammar.

Owner: [expressions](expressions.md#counter-labels).

## Duplicate declarations

The winner for repeated direct entries of the same label, and the handling of
repeated separate `copy:` directives in one attribute, were not conclusively
settled. Later sources within one grouped copy list and the four
template/instance precedence layers are settled.

The winner when different authored labels collapse to the same dynamic
counter name is also unsettled. Naming collisions remain the designer's
responsibility; no automatic collision-repair feature is implied.

Owners: [merging](configuration.md#contributions),
[copying](copying.md#contribution-copies), [scopes](scopes.md#missing-scopes-and-collisions).

## Numeric limits

Choose the policy for overflow and other non-finite arithmetic results beyond
division by zero, and any precision limits for decimal rounding. The zero
divisor substitution, rounding directions, halfway behavior, nonnegative
integer decimal-place count, and default of zero are already settled.

Owner: [division and rounding](expressions.md#division-and-rounding).

## Prospective state actions

Specify which instance-state reads reflect hypothetical selection during a
`selectable` preview. Hypothetical counter totals, consistent counter reads,
one candidate contribution, and dependency-ordered calculation are settled.
The exact state-action treatment inside that calculation is not.

Owner: [prospective selection](state.md#prospective-selection).

## State feedback

General live feedback through state queries, such as two instances depending
on each other's hidden state, lacks a complete policy. Copy and contribution
cycle rejection do not themselves settle state-mediated feedback. The
surviving requirements for forced selection and constraints also do not
establish a priority when those requirements conflict.

Do not invent convergence, event-order, or state-conflict guarantees. Preserve
the settled counter contexts and state constraints while resolving the
specific interaction needed by an evaluator.

Owners: [state constraints](state.md#state-constraints), [cycles](cycles.md).

## Empty-source diagnostics

Fine-grained diagnostics for copying a deliberately empty attribute versus an
absent source attribute are undecided. Both supply no expression/contributions.
Neither absence becomes a Boolean value, including under negation.

Owner: [diagnostics](diagnostics.md).

## Reset

Choose the user trigger, the mutable state values saved/restored directly,
and when the initial snapshot is captured relative to first reactive
evaluation. Reset must reuse saved configuration and preserve the runtime,
expanded DOM, and listener. No reset API or syntax is specified yet.

Owner: [reset](state.md#reset).

## Later insertions

Choose how later instances are detected and expanded: Custom Elements, DOM
observation, an explicit API, or a combination. The existing single startup
scan does not observe insertions. This planned feature does not imply
automatic rebinding after moves, ID edits, or source-attribute edits.

Owner: [architecture](architecture.md#later-insertions).
