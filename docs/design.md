# WIC Design Specification

This document specifies WIC's objectives, terminology, and public behavior.
The [feature status](#feature-status) distinguishes implemented behavior from
[planned reactivity](#planned-declarative-reactivity). Unresolved behavior is
listed under [open design decisions](#open-design-decisions).

Setup and usage are in the [README](../README.md); verification procedures and
coverage are in the [testing guide](testing.md).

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
- Runtime JSON Schema validation is outside the current design.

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
| Resolving and merging inherited declarations | Implemented | `src/logic.ts` |
| Circular label reference and self-comparison rejection | Planned | Not implemented |
| Selection constraints and label totals | Planned | Not implemented |
| Query evaluation | Planned | Not implemented |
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

The library entry is `src/index.ts`. WIC auto-starts when the document is ready.
Its distribution artifact, `dist/wic.min.js`, is one self-contained, minified
IIFE with Solid 2 bundled. A consuming site needs no separate Solid installation,
package manager, or application JavaScript.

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

The library supplies the class; the designer supplies its appearance.

The HTML `selectable` attribute enables click handling. The planned
`data-logic.selectable` query will constrain whether selection is allowed.
Query evaluation, label totals, and locked or hidden state constraints are
still planned and do not affect these clicks yet.

## Query parsing

Query syntax checking is implemented in `src/queries.ts`.
`parseQueryValue(value, elementName, path)` accepts a decoded expression and
returns a typed `QueryExpression` or an `Error`. Logic attribute parsing uses
it for the query fields in `data-logic` and `data-common`.

The parser checks the grammar described in [Query expressions](#query-expressions):

- Strings are preserved as literal instance references without resolving IDs.
- Boolean operation arrays are checked recursively. `not` requires a first
  expression and discards later operands. The other supported operators accept
  empty operand lists.
- Each label comparison contains exactly one supported inequality and one
  operand. The operand is a finite number or a string naming a label.
- Comparison objects preserve all label names, including `__proto__`. Empty
  objects and objects with several label comparisons are accepted.
- Unsupported values return an error identifying the owning element and the
  failing expression path.

Parsing does not evaluate queries or resolve label totals. Evaluation,
including the agreed AND semantics for multiple label comparisons, remains
planned under [Query expressions](#query-expressions).

The current parser accepts label self-comparisons. Rejecting them, as required
by [Query expressions](#query-expressions), remains planned. Circular label
dependency checks described under [Label declarations](#label-declarations)
are also not implemented.

## Logic attributes and inheritance

Declaration parsing, inheritance resolution, and merging are implemented in
`src/logic.ts`. `initializeLogic(instance, instances)` saves the validated
declarations and effective logic once per instance. Later calls reuse the saved
result without rereading the attributes. Label references and query expressions
are preserved for planned runtime evaluation.

- `data-logic` holds the JSON logic belonging to one instance.
- `data-common` holds reusable declarations for descendant instances. Those
  declarations do not apply to the source instance itself.
- `data-inherit` maps logic keys to ancestor WIC instance references. A value
  beginning with `#` matches an exact instance ID, for example
  `{"selected":"#day1"}`. A value without `#` names a WIC tag and selects the
  nearest matching ancestor, for example `{"selectable":"wic-day"}`. Tag
  names are case-insensitive; IDs are case-sensitive. These references are not
  general CSS selectors.
- Each inherited value comes from the same-named key in the referenced
  ancestor's `data-common`. The source may be a parent at any ancestor depth,
  but must be a WIC instance. Self, siblings, descendants, unrelated elements,
  and ordinary ancestor elements cannot supply inherited logic.
- Inheritance is explicit through `data-inherit`; it does not cascade through
  implicit ancestor lookup.
- The matched ancestor must declare the requested key in `data-common`.
  A missing key is an error; resolution does not fall back to `data-logic` or
  another ancestor.

Supported logic keys and their planned runtime meanings are:

- `selected`: label values contributed while the instance is selected.
- `selectable`: a query controlling whether user selection is accepted.
- `lockable`: a query controlling the `locked` state.
- `hideable`: a query controlling the `hidden` state.
- `forceSelectable`: a query controlling forced selection.

### Merging inherited and local logic

These rules are implemented when saving an instance's effective logic. The
merged configuration owns copies of its nested declarations. Resolving label
values and evaluating the composed queries remain planned.

- When `selected` appears in both `data-inherit` and `data-logic`, resolve the
  inherited `selected` object from the named ancestor's `data-common` and
  merge its label declarations with the local `data-logic.selected` object.
  For example, inherited `{"gold":2}` and local `{"weight":1}` produce
  `{"gold":2,"weight":1}`.
- When both `selected` objects declare the same label name, the local value
  replaces the inherited value. This applies to both numbers and label
  references. For example, inherited `{"gold":2,"weight":1}` and local
  `{"gold":4}` produce `{"gold":4,"weight":1}`.
- When a query key (`selectable`, `hideable`, `lockable`, or `forceSelectable`)
  appears in both attributes, combine its inherited and local expressions
  with the `and` operator: `["and", inheritedQuery, localQuery]`. Under the
  planned evaluation rules, both queries must pass for the resulting query
  to pass. For example, inherited `"permit"` and local `"budget"` produce
  `["and","permit","budget"]`.

## Planned declarative reactivity

This section preserves agreed project direction. The runtime behavior below
remains planned. Logic attributes and query expressions are already parsed and
validated, and inherited declarations are resolved and merged as described in
[Logic attributes and inheritance](#logic-attributes-and-inheritance).

### Selection and state

Click opt-in and class toggling are implemented in [Click selection](#click-selection).
The following behavior remains planned:

- A selected instance contributes its effective label values to the global
  label totals.
- Deselecting it removes those values.
- Changes to global label totals reevaluate queries that depend on those
  labels, including changes propagated through live label references.
- A `selectable` query evaluates label totals as if its instance were selected,
  counting its contribution once, as described in
  [Query expressions](#query-expressions).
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

Label references stay live while an instance is selected. For example, with
`{"selected":{"gold":"bonus"}}`, the instance's `gold` contribution follows
the current global `bonus` total. If `bonus` changes from 3 to 5, that instance's
contribution to `gold` changes from 3 to 5, increasing the global `gold` total
by 2. Changes propagate through further label references and dependent queries.
Deselecting the instance removes its latest contribution.

Circular label references are forbidden, both directly and through other
labels, including when the declarations belong to different instances. For
example, `{"selected":{"gold":"gold"}}` is invalid. A chain where `gold`
depends on `bonus` and `bonus` depends on `gold` is also invalid. Rejection of
these dependencies remains planned.

### Query expressions

The query grammar is already checked by [Query parsing](#query-parsing).
The evaluation behavior described here remains planned. A query expression may be:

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
other operand may be a static number or another label's current global total.

A comparison must not use the compared label's own name as its string operand.
For example, `{"gold":["lte","gold"]}` is invalid. This restriction applies
to every inequality operator, including comparisons nested in Boolean
expressions. Rejection of these self-comparisons remains planned.

For `selectable`, each compared label total is evaluated as if the instance
were selected. Its contribution is counted exactly once, including when the
instance is already selected:

```text
prospective total = global total - current contribution + candidate contribution
```

The current contribution is the value this instance already contributes to the
global total, or zero when unselected. The candidate contribution is its
effective value when selected. This calculation does not change selection or
global totals. For example, an unselected instance contributing 4 to a global
`gold` total of 6 is checked against 10. Once selected, the global total of 10
is still checked against 10.

For `lockable`, `hideable`, and `forceSelectable`, comparisons retain the
planned rule of using the current global label total plus the evaluated
instance label value.

Multiple entries in one label-comparison object combine with AND: every
comparison must pass. For example, `{"gold":["lte",10],"weight":["lt",5]}`
requires both comparisons to pass. An empty comparison object evaluates to
true.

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

- The final JSON shape for conditional label transformations.
- How malformed JSON and unusable expressions are skipped or reported during
  evaluation, without introducing a validation framework.
- How instances inserted after initialization are detected and expanded:
  Custom Elements, DOM observation, an explicit API, or a combination.
