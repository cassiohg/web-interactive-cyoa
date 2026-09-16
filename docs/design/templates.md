# Template expansion

This file owns template discovery, attribute defaults, placeholder replacement,
and nested expansion and forwarding. See the [project overview](../design.md)
for the definitions of template, instance, placeholder, replacement, and scope.

**Dependencies:** [Initialization](architecture.md#initialization-and-runtime-ownership)
supplies the document as the startup scan root. Template attributes are applied before
[logic configuration](logic-configuration.md#logic-attributes-and-inheritance)
is read or [click selection](reactivity.md#click-selection) is set up.

## Feature status

| Subfeature | Implementation status | Detailed definition |
| --- | --- | --- |
| Declaration-order-independent template discovery | Implemented | [Definition](#template-discovery-and-expansion) |
| Template attribute inheritance | Implemented | [Definition](#template-attribute-inheritance) |
| Placeholders and replacements | Implemented | [Definition](#placeholder-replacement) |
| Repeated-placeholder fan-out and last replacement wins | Implemented | [Definition](#placeholder-replacement) |
| Nested instance expansion and replacement forwarding | Implemented | [Definition](#nested-instance-forwarding) |

## Template discovery and expansion

**Implementation:** [src/templates.ts](../../src/templates.ts),
`expandTemplates()` builds the `TemplateRegistry`; `expandInstance()` performs
ordered expansion and the circular-chain guard. `expandedInstances` prevents
repeat expansion of the same element.

`expandTemplates(root)` discovers all `template[id]` elements beneath its scan
root and registers them before expanding any instance. Browser startup supplies
the document as that root. Collecting the complete registry first makes template
declaration order irrelevant.

For every registered template name, WIC finds elements with that tag name and
expands them. Each expansion:

1. Stops if the exact element was already expanded.
2. Finds the template matching the instance tag name.
3. Prevents a circular template chain from recursing indefinitely.
4. Applies template attributes to the instance.
5. Reads replacements supplied by the instance.
6. Clones the inert template content.
7. Resolves every placeholder in the clone.
8. Recursively expands nested instances in the resolved clone.
9. Replaces the instance's original children with the completed clone.

Nested instances are added to the returned instance list before the instance
that contains them. Circular template nesting is unsupported; the ancestry
guard exists to stop infinite recursion rather than define useful circular
composition.

## Template attribute inheritance

**Implementation:** [src/templates.ts](../../src/templates.ts), `applyTemplateAttributes()`.

Template attributes provide defaults for each instance:

- The template `id` is never copied.
- Template classes and instance classes are combined.
- An instance attribute overrides a same-named template attribute.
- Every other template attribute is copied to the instance.

This includes `selected` and every `data-*` attribute: WIC's `data-logic` and
`data-common`, as well as designer-defined attributes such as `data-category`.
Designers can declare these defaults once on the `<template>`; instances do
not need to repeat them. They are copied before each instance's logic
configuration is read and before click handling begins.

```html
<template id="wic-choice" selected='{"gold":2}' data-category="equipment">
	<p>Rope</p>
</template>

<wic-choice></wic-choice>
<wic-choice selected='{}' data-category="supplies"></wic-choice>
```

The first instance receives `selected='{"gold":2}'` and `data-category="equipment"`.
The second keeps its own `selected='{}'` and `data-category="supplies"`.
For every defaulted attribute, the instance value replaces the whole template
value rather than merging any JSON objects. Both instances opt into
[click selection](reactivity.md#click-selection).
An empty instance `selected` value also overrides the template value, but still
opts into clicking because the attribute remains present. Leaving the attribute
off an instance allows the template default to be copied.

Template attribute copying requires no `inherit` expression. Explicit
[logic inheritance](logic-configuration.md#inheritance-targets) separately
resolves shared declarations from another instance's `data-common`.

An instance may define its own `id`. That ID belongs to the instance and can
later be referenced by reactive queries.

## Placeholder replacement

**Implementation:** [src/templates.ts](../../src/templates.ts),
`readReplacements()` selects direct replacement sources and last-name precedence;
the placeholder loop in `expandInstance()` handles defaults, deep cloning,
repeated destinations, and wrapper removal.

A template uses placeholders, while an instance uses replacements:

```html
<template id="wic-choice">
	<h2><place-holder name="title">Untitled choice</place-holder></h2>
</template>

<wic-choice>
	<replace-with name="title">Rope</replace-with>
</wic-choice>
```

The expanded instance contains `<h2>Rope</h2>` and no placeholder or
replacement wrapper.

Replacement behavior follows these requirements:

- Only direct `<replace-with>` children of the current instance provide its
  replacement values.
- A replacement without a `name` does not provide a value.
- If an instance contains several replacements with the same name, the last
  one in DOM order provides the value.
- A template may contain several placeholders with the same name.
- Every same-named placeholder receives a deep clone of the selected
  replacement's child nodes.
- Cloning is required because one DOM node cannot occupy several destinations.
  It also lets later WIC behavior enhance each resulting copy independently.
- If no matching replacement exists, the placeholder element is removed and
  its own child nodes become the default content.
- The `<replace-with>` wrapper itself is never copied into the destination.

Different same-named placeholders may therefore define different defaults,
while still receiving the same replacement when an instance supplies one.

## Nested instance forwarding

**Implementation:** [src/templates.ts](../../src/templates.ts),
`expandInstance()` resolves placeholders before its recursive nested expansion;
`readReplacements()` then reads each nested instance's surviving replacements.

The distinct placeholder and replacement elements make nested scope explicit.
A parent template can place one of its placeholders inside a replacement for a
nested instance:

```html
<template id="wic-day">
	<wic-choice>
		<replace-with name="title">
			<place-holder name="first-title">Rope</place-holder>
		</replace-with>
	</wic-choice>
</template>

<wic-day>
	<replace-with name="first-title">Tent</replace-with>
</wic-day>
```

Expansion proceeds one template at a time:

1. `wic-day` resolves `first-title` while leaving the surrounding
   `<replace-with name="title">` intact.
2. `wic-choice` reads that surviving replacement when its own expansion begins.
3. `wic-choice` uses the replacement to resolve its `title` placeholder.

Alternating placeholders and replacements forwards content through any number
of nesting levels without a scope attribute. Each template sees only its own
placeholder names, and each instance supplies only its own replacements.
