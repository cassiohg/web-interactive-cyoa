# Saved configuration and initialization

This page owns saved forms, binding lifetime, initialization order, and DOM
normalization. [Architecture](architecture.md) owns document readiness and
runtime lifetime. For configuration content, read only the relevant
[configuration](configuration.md), [copy](copying.md), or [scope](scopes.md)
contract.

## Feature status

| Subfeature | Status |
| --- | --- |
| Parse once and reuse initial configuration | Implemented for the current format; syntax verified previously |
| Separate reusable/resolved forms | Planned |
| Final-ID and target-binding phases | Planned |
| Inspector normalization and helper assignment stage | Planned |

Inspect [src/index.ts](../../src/index.ts), `start()`, and
[src/logic.ts](../../src/logic.ts), `initializeLogic()` and
`initialConfigurations`. The existing cache is a starting point, not the
two-form model specified here.

## Saved forms

Preserve two forms for a configured element:

| Form | Contents and use |
| --- | --- |
| Reusable | Parsed, cleaned declarations before consumer-dependent substitutions; retains dynamic references and information needed to resolve copies for another consumer |
| Resolved | Effective configuration after copies, dynamic substitutions, merges, and validation for a receiving instance; supplies runtime behavior |

An instance's reusable form includes its effective template/instance merge.
Preserve the declaration layers and provenance needed to apply that merge
correctly for the consumer; a flattened display string is not sufficient.

Keep [mutable instance states](state.md#state-constraints) separate from both
saved configuration forms. Queries and bindings remain saved configuration
while query results and selection change during runtime.

Copies always read saved reusable data, whether their source is `wic-copy` or
another instance. They never reparse the source's current DOM attribute or
borrow its consumer-bound resolved configuration. A source may display
`"monday__my-week1__gold"` while its reusable recipe retains `@gold`; Tuesday's
consumer binds the recipe to Tuesday's scope.

Syntactic errors can be removed from reusable data. Missing dynamic targets
and dependency errors may be specific to one consumer; remove them from that
consumer's resolved form without corrupting the source or another consumer.
Copying does not evaluate a recipe or depend on whether its source instance
is selected; explicit state references inside that recipe still retain their
normal meaning.

Remember processing even when no expression survives. Empty or unusable
configuration must not trigger repeated parsing, repeated initial errors, or
rereading normalized DOM attributes. Error objects are not saved as runtime
configuration; retain the authored provenance needed for
[diagnostics](diagnostics.md#diagnostic-content).

## Initialization order

The observable phases are:

1. Complete template expansion and apply template declarations while
   preserving configuration layers. Establish the final nested DOM, then
   finalize IDs from outer scopes inward.
2. Parse reusable declarations and bind selector targets throughout the
   completed DOM while configuration attributes still have pre-normalization
   values. Discover sources introduced by expansion as well as authored ones.
3. Finish copy processing, dynamic substitutions, merges, and contextual
   validation; save resolved configurations.
4. Rewrite query and contribution attributes from their saved forms.
5. Apply previously bound `wic-dynamic-id` assignments.

Sources may precede or follow consumers. All target lookups observe the same
phase: after final IDs exist and before normalization or helper writes can
change selector-visible attributes. Do not normalize one element while
another element's initial target lookup is still pending. Only elements
surviving template expansion can be discovered.

Within these phases, [copy-cycle analysis](cycles.md#copy-cycles) examines bound
references before recursive copy expansion. Then effective contribution
validation follows copying, dynamic binding, and precedence. This ordering
does not require trying to expand a cyclic definition first. References in
copies retain the receiving context; a forward source does not have to be
fully initialized before its reusable declaration is available.

Runtime evaluation uses the resulting saved configuration. Final IDs already
exist before the first reactive evaluation or
[state-transition log](diagnostics.md#state-transition-logging). Live updates
follow the [propagation policy](state.md#reactive-propagation) without requiring
convergence to complete configuration initialization. This phase contract
does not settle [initial state snapshot timing](open-decisions.md#reset).

## Inspector output

After saving, rewrite configuration attributes to show retained content:

- Instances display resolved configuration.
- `wic-copy` displays cleaned reusable configuration, retaining substitutions
  that need a future consumer.
- Serialize expression/contribution text with enough parentheses and quoted
  counter names to preserve meaning.
- Preserve every supplied attribute even if nothing remains to serialize.

Do not rewrite template declarations as a side effect of configuring an
instance. The saved representation remains authoritative for evaluation and
future copies; inspector text is an output, not a new source of truth.

## Binding lifetime

Save configuration during initialization. Later source-attribute edits do not
update existing copies. Moving an instance or editing an ID does not implicitly
rebind its saved scopes and targets. Class, attribute, or state changes do not
retarget actions, but state actions read the changing state of the originally
bound instance.

Expressions and bindings remain fixed while counter values and instance
states change. [Reset](state.md#reset) reuses saved configuration.
[Automatic insertion discovery](architecture.md#later-insertions) is separate;
this design does not introduce an observer-based reparse or a public restart.
