# Template expansion

WIC expands reusable `<template>` declarations into matching designer-defined
instance elements. This page owns declaration discovery, ordinary attribute
defaults, placeholders and replacements, nested expansion, and forwarding.

## Feature status

| Subfeature | Status | Definition |
| --- | --- | --- |
| Declaration-order-independent discovery | Implemented | [Discovery and expansion](#discovery-and-expansion) |
| Ordinary template attribute defaults | Implemented | [Ordinary attributes](#ordinary-attributes) |
| Placeholders, replacement precedence, and fan-out | Implemented | [Placeholders](#placeholders-and-replacements) |
| Nested expansion and replacement forwarding | Implemented | [Forwarding](#nested-expansion-and-forwarding) |
| Reserved `wic-` template-name prefix | Planned | [Element roles](configuration.md#element-roles) |
| Instance marker, final IDs, and configuration-layer merging | Planned | Linked feature definitions |

**Implementation:** [src/templates.ts](../../src/templates.ts): `expandTemplates()`,
`expandInstance()`, `applyTemplateAttributes()`, and `readReplacements()`.
Existing expansion mechanics remain implemented. Configuration merging,
instance markers, and final ID assignment are separate planned initialization
work.

## Discovery and expansion

`expandTemplates(root: ParentNode): Set<HTMLElement>` collects every
`template[id]` below `root` into a registry before it expands any instance. A
template's ID is normalized to match the browser-normalized instance tag name,
so declaration order does not affect discovery.

For every registered template name, WIC finds matching elements beneath the
same root. `expandInstance()` expands an element once only: the module's
`expandedInstances` `WeakSet` prevents a later registry scan from repeating a
nested expansion. `expandTemplates()` returns completed instances in a `Set`,
with every nested instance recorded before its containing instance.

For each matching instance, expansion:

1. Stops if that element was already considered.
2. Finds its template by normalized tag name.
3. Stops a circular template ancestry chain.
4. Preserves configuration layers for merging and applies ordinary defaults.
5. Reads direct replacement sources from the original instance children.
6. Clones inert template content and resolves its placeholders.
7. Recursively expands nested instances in the resolved clone.
8. Replaces the instance children with the completed clone and records it.

Circular template nesting has no useful composition meaning. The ancestry guard
only prevents unbounded recursion; an element marked while rejected for a
circular chain is not retried later in the same page lifetime.

The browser-startup scan root is the document. Later insertion remains planned;
see [Later insertions](architecture.md#later-insertions).

## Ordinary attributes

`applyTemplateAttributes()` treats template attributes as defaults for ordinary
instance attributes:

- The template `id` is its declaration name and is never copied.
- Template and instance classes are combined.
- An existing instance attribute wins over the same template attribute.
- Every other template attribute is copied to the instance.

This applies to ordinary designer attributes, including `data-*` and the
`dynamic-scope` marker. An instance may keep an authored `id`; final IDs are
assigned only after the containing expanded DOM is complete, as defined by
[Final IDs](scopes.md#final-ids) and
[Initialization order](initialization.md#initialization-order).

Configuration attributes are an exception to the simple whole-attribute default
description. Preserve the template-authored and instance-authored layers until
[Template and instance merging](configuration.md#template-and-instance-merging)
combines them. A designer template name must not begin with the reserved
`wic-` prefix; see [Element roles](configuration.md#element-roles).

## Placeholders and replacements

A template-side `<place-holder name="…">` is a destination. An instance-side
`<replace-with name="…">` supplies child-node content:

```html
<template id="my-choice">
	<h2><place-holder name="title">Untitled choice</place-holder></h2>
</template>

<my-choice>
	<replace-with name="title">Rope</replace-with>
</my-choice>
```

The expanded `my-choice` contains `<h2>Rope</h2>` and neither wrapper.

Only direct `replace-with` children of the current instance are sources for its
template scope. A source without `name` is ignored. If several direct sources
share a name, the last one in DOM order wins. A template may have several
same-named placeholders; each receives a deep clone of the chosen source's
child nodes. Cloning supports fan-out and lets later WIC behavior enhance each
copy independently.

When no replacement matches, WIC removes the placeholder wrapper and promotes
its own children as default content. Thus same-named placeholders may offer
different defaults while using the same supplied replacement when present.

## Nested expansion and forwarding

Placeholder replacement happens before nested instances are expanded. A parent
can therefore forward content by placing one of its placeholders inside a
replacement intended for a nested instance:

```html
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

`my-day` first resolves `first-title` while preserving the surrounding
`replace-with name="title"`. The nested `my-choice` then reads that surviving
direct replacement and resolves its own `title` placeholder. Alternating
placeholder and replacement layers forward content through any nesting depth
without an extra scope attribute.

Every placeholder already in a cloned template scope belongs to that template,
including one inside a replacement for a nested instance. The nested expansion
then establishes the nested scope from the surviving replacement elements.

After expansion, every instance must eventually receive the planned WIC-owned
marker used by [Click selection](state.md#click-selection). Marker application
does not alter the implemented cloning, replacement, or nested-first expansion
contract.
