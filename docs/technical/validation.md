# Validation and diagnostics design

This page owns dependency graph mechanics and diagnostic provenance handling.
Behavioral owners define [structural rejection](../behavior/cycles.md) and
[recovery and console output](../behavior/diagnostics.md).

## Cycle status

| Subfeature | Status |
| --- | --- |
| Simple counter-reference cycle rejection | Implemented for supported declarations; verification covers those declarations |
| Contextual copy cycles across attributes | Planned |
| Dependencies in arithmetic, conditions, and every value branch | Planned |
| General state-feedback cycle checks | Deferred |

## Diagnostic status

| Subfeature | Status |
| --- | --- |
| Log errors and retain independent valid content | Implemented for supported syntax; verification covers that syntax |
| Expression-language recovery and source/consumer diagnostics | Planned |
| Attribute-preserving normalized results | Planned |
| Logs for actual transitions of all five instance states | Planned |
| Prolonged-update warnings | Planned |

**Sources:** [src/queries.ts](../../src/queries.ts), `parseQueryValue()`;
[src/logic.ts](../../src/logic.ts), `initializeLogic()`, `resolveSelected()`,
`resolveQueryAction()`, `validateCounterDependencies()`, `findCounterComponents()`,
and `counterContributionOrigins`.

## Current counter validation

`validateCounterDependencies()` runs from `start()` after current instance
configuration. It gathers string-valued contribution references into a
counter-label graph. `findCounterComponents()` uses discovery positions,
low links, a pending stack, and active membership to identify strongly
connected components before any contribution is removed. Rejection prunes
consumer-local and effective cached contributions using their saved origins.
The current smaller language has no contextual copy graph or expression tree
with arithmetic and conditional branches.

## Copy graph

The planned copy graph represents each declaration as an element plus an
attribute, retaining the receiving context for dynamic target resolution.
Edges are surviving bound copy references, including cross-attribute actions.
Construct and analyze this graph before recursive expansion in the
[initialization pipeline](initialization.md#initialization-pipeline).
The [copy-cycle definition](../behavior/cycles.md#copy-cycles) determines which
references to reject; graph node/edge storage must preserve enough provenance
for that rejection and its diagnostics.

## Contribution graph

Build the planned counter graph from effective expressions after consumer
binding and precedence. Expression traversal must implement the complete
[dependency definition](../behavior/cycles.md#contribution-dependencies),
including branches that are not currently active. Keep links from effective
entries back to authored source locations and consuming instances.

Identify all cycles before applying removals. Structural graph traversal can
run in `O(V + E)` for its nodes and edges; selector lookup, contextual
instantiation, and expansion have separate costs. Validation belongs to
configuration initialization, not live counter updates. Bound references and
saved expressions allow these graphs to remain fixed during evaluation.
No Boolean fixed-point solver is specified.

## Diagnostic provenance

Retain original element, attribute, value, and declaration-location data
through parsing, copying, merging, and validation until reporting is complete.
The required console contents belong to
[diagnostic content](../behavior/diagnostics.md#diagnostic-content).
Do not derive authored locations from filtered operand indices or normalized
DOM strings. [Saved-form caching](initialization.md#saved-forms) owns completed
empty results and avoids repeating initial errors on reuse.

State-transition instrumentation and prolonged-update detection integrate with
[runtime scheduling](reactivity.md#propagation-and-reset). The prolonged-update
observation budget is an implementation detail; no specific threshold is
selected by the behavioral warning requirement.
