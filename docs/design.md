# WIC Design Specification

This document is the canonical description of WIC's objectives, terminology,
public markup, implemented behavior, and planned direction. Code comments
should explain how an implementation supports these documented behaviors, not
define competing behavior.

## Product objective

WIC lets website designers add reusable HTML structures and reactive behavior
to ordinary web pages without writing JavaScript. A designer should be able to:

- Lay out a page using HTML and CSS.
- Import one self-contained browser script.
- Define reusable structures with standard `<template>` elements.
- Configure each reuse with declarative elements and HTML attributes.
- Define reactive behavior with compact JSON stored in HTML attributes.

WIC reads and enhances the designer's existing DOM. Solid 2 provides the
internal fine-grained reactive runtime, but Solid does not render or own the
page.

## Non-goals

- Designers should not need JSX, TypeScript, or JavaScript to use WIC.
- WIC does not replace designer-authored pages with a Solid-rendered tree.
- `index.html` is not application code shipped to consumers. It only exercises
  the library against representative designer markup.
- Runtime JSON Schema validation is not currently part of the design. The
  declarative formats should remain small and be represented with TypeScript
  types when implemented.

## Feature status

| Feature | Status | Primary implementation |
| --- | --- | --- |
| Browser auto-start and manual initialization | Implemented | `src/index.ts` |
| Declaration-order-independent template discovery | Implemented | `src/templates.ts` |
| Template attribute inheritance | Implemented | `src/templates.ts` |
| Placeholders and replacements | Implemented | `src/templates.ts` |
| Repeated-placeholder fan-out and last replacement wins | Implemented | `src/templates.ts` |
| Nested instance expansion and replacement forwarding | Implemented | `src/templates.ts` |
| Opt-in click selection | Implemented | `src/selection.ts` |
| Logic JSON and inheritance-reference validation | Implemented | `src/logic.ts`, `src/queries.ts` |
| Selection constraints and label totals | Planned | Not implemented |
| Query evaluation | Planned | Not implemented |
| Applying and merging inherited logic | Planned | Not implemented |
| Conditional label transformations | Planned | Not implemented |
| Automatic handling of dynamically inserted instances | Planned | Not implemented |

## Terminology

### Designer

The person authoring the HTML, CSS, templates, instances, replacements, and
declarative behavior consumed by WIC.

### Template

A `<template>` element with an `id`. Its inert `content` defines the structure
that WIC copies into matching instances. The template ID is also its template
name.

### Instance

An element whose tag name matches a template name. For example,
`<template id="wic-choice">` defines the structure used by a `<wic-choice>`
instance.

### Placeholder

A template-side `<place-holder name="...">` destination. WIC replaces the
element with either matching instance content or the placeholder's own default
content.

### Replacement

An instance-side `<replace-with name="...">` source. Its child nodes provide
content for every same-named placeholder in the template being instantiated.

### Template scope

The cloned content currently being expanded. Every placeholder already present
in that clone belongs to that template, including placeholders inside a
`<replace-with>` belonging to a nested instance.

### Label

A planned named numeric value contributed by a selected instance. A label may
have a positive or negative value.

### Global label total

The planned accumulated value of one label across currently selected
instances.

### Query

A planned declarative Boolean expression evaluated as the value of
`selectable`, `lockable`, `hideable`, or `forceSelectable`.

## Runtime and distribution

- The project uses TypeScript, Vite, and Bun.
- `src/index.ts` is the library entry.
- The library auto-starts when the document is ready.
- Solid 2 is bundled into the distributed file.
- `bun run build` must produce `dist/wic.min.js` as a self-contained, minified
  IIFE.
- A consuming site should not need Solid, a package manager, or application
  JavaScript.

## Initialization and runtime ownership

`initialize(root)` starts one WIC runtime for a document or subtree. Starting a
new runtime disposes the previous Solid ownership root before creating another
one. Template expansion and click-listener registration then run inside the
new ownership root. Disposing the runtime removes its click listeners.

The library calls `initialize(document)` once `DOMContentLoaded` has occurred,
or immediately if the document has already loaded.

Initialization currently performs a scan. It does not observe later DOM
insertions automatically. Calling `initialize` again can discover new elements
when the supplied root also contains the required template declarations.
Every initialization binds current selectable instances, including ones already
expanded by a previous scan. Their content and `selected` classes are preserved.

## Template discovery and expansion

WIC discovers all `template[id]` elements beneath the initialization root and
registers them before expanding any instance. Collecting the complete registry
first makes template declaration order irrelevant.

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

Template attributes provide defaults for each instance:

- The template `id` is never copied.
- Template classes and instance classes are combined.
- An instance attribute overrides a same-named template attribute.
- Every other template attribute is copied to the instance.

An instance may define its own `id`. That ID belongs to the instance and can
later be referenced by reactive queries.

## Placeholder replacement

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

## Click selection

A template instance opts into click selection with the `selectable` attribute:

```html
<template id="wic-choice">
	<p>Rope</p>
</template>

<wic-choice selectable></wic-choice>
<wic-choice></wic-choice>
```

Clicking the first instance toggles its `selected` class. The second instance
does not handle selection clicks. Attribute presence enables the behavior;
its value is not interpreted, so `selectable="false"` also opts in.

Selection follows these rules:

- Only instances of a discovered template can handle selection clicks.
  Ordinary elements and undeclared custom elements do not gain this behavior
  by carrying `selectable`.
- The listener belongs to the instance. Clicking ordinary content inside it
  toggles the class on the instance, not on the clicked content.
- A nested template instance owns clicks within its content. Those clicks
  never select an enclosing instance, even if the nested instance has no
  `selectable` attribute.
- Existing `selected` classes are preserved at initialization. Clicking an
  initially selected instance removes the class.
- A `selectable` attribute supplied by a template follows normal template
  attribute inheritance; the expanded instance handles the clicks.
- Initialization reads the opt-in attributes once and owns the listeners.
  Calling `initialize` again removes old listeners and binds the current
  instances without duplicating handlers or replacing already expanded content.

The library supplies the class; the designer supplies its appearance. The
exercise page gives selected supply instances a green background.

The HTML `selectable` attribute enables click handling. The planned
`data-logic.selectable` query will constrain whether selection is allowed.
Query evaluation, label totals, and locked or hidden state constraints are
still planned and do not affect these clicks yet.

## Planned declarative reactivity

This section preserves agreed project direction. None of it is implemented
unless the feature-status table says otherwise. The logic attributes and query
expressions are parsed and validated; their evaluation and inheritance merging
remain planned.

### Logic attributes and inheritance

- `data-logic` holds the JSON logic belonging to one instance.
- `data-common` holds reusable declarations for descendant instances. Those
  declarations do not apply to the source instance itself.
- `data-inherit` maps logic keys to the exact IDs of ancestor WIC instances,
  for example `{"selected":"day1","selectable":"day1"}`. Values are IDs,
  without a `#` prefix, rather than CSS selectors.
- Each inherited value comes from the same-named key in the referenced
  ancestor's `data-common`. The source may be a parent at any ancestor depth,
  but must be a WIC instance. Self, siblings, descendants, unrelated elements,
  and ordinary ancestor elements cannot supply inherited logic.
- Inheritance is explicit through `data-inherit`; it does not cascade through
  implicit ancestor lookup.

Supported logic keys are:

- `selected`: label values contributed while the instance is selected.
- `selectable`: a query controlling whether user selection is accepted.
- `lockable`: a query controlling the `locked` state.
- `hideable`: a query controlling the `hidden` state.
- `forceSelectable`: a query controlling forced selection.

#### Merging inherited and local logic

These rules describe planned evaluation behavior. They do not change parsing
or validation of `data-logic`, `data-common`, or `data-inherit`.

- When `selected` appears in both `data-inherit` and `data-logic`, resolve the
  inherited `selected` object from the named ancestor's `data-common` and
  merge its label declarations with the local `data-logic.selected` object.
  For example, inherited `{"gold":2}` and local `{"weight":1}` produce
  `{"gold":2,"weight":1}`.
- When a query key (`selectable`, `hideable`, `lockable`, or `forceSelectable`)
  appears in both attributes, combine its inherited and local expressions
  with the `and` operator: `["and", inheritedQuery, localQuery]`. Both queries
  must pass for the resulting query to pass. For example, inherited
  `"permit"` and local `"budget"` produce `["and","permit","budget"]`.

How to combine a label name present in both inherited and local `selected`
objects remains an open design decision.

### Selection and state

Click opt-in and class toggling are implemented in [Click selection](#click-selection).
The following behavior remains planned:

- A selected instance contributes its effective label values to the global
  label totals.
- Deselecting it removes those values.
- If an already selected instance's `selectable` query becomes false, it is
  automatically deselected.
- A locked instance has the `locked` class and cannot be selected by a click.
- A hidden instance has the `hidden` class and cannot remain selected.
- If a selected instance becomes locked or hidden, it is deselected first.
- A forced-selected instance cannot be deselected by a click while its query is
  true. It is released when the query becomes false.

The `selectable` query is the planned general mechanism for label limits. A
separate limit format should not be added unless the query mechanism proves
insufficient.

### Label declarations

The planned `selected` value is an object whose keys are label names. A label
value may be:

- A number, used directly.
- A string naming another label, resolved to that label's current global total.

A referenced label that does not exist contributes zero.

### Query expressions

The planned query language is deliberately small. A query expression may be:

- A string containing an instance ID, true while that instance is selected.
- An operation array whose first item is a Boolean operator and whose remaining
  items are nested expressions.
- A label-comparison object whose keys are label names and whose values are
  inequality arrays.

Planned Boolean operators are `and`, `or`, `not`, `!and`, `and!`, `!or`, and
`or!`:

- `!and` negates the result of `and`.
- `and!` negates every operand before applying `and`.
- `!or` negates the result of `or`.
- `or!` negates every operand before applying `or`.
- `not` reads its first expression operand; later operands are ignored.

Planned inequality names are `lt`, `gt`, `lte`, `gte`, `eq`, and `neq`. The
comparison uses the current global label total plus the evaluated instance
label value. The other operand may be a static value or another label total.

The combination behavior for several entries in one label-comparison object still
needs an explicit decision before implementation.

### Conditional label transformations

A label contribution may eventually have a condition-controlled transformation.
The planned operations are:

- `set`: replace the original contribution.
- `add`: add an operand to the original contribution.
- `mul`: multiply the original contribution by an operand.
- `div`: divide the original contribution by an operand.

An operand may be a static number or another global label total. Division may
round `up`, `down`, or to the `closest` value at a specified number of decimal
places. A place of zero rounds at the integer position, one at tenths, two at
hundredths, and so on.

When a transformation condition becomes false, its effect is removed. If the
instance is selected, the corresponding global totals must be adjusted
immediately.

## Open design decisions

- Choose and document the combination semantics for multi-label comparison
  objects.
- Define the final JSON shape for conditional label transformations.
- Decide how malformed JSON and unusable expressions are skipped or reported
  without turning the evaluator into a validation framework.
- Decide how instances inserted after initialization are detected and expanded.
- Decide whether dynamic insertion should use Custom Elements, DOM observation,
  an explicit API, or a combination.

## Documentation and verification

- `docs/design.md` defines public behavior and terminology.
- Function documentation should reference the applicable heading in this file.
- Code comments should preserve non-obvious reasons and mark major processing
  stages.
- `index.html` is a manual exercise page and should demonstrate representative
  public markup.
- `dist/wic.min.js` is generated output and must not be edited directly.
- TypeScript changes must pass `bun run typecheck` and `bun run build`.
- `bun run test:e2e` runs Playwright tests in Chromium against HTML fixtures
  loading the built `dist/wic.min.js`. Focused tests cover basic expansion,
  attributes, replacements, defaults, nesting, scopes, forwarding, and click
  selection before combined integration examples. The tests exercise automatic startup without
  calling internal template functions.
- `docs/testing.md` defines the feature dependency plan. Failed prerequisites
  prevent dependent projects from running, while independent branches continue.
  Keep fixtures focused and update their dependencies when coverage changes.
- Public DOM behavior outside the automated coverage should also be checked
  manually in a browser.
