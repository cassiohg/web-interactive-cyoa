# Structural cycle rejection

This page owns copy and counter-contribution dependency validation. Read
[recipe semantics](copying.md#sources-and-receiving-context) and
[merge precedence](configuration.md#template-and-instance-merging) for the data
being checked. [Diagnostics](diagnostics.md) owns error reporting and omissions.

## Shared principles

Copy cycles and contribution cycles are separate and both prohibited
structurally. Include inactive or unreachable surviving branches. Rejection
does not depend on proving that a cycle will converge. Positive amounts do
not exempt a cycle: a smaller positive replacement can lower a
counter and change a condition again.

Results must not depend on instance initialization order or which repeated
reference is discovered first. A dependency merely leading into or out of a
cycle is not itself a cyclic edge.

Reject only cyclic references or affected contribution entries, retaining
unrelated valid content within the same attributes. Report every participating
attribute and the dependency chain under [diagnostic content](diagnostics.md#diagnostic-content).
[Attribute presence](configuration.md#attributes-and-presence) and
[consumer isolation](copying.md#sources-and-receiving-context) still apply.

## Copy cycles

A declaration is identified by its element and attribute. A query-copy action
names its source attribute, so a copy chain can cross attributes:

```text
A.freeze -> B.hide -> C.selectable -> A.freeze
```

`A.freeze -> A.hide` alone is not cyclic. Self-references and multi-element
cycles are rejected when an edge chain returns to the same declaration.
Recursive `selected` contribution copies follow this rule too.

Determine copy cycles using the surviving references under each
[receiving context](copying.md#sources-and-receiving-context). The same reusable
declaration can participate in different cycles in different scopes. Reject
every copy reference participating in a cycle through normal [omission](diagnostics.md#query-recovery).

## Contribution dependencies

Validate effective instance contributions after copies, dynamic name
resolution, and template/local precedence. A contribution to counter A
depends on every counter read by:

- Its arithmetic expression and nested numeric calls.
- Query conditions controlling its value, including copied conditions.
- Every possible value branch and final fallback.
- Every surviving `sumif` case, regardless of current truth values.

Check all instances, including unselected ones, and dependencies across
instances. Only effective instance contributions create dependencies, under
[element roles](configuration.md#element-roles) and [precedence](configuration.md#contributions).
Missing-counter reads follow [counter semantics](contributions.md#live-amounts-and-counters).

For example, `wood += wood < 5 ? 10 : 0` is a self-dependency through its
condition, even though its values are constants. `gold += bonus` together
with `bonus += gold` is a multi-counter cycle even across different instances.
An ordinary query reading the same counter repeatedly adds no contribution
edge merely by reading it.

Reject an affected contribution as a whole entry, rather than deleting
arithmetic tokens to turn it into a different equation. Source/consumer
identification follows [diagnostic content](diagnostics.md#diagnostic-content).

## State-feedback cycles

General cycle validation through `selected`, `selectable`, `select`, `freeze`,
and `hide` states is deferred. Copy and counter-contribution checks are
required; they do not constitute this broader state-feedback check.

Live feedback follows [propagation](state.md#reactive-propagation) and
[runtime diagnostics](diagnostics.md#state-transition-logging). Neither provides
general state-cycle validation. No general convergence or event-order guarantee
is implied.

State-cycle validation must preserve supported prospective selection limits and
the granular recovery policy. Its dependency model is deferred; it is not a
prerequisite for the specified runtime behavior.
