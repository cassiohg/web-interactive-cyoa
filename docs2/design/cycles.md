# Structural cycle rejection

This page owns copy and counter-contribution dependency validation. Read
[saved forms](initialization.md#saved-forms), [copying](copying.md), and
[merge precedence](configuration.md#template-and-instance-merging) for the data
being checked. [Diagnostics](diagnostics.md) owns error reporting and omissions.

## Feature status

| Subfeature | Status |
| --- | --- |
| Simple counter-reference cycle rejection | Implemented for current declarations; syntax verified previously |
| Contextual copy cycles across attributes | Planned |
| Dependencies in arithmetic, conditions, and every value branch | Planned |

Inspect [src/logic.ts](../../src/logic.ts), `validateCounterDependencies()`,
`findCounterComponents()`, and `counterContributionOrigins`. The current
implementation covers a smaller contribution language and has no final copy
graph. [src/index.ts](../../src/index.ts), `start()`, currently invokes the
dependency pass after instance configuration.

## Shared principles

Copy cycles and contribution cycles are separate and both prohibited
structurally. Include inactive or unreachable surviving branches. Do not try
every Boolean combination or prove that a cycle will converge. Positive
amounts do not exempt a cycle: a smaller positive replacement can lower a
counter and change a condition again.

Find cycles before removing their participating references. Results must not
depend on instance initialization order or the first repeated reference found
by recursion. Preserve unrelated expressions and contributions. A dependency
merely leading into or out of a cycle is not itself a cyclic edge.

Validation belongs to initialization after bindings exist, not to each live
counter update. Graph traversal can identify structural cycles in `O(V + E)`
for the graph's nodes and edges; selector lookup, contextual instantiation,
and expansion have separate costs. No Boolean fixed-point solver is specified.

## Copy cycles

A declaration node is an element plus an attribute. A query-copy action names
its source attribute, so edges can cross attributes:

```text
A.lock -> B.hide -> C.selectable -> A.lock
```

`A.lock -> A.hide` alone is not cyclic. Self-references and multi-element
cycles are rejected when an edge chain returns to the same declaration.
Recursive `selected` contribution copies follow this rule too.

Resolve dynamic targets in the receiving context before deciding the relevant
graph. The same reusable declaration can bind to different targets and cycles
in different scopes. Retain that consumer context rather than globally
resolving a recipe once for all receivers.

Build the graph from surviving parsed references before recursively expanding
copies. Reject every copy reference participating in a cycle. Preserve
unrelated query operands and local contributions through normal omission
rules. Diagnostics must explain the reference chain. Bound targets and saved
recipes do not change with counter values, so updates do not rebuild this graph.

## Contribution dependencies

Validate effective instance contributions after copies, dynamic name
resolution, and template/local precedence. A contribution to counter A
depends on every counter read by:

- Its arithmetic expression and nested numeric calls.
- Query conditions controlling its value, including copied conditions.
- Every possible value branch and final fallback.
- Every surviving `sumif` case, regardless of current truth values.

Check all instances, including unselected ones, and dependencies across
instances. Unused `wic-copy` declarations are not instance contributions;
consumed copies are. Overridden expressions do not create effective edges.
Missing counters are valid reads with the runtime zero value.

For example, `wood += wood < 5 ? 10 : 0` is a self-dependency through its
condition, even though its values are constants. `gold += bonus` together
with `bonus += gold` is a multi-counter cycle even across different instances.
An ordinary query reading the same counter repeatedly adds no contribution
edge merely by reading it.

Reject affected contribution entries, preserving unrelated effective entries
and reusable source declarations. Do not remove an arithmetic token and turn
a cyclic expression into a different equation. Retain authored provenance
and identify the consuming instance when a copied entry fails. Consumer-only
rejection must not corrupt a recipe usable under different bindings or merges.

Counter and copy validation do not define a general policy for dependencies
through changing selected/hidden/locked states. That
[state-feedback boundary](open-decisions.md#state-feedback) remains open.
