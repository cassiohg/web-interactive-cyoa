# Open behavioral decisions

This index records known unresolved choices within explicitly required or
planned behavior, plus the deferred state-feedback check. Clarify a listed
choice when work depends on it. It does not enumerate every unsupported input
or turn incidental implementation behavior into a requirement.

## Lexical boundaries

Specify the complete unquoted-label character rule, quoted-name escapes, and
numeric literal forms, including ambiguous numeric spellings.

Owner: [counter labels and grammar](expressions.md#counter-labels).

## Duplicate declarations

The winner for repeated direct entries of the same label, the handling of
repeated separate `copy:` directives in one attribute, and the winner when
different authored labels collapse to the same dynamic counter name are unspecified.

Owners: [merging](configuration.md#contributions),
[copying](copying.md#contribution-copies), [name collisions](scopes.md#missing-scopes-and-collisions).

## Numeric limits

Choose the policy for overflow and other non-finite arithmetic results beyond
division by zero, and any precision limits for decimal rounding.

Owner: [division and rounding](expressions.md#division-and-rounding).

## Prospective state actions

Specify which instance-state reads reflect hypothetical selection during a
`selectable` preview.

Owner: [prospective selection](state.md#prospective-selection).

## State feedback

The dependency model for general state-cycle validation is deferred.

Owner: [state-feedback cycles](cycles.md#state-feedback-cycles).

## Empty-source diagnostics

Fine-grained diagnostics for copying a deliberately empty attribute versus an
absent source attribute are undecided.

Owner: [copy omission](diagnostics.md#copy-omission).

## Reset

Choose the user trigger, the mutable state values saved/restored directly,
and when the initial snapshot is captured relative to first reactive evaluation.

Owner: [reset](state.md#reset).

## Later insertions

Activation and detection of later instances remain unresolved. Candidate
mechanisms are recorded in [technical runtime design](../technical/runtime.md#later-insertions).
A public activation API, if chosen as part of that work, would require a
behavioral definition; none is currently specified.

Owner: [later insertions](runtime.md#later-insertions).
