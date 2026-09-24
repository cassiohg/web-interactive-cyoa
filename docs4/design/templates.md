# Template expansion

This file owns template discovery, expansion, ordinary attribute defaults,
placeholder replacement, and nested forwarding. See the
[design index](../design.md) for template terminology.

**Dependencies:** [Initialization](initialization.md) supplies the document scan
and records expanded instances. [Configuration](configuration.md) owns the
special merge behavior of configuration attributes. [Dynamic identity](dynamic-scope.md)
owns automatic and `@`-prefixed IDs after structural expansion.

## Feature status

| Subfeature | Status |
| --- | --- |
| Declaration-order-independent discovery | Implemented |
| Expansion and circular template-chain guard | Implemented |
| Ordinary attribute defaults and class combination | Implemented |
| Placeholder replacement and repeated fan-out | Implemented |
| Nested expansion and replacement forwarding | Implemented |
| `wic-` template-name reservation | Planned |
| Configuration-aware template/instance merge handoff | Planned change |

## Discovery and ordered expansion

**Current implementation:** [src/templates.ts](../../src/templates.ts),
`expandTemplates()`, `expandInstance()`, `TemplateRegistry`, and
`expandedInstances`.

WIC first registers every `template[id]` beneath the startup scan root, then
expands matching elements. Complete registration makes declaration order
irrelevant.

Template IDs beginning with `wic-` are reserved for WIC custom elements and are
not valid designer template names. The exact rejection diagnostic remains an
open detail, but the declaration must not become a designer template. Existing
examples using names such as `wic-choice` must become names such as `my-choice`.

Each instance expansion:

1. stops when the exact element was already expanded;
2. finds the template matching the instance tag name;
3. stops a circular template chain from recurring indefinitely;
4. records template-side and instance-side attributes needed by later merging;
5. applies ordinary template attributes and class defaults;
6. reads replacement elements supplied directly by the instance;
7. clones the template's inert content;
8. resolves placeholders in that clone;
9. recursively expands nested instances in the resolved clone; and
10. replaces the instance's children with the completed clone.

Every successfully expanded instance receives an internal instance marker.
Nested instances appear before their containing instance in the returned list,
but later initialization phases must not rely on that order for copy resolution.

Circular template nesting is unsupported. The ancestry guard prevents infinite
recursion; it does not define a useful circular composition.

## Template attributes

The template `id` names the template and is never copied to an instance.

For ordinary attributes:

- template and instance classes are combined;
- an instance value overrides a same-named template value; and
- any other missing instance attribute receives the template value.

This includes designer attributes such as `data-category`. It also lets a
template provide `dynamic-scope` as a default marker.

Configuration attributes are special. `selected`, `selectable`, `freeze`,
`hide`, and `select` preserve both the template and instance declarations for
the merge defined in [Configuration](configuration.md#template-and-instance-merging).
An instance declaration does not simply replace the template declaration.

If only the template supplies a configuration attribute, the expanded instance
still receives that attribute in the DOM. If both supply it, later
normalization writes the merged resolved form while preserving attribute
presence.

The native `hidden` attribute follows ordinary template defaults during
expansion. At reactive startup, its presence on an expanded instance follows
the live `hide` state described in [State and reactivity](reactivity.md#selection-and-instance-states).

Example:

```html
<template
	id="my-choice"
	selected="gold += 2"
	selectable="gold <= 10"
	data-category="equipment"
>
	<p>Rope</p>
</template>

<my-choice></my-choice>
<my-choice selected="wood += 1" data-category="supplies"></my-choice>
```

The first instance receives the template declarations. The second keeps its
ordinary `data-category` override, while its `selected` contribution is merged
with the template contribution rather than replacing it.

No `inherit` syntax is involved. `data-logic`, `data-common`, and every special
inheritance mechanism are absent from the final design.

## Placeholder replacement

**Current implementation:** [src/templates.ts](../../src/templates.ts),
`readReplacements()` and the placeholder loop in `expandInstance()`.

A template uses placeholders and an instance uses replacements:

```html
<template id="my-choice">
	<h2><place-holder name="title">Untitled choice</place-holder></h2>
</template>

<my-choice>
	<replace-with name="title">Rope</replace-with>
</my-choice>
```

The expanded instance contains `<h2>Rope</h2>` with neither wrapper.

Replacement behavior is:

- Only direct `<replace-with>` children of the current instance are sources.
- A replacement without `name` supplies no value.
- The last direct replacement with a given name wins.
- A template may have several placeholders with the same name.
- Every same-named placeholder receives a deep clone of the chosen source's
  child nodes.
- Without a source, the placeholder wrapper is removed and its own children
  become the default content.
- A `<replace-with>` wrapper is never copied into the destination.

Deep cloning is required because one DOM node cannot occupy multiple
destinations and each resulting copy may later acquire independent WIC state.

## Nested forwarding

**Current implementation:** [src/templates.ts](../../src/templates.ts),
`expandInstance()` resolves outer placeholders before recursively expanding
nested instances.

A parent template may put its placeholder inside a replacement intended for a
nested instance:

```html
<template id="my-choice">
	<h2><place-holder name="title">Untitled</place-holder></h2>
</template>

<template id="my-day">
	<my-choice>
		<replace-with name="title">
			<place-holder name="first-title">Rope</place-holder>
		</replace-with>
	</my-choice>
</template>

<my-day>
	<replace-with name="first-title">Tent</replace-with>
</my-day>
```

Expansion proceeds one template at a time:

1. `my-day` resolves `first-title` and leaves the surrounding nested
   replacement intact.
2. `my-choice` reads that surviving replacement during its expansion.
3. `my-choice` resolves its own `title` placeholder.

Alternating placeholders and replacements forwards content through any number
of nesting levels without a separate placeholder-scope attribute. Dynamic IDs
inside the final tree are resolved later from actual expanded ancestors, not
from where replacement markup was originally authored.
