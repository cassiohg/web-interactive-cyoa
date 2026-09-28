# Template expansion

WIC expands reusable `<template>` declarations into matching designer-defined
instance elements. This page owns declaration discovery, ordinary attribute
defaults, placeholders and replacements, nested expansion, and forwarding.

## Discovery and expansion

WIC discovers `template[id]` declarations throughout the document and matches
their IDs to browser-normalized instance tag names. Declaration order does not
affect discovery, including nested templates declared after their instances.

Each matching element is expanded once during the page lifetime. Its children
are replaced by the template's cloned content after applying replacements and
nested expansion. Ordinary defaults and configuration merging follow their
own definitions below.

Circular template ancestry is stopped to prevent unbounded expansion. Circular
composition has no useful defined composition result; an element rejected for
that chain is not retried later in the same page lifetime. This expansion guard
is separate from [configuration cycle rejection](cycles.md).

See [later insertions](runtime.md#later-insertions) for discovery after startup.

## Ordinary attributes

Template attributes provide defaults for ordinary instance attributes:

- The template `id` is its declaration name and is never copied.
- Template and instance classes are combined.
- An existing instance attribute wins over the same template attribute.
- Every other template attribute is copied to the instance.

This applies to ordinary designer attributes, including `data-*` and the
`dynamic-scope` marker. Authored instance IDs follow [final-ID rules](scopes.md#final-ids).
Configuration attributes use [template and instance merging](configuration.md#template-and-instance-merging).
Template names follow the [reserved-prefix rule](configuration.md#element-roles).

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
