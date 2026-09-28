# Initialization and configuration lifetime

This page owns observable initialization order, DOM normalization, and binding
lifetime. [Copying](copying.md#sources-and-receiving-context) owns reusable recipe
semantics. Internal saved forms and processing passes belong to the
[technical design](../technical/initialization.md).

## Initialization order

The observable phases are:

1. Complete template expansion and apply template declarations while preserving
   the layers needed for [configuration merging](configuration.md#template-and-instance-merging).
   Establish the final nested DOM, then finalize IDs from outer scopes inward.
2. Discover and bind targets throughout the completed DOM, including sources
   introduced by expansion. Lookups see final IDs and the configuration
   attributes' pre-normalization values.
3. Finish copies, consumer-dependent substitutions, merges, and contextual
   validation to determine each receiving instance's effective configuration.
4. Rewrite query and contribution attributes for [inspector output](#inspector-output).
5. Apply the previously bound [native attribute assignments](dynamic-id.md#assignment-order).

Sources may precede or follow consumers. All target lookups observe the same
phase, before normalization or helper writes can change selector-visible
attributes. Only elements surviving template expansion can be discovered.
Detached clone ancestry does not determine final dynamic scope.

Final IDs exist before the first reactive evaluation or
[state-transition log](diagnostics.md#state-transition-logging). Live updates
follow the [propagation policy](state.md#reactive-propagation); reaching a stable
state is not a prerequisite for configuration initialization to finish.
[Initial reset-snapshot timing](open-decisions.md#reset) is unspecified.

## Inspector output

After resolving configuration, rewrite attributes to show retained content:

- Instances display their resolved configuration.
- `wic-copy` displays cleaned reusable configuration, retaining substitutions
  that need a future consumer.
- Serialize expression/contribution text with enough parentheses and quoted
  counter names to preserve meaning.

Retain [supplied attributes](configuration.md#attributes-and-presence), using
an empty string when no content survives. Do not rewrite template declarations
as a side effect of configuring an instance.

## Binding lifetime

Configuration and target bindings are fixed during initialization. Later
source-attribute edits do not update existing copies. Moving an instance or
editing an ID does not implicitly rebind its scopes and targets. Class,
attribute, or state changes do not retarget actions, but state actions read
the changing state of the originally bound instance.

Expressions and bindings remain fixed while counter values and instance
states change. Current DOM ancestry and attribute presence still determine
[click eligibility](state.md#click-selection); that lookup does not reparse
configuration. [Reset](state.md#reset) and
[automatic insertion discovery](runtime.md#later-insertions) have their own contracts.
Observer-based reparsing is outside this design.
