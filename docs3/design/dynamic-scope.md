# Dynamic scopes and identity

This file owns `dynamic-scope`, leading `@` resolution, automatic and dynamic
IDs, generated counter identities, dynamic selector targets, and
`wic-dynamic-id`.

**Dependencies:** [Templates](templates.md) creates the final ancestor tree.
[Expressions](expressions.md) supplies parsed counter and action nodes.
[Copying](copying.md) owns ordinary selector binding.
[Initialization](initialization.md) owns outer-to-inner ID ordering.

## Feature status

| Subfeature | Status |
| --- | --- |
| `dynamic-scope` ancestor lookup | Planned |
| Automatic instance IDs | Planned |
| `@`-prefixed authored IDs | Planned |
| Dynamic counter identities | Planned |
| Standalone dynamic selector targets | Planned |
| `wic-dynamic-id` | Planned |

## Scope providers and lookup

An expanded instance carrying `dynamic-scope` supplies its final ID as a scope
value for descendants. A template may provide `dynamic-scope` through ordinary
attribute defaulting.

Every dynamic lookup follows the same parent-only algorithm:

1. Start at the consuming element's parent. Never include the consumer itself.
2. `@` selects the closest ancestor expanded instance carrying `dynamic-scope`.
3. `@@` selects the second such ancestor; each additional `@` moves one marked
   ancestor farther outward.
4. Ancestors without `dynamic-scope` do not count as levels.
5. If the requested level does not exist, use an empty scope ID. Do not fall
   back to an available level.

A marked instance establishes scope for descendants, not for its own ID or
configuration. This removes any distinction between ID and configuration
lookup. A copied recipe always uses the receiver's ancestors.

## Join format

Every generated scope join uses `__`.

The join direction depends on the authored construct:

- A dynamic ID `@local` becomes `local__scope-final-id`.
- A dynamic counter `@label` becomes `scope-final-id__label`.
- A target `#@local` becomes `#local__scope-final-id` before selector lookup.

The selected ancestor's final ID may already contain outer scope joins. WIC
uses it verbatim instead of reconstructing the ancestor chain.

## Automatic and authored IDs

Every expanded instance without an authored ID receives an automatic ID made
from its tag name and a number. The exact allocation scope for that number
remains open, but generation must be deterministic for one initialization.

On any live element processed after expansion, only an authored ID beginning
with one or more `@` characters receives dynamic substitution. This includes
ordinary elements produced from template or replacement content, not only
instances. Ordinary authored IDs stay unchanged, even inside a repeatedly
expanded template.

Examples, assuming an outer `my-week` instance receives `my-week1`:

```html
<template id="my-task" selected="@slot += 1; @@slot += 1"></template>

<template id="my-day" dynamic-scope>
	<my-task id="@task1"></my-task>
</template>

<template id="my-week" dynamic-scope>
	<my-day id="@monday"></my-day>
</template>

<my-week></my-week>
```

Final dynamic IDs are:

```text
@monday -> monday__my-week1
@task1  -> task1__monday__my-week1
```

Resolve outer instance IDs before inner IDs. The actual expanded ancestry owns
resolution, regardless of whether a node originated in template content or
forwarded replacement content.

WIC does not collision-check designer IDs or generated concatenations. Duplicate
ordinary IDs, two identical local IDs, repeated replacement IDs, an automatic
ID colliding with authored markup, and ambiguous concatenations are designer
errors. The `__` separator only makes accidental collisions less likely.

## Missing scopes

Missing levels contribute an empty string while retaining the separator:

```text
@task -> task__
@slot -> __slot
```

This deterministic result is not an error-recovery fallback to another scope.
The designer is responsible for supplying a suitable marked ancestor.

## Dynamic counter identities

For the task in the earlier example:

```text
@slot  -> monday__my-week1__slot
@@slot -> my-week1__slot
```

Dynamic counter references are parsed before substitution. Resolution updates a
counter-reference node; it never pastes a generated string into expression text
and reparses it. This is required because a final ancestor ID may contain `-`,
quotes, or another expression character.

When normalized output cannot print a resolved name unquoted without changing
its parse, serialization uses the quoted counter-name form owned by
[Expressions](expressions.md#counter-references).

Every occurrence of the same resolved counter identity reads the same runtime
snapshot. Dynamic scope changes identity, not evaluation timing.

## Dynamic targets

The common selector contract is in
[Copying](copying.md#common-target-selection). Dynamic substitution is supported
only when the entire target is an ID selector with a leading scope prefix:

```text
#@rules
#@@rules
```

After resolving the target relative to the consumer, WIC passes the final ID
selector to browser lookup. It does not substitute inside a larger selector:

```text
.panel #@rules  // unsupported dynamic composition
```

Ordinary CSS selectors, including selectors containing literal `@` in a CSS
context, pass through unchanged.

## `wic-dynamic-id`

`wic-dynamic-id` copies an element's complete final ID into an attribute on one
ordinary element:

```html
<wic-dynamic-id
	for="#@name-label"
	attribute="for"
	from="#@name-input"
></wic-dynamic-id>
```

The helper:

1. resolves and binds `for` with the common selector and dynamic-target rules;
2. resolves and binds `from` by the same rules;
3. reads the first source match's complete final `id`; and
4. assigns that exact string to the named attribute on the first destination
   match.

The destination is an ordinary, non-WIC-controlled element. The source may be
any matched element with a final ID. Wrong-kind first matches do not cause a
search for a later match.

`from` does not choose a suffix and the helper does not inspect or interpolate
the destination's old value. It performs whole-value assignment. It directly
supports `for="final-id"`; composing `href="#final-id"` or a space-separated ID
list is outside this operation.

The helper may not write `id`. This keeps the final ID graph stable after target
binding. Invalid selectors, missing matches, a source without an ID, or an
invalid destination are reported and skipped.

Helper targets are bound before configuration attributes are normalized, but
assignments occur after every instance ID and configuration is final. Helpers
write in document order; the last helper targeting the same element and
attribute wins.

## Open identity decisions

- Choose whether automatic ID numbers use one document-wide sequence or another
  deterministic allocation.
- The exact diagnostic for a missing dynamic scope is not settled beyond the
  required empty-scope result.
- Counter quoting and escape details belong to the open grammar decisions in
  [Expressions](expressions.md#open-language-decisions).
