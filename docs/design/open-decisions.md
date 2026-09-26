# Open specification decisions

This index identifies unspecified public behavior and deferred work. Clarify
a listed boundary when implementation depends on it; ordinary internal choices
may follow the project design. Recommendations, examples, and incidental
implementation behavior do not add requirements.

The owning pages define configuration merging, first-match targeting,
parent-only scopes, missing-scope substitution, attribute presence, and
copy/counter-contribution cycle prohibition.

## Lexical boundaries

Specify the complete unquoted-label character rule, quoted-name escapes, and
numeric literal forms, including ambiguous numeric spellings. The expression
language requires broad WIC labels distinct from numbers, leading dynamic `@`
prefixes, protected syntax, and double quotes for names containing characters
such as `-`. Do not assume JavaScript's identifier or literal grammar.

Owner: [expressions](expressions.md#counter-labels).

## Duplicate declarations

The winner for repeated direct entries of the same label, and the handling of
repeated separate `copy:` directives in one attribute, are unspecified.
Precedence is defined for later sources within one grouped copy list and the
four template/instance declaration layers.

The winner when different authored labels collapse to the same dynamic
counter name is also unspecified. Naming collisions are the designer's
responsibility; no automatic collision-repair feature is implied.

Owners: [merging](configuration.md#contributions),
[copying](copying.md#contribution-copies), [scopes](scopes.md#missing-scopes-and-collisions).

## Numeric limits

Choose the policy for overflow and other non-finite arithmetic results beyond
division by zero, and any precision limits for decimal rounding. The zero
divisor substitution, rounding directions, halfway behavior, nonnegative
integer decimal-place count, and default of zero are specified in the
owning section.

Owner: [division and rounding](expressions.md#division-and-rounding).

## Prospective state actions

Specify which instance-state reads reflect hypothetical selection during a
`selectable` preview. The preview uses hypothetical counter totals, consistent
counter reads, one candidate contribution, and dependency-ordered calculation.

Owner: [prospective selection](state.md#prospective-selection).

## State feedback

General state-cycle validation is deferred. Its dependency model must preserve
supported prospective limits. The [propagation policy](state.md#reactive-propagation)
allows non-settling updates with browser yielding and diagnostics.

Selection priority, defaults, freezing, DOM reflection, and counter contexts
are defined in [state.md](state.md). Structural cycle checks and granular
recovery are required. No general convergence or event-order guarantee is
implied.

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
expanded DOM, and listener. No reset API or syntax is specified.

Owner: [reset](state.md#reset).

## Later insertions

Choose how later instances are detected and expanded: Custom Elements, DOM
observation, an explicit API, or a combination. The existing single startup
scan does not observe insertions. This planned feature does not imply
automatic rebinding after moves, ID edits, or source-attribute edits.

Owner: [build and runtime](build-and-runtime.md#later-insertions).
