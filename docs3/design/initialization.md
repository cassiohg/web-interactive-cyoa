# Initialization pipeline

This file owns ordering across template expansion, identity assignment,
configuration parsing, target binding, copy expansion, validation,
normalization, helper writes, and reactive startup.

**Dependencies:** [Architecture](architecture.md) owns document readiness and
the Solid root. Every other feature file owns the behavior of its phase.

## Feature status

| Subfeature | Status |
| --- | --- |
| Document-ready auto-start in one Solid root | Implemented |
| Existing expansion/configuration/click sequence | Implemented legacy baseline |
| Final ten-phase pipeline | Planned replacement |
| Later inserted instance initialization | Planned separately |

**Current implementation:** [src/index.ts](../../src/index.ts), `start()`,
currently expands templates, initializes legacy declarations, validates legacy
counter references, and registers click handling. It must be reorganized for
the target pipeline below.

## Required phase order

### 1. Expand structure and mark instances

Discover all templates before expansion, expand the complete initial document,
apply ordinary defaults, resolve placeholders and replacements, and recursively
expand nested instances.

Preserve template-side and instance-side configuration declarations separately
for later merging. Add an internal marker to every successfully expanded
instance. Do not give `wic-copy` an instance marker.

**Owner:** [Templates](templates.md).

### 2. Finalize IDs

Assign automatic IDs to expanded instances where needed. Resolve `@`-prefixed
authored IDs on instances and ordinary live elements from outer scopes inward.
A descendant must never observe an ancestor's unfinished ID.

After this phase, no later WIC operation may change a processed ID.
`wic-dynamic-id` is explicitly forbidden from writing `id`.

**Owner:** [Dynamic identity](dynamic-scope.md).

### 3. Discover configuration owners

Collect every marked expanded instance and every `wic-copy` in the completed
DOM. Discovery after expansion allows definitions introduced by templates and
makes source declaration order irrelevant.

Record attribute presence even when text is empty.

**Owners:** [Configuration](configuration.md) and
[Copying](copying.md#wic-copy).

### 4. Parse reusable recipes

Parse template, instance, and `wic-copy` declaration text into typed cleaned
trees. Apply syntax-local error recovery without resolving receiver-specific
dynamic counter names.

Cache empty results so a later reference does not reread the DOM or repeat
diagnostics.

**Owners:** [Configuration](configuration.md#saved-forms) and
[Expressions](expressions.md).

### 5. Bind selector targets

Resolve every state-action, copy, and `wic-dynamic-id` selector for its resolved
consumer. Dynamic standalone ID targets use the final IDs from phase 2 and the
consumer's ancestor scopes. Selectors reached through reusable recipes bind
independently for each receiver without mutating the source recipe.

Binding occurs while configuration attributes still contain authored text. A
selector such as an attribute selector therefore sees a stable pre-normalized
DOM. Save each consumer's first match and eligibility result; do not retarget
later.

For `wic-dynamic-id`, bind both destination and source now but defer assignment.

**Owners:** [Copying](copying.md#common-target-selection) and
[Dynamic identity](dynamic-scope.md#dynamic-targets).

### 6. Build effective configurations

For each consumer:

1. merge template-side and instance-side query sources;
2. build each consumer's structural copy graph from bound source references;
3. reject all participating structural copy-cycle references;
4. expand surviving query and contribution copies into independent trees;
5. apply the four-tier contribution precedence; and
6. resolve dynamic counter nodes against the receiver's ancestors.

Dynamic target nodes were substituted and bound per consumer in phase 5. Phase
6 reuses those saved bindings and does not perform browser lookup again.

Copy expansion uses cleaned recipes, never source runtime state or a source's
already resolved dynamic names.

**Owners:** [Configuration](configuration.md#template-and-instance-merging),
[Copying](copying.md), and [Dynamic identity](dynamic-scope.md).

### 7. Validate numeric dependencies

After every instance has an effective resolved configuration, build the global
counter dependency graph. Include every counter read in arithmetic and every
conditional branch, regardless of current selection or condition result.

Reject every cyclic contribution entry deterministically while preserving
unrelated entries. Do not validate unused `wic-copy` numeric recipes as live
contributors.

**Owner:** [State and reactivity](reactivity.md#counter-dependency-validation).

### 8. Save and normalize

Save immutable cleaned recipes and resolved configurations, including empty
presence records. Rewrite processed configuration attributes to canonical
plain text:

- instances display resolved configuration;
- `wic-copy` displays cleaned reusable configuration; and
- empty results keep an empty present attribute.

No selector bound in phase 5 is recalculated after this rewrite.

**Owner:** [Configuration](configuration.md#normalization).

### 9. Apply `wic-dynamic-id`

In document order, read each previously bound source's complete final ID and
assign it to the destination attribute. The last helper writing one destination
attribute wins.

Skip invalid or unavailable operations without disturbing saved configuration.

**Owner:** [Dynamic identity](dynamic-scope.md#wic-dynamic-id).

### 10. Start interaction and reactivity

Create live state, counter, contribution, and query computations from saved
resolved configurations. Seed `selected` from its existing class, run the first
reactive evaluation and selection reconciliation, and apply the initial
`selected`, `frozen`, and `forceSelected` classes and native `hidden` attribute.

Record the five live state values as the transition-log baseline without
logging an initial snapshot. Only then activate the document click handler.
The handler may be registered earlier, but it must ignore clicks until this
initial pass and baseline are complete. The future reset snapshot timing
remains a separate open decision.

**Owner:** [State and reactivity](reactivity.md).

## Ordering invariants

The implementation may subdivide phases internally, but it must preserve these
observable constraints:

- The complete template registry exists before any instance expands.
- Structural expansion finishes before ancestor scope lookup.
- An ancestor's ID is final before a descendant uses it.
- Reusable syntax is parsed once and does not bind dynamic counter identity at
  its source.
- CSS targets bind before configuration normalization.
- Structural copy cycles are rejected before recursive copy expansion.
- Effective contribution precedence and dynamic identity are known before
  numeric cycle validation.
- All configuration validation finishes before reactive evaluation starts.
- `wic-dynamic-id` writes cannot invalidate final IDs or earlier target binding.
- WIC accepts no clicks before the first reactive pass and state-log baseline
  are complete.

## Failure isolation

A recoverable failure omits only the smallest structure whose boundaries remain
unambiguous. It does not stop initialization of unrelated attributes, elements,
or instances.

Diagnostics retain authored source locations through template merging, copy
expansion, dynamic resolution, and consumer-specific validation. Errors are not
saved as configuration values and are not repeated by cache reuse.

## Save-once boundary

The pipeline runs once for the initial document. After phase 10:

- source attribute edits do not reparse configuration;
- source recipe edits do not update existing copies;
- class or DOM changes do not retarget actions;
- ID edits do not change dynamic counter identities; and
- reset reuses the same saved recipes and resolved configurations.

Automatic initialization of later inserted instances remains the open feature
in [Architecture](architecture.md#dynamic-instance-insertion). It must define
how new nodes join existing scopes and dependency graphs without silently
rerunning this pipeline over initialized content.
