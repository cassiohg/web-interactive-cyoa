# Open specification decisions

This index records remaining public behavior boundaries and explicitly
deferred work, not missing implementation permission. Earlier boundaries
come from [last-context2.md](../../docs/last-context2.md#remaining-specification-boundaries)
and the original reset and insertion design; settled changes are recorded in
the owning pages. Clarify a remaining boundary when implementation depends on
it; ordinary internal choices may follow the project design.

Do not silently turn a recommendation, an example, or an older implementation
accident into an additional agreed rule. These gaps do not reopen established
merging, first-match targeting, parent-only scopes, missing-scope substitution,
attribute presence, or copy/counter-contribution cycle prohibition.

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

General state-cycle validation is explicitly deferred. Its future dependency
model must preserve supported prospective limits. It does not block the
current runtime: the [propagation policy](state.md#reactive-propagation)
allows non-settling updates with browser yielding and diagnostics.

Selection priority, defaults, freezing, DOM reflection, and counter contexts
are settled in [state.md](state.md); they are no longer open conflict-policy
questions. Existing structural cycle checks and granular recovery remain
required. No general convergence or event-order guarantee is implied.

Owner: [state-feedback cycles](cycles.md#state-feedback-cycles).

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
