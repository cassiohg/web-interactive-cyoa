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
| Logic JSON validation and configuration caching | Implemented; refactor unverified | `src/logic.ts`, `src/queries.ts` |
| Action syntax and state-target validation | Implemented; unverified | `src/queries.ts`, `src/logic.ts` |
| Explicit query and label inheritance | Implemented; unverified | `src/logic.ts` |
| Logging and skipping invalid expressions and labels | Implemented; unverified | `src/queries.ts`, `src/logic.ts` |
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
`parseQueryValue(value, elementName, path, resolveAction?)` accepts a decoded
expression and returns the surviving typed `QueryExpression`, or `undefined`
when the expression is unusable. Errors are printed with `console.error`.
Logic attribute parsing uses it for query fields in `data-logic` and
`data-common`.

The parser checks the expression shapes and action syntax described in
[Query expressions](#query-expressions) and [Query actions](#query-actions):

- String expressions must contain a supported action and target, with an
  optional leading `!`. An optional action resolver handles target lookup and
  inheritance immediately after the action passes syntax validation. Without
  that resolver, the checked string is preserved.
- Boolean operation arrays are checked recursively. Every operator requires
  at least one surviving expression. `not` considers only its first operand
  and ignores later operands, including when its first operand is invalid.
- Each label comparison contains exactly one supported inequality and one
  operand. The operand is a finite number or a string naming a label.
- Comparison objects preserve ordinary label names, including `__proto__`.
  The reserved name `inherit` cannot be a comparison label or label-reference
  operand. Invalid comparisons are skipped individually; the object requires
  at least one surviving comparison.
- Unsupported values log an error identifying the owning element and the
  failing expression path, then are omitted while surrounding parsing continues.

Parsing does not evaluate queries or resolve label totals. Evaluation,
including the agreed OR semantics for multiple label comparisons, remains
planned under [Query expressions](#query-expressions).

The current parser accepts label self-comparisons. Rejecting them, as required
by [Query expressions](#query-expressions), remains planned. Circular label
dependency checks described under [Label declarations](#label-declarations)
are also not implemented.

### Error recovery

Parsing and reference resolution log errors immediately through `console.error`.
They return only surviving declarations or `undefined`; error objects are
neither returned nor saved in the initial configuration cache.

- Inspect each used query operand in order. Log and omit an invalid operand,
  then continue with its siblings.
- After processing a Boolean group's operands, log a separate error if none
  remain and omit the group. Its enclosing group then continues in the same
  way. This includes groups that were authored with no operands.
- Skip invalid label comparisons individually. An empty comparison object,
  including one emptied by skipped comparisons, logs its own error and is
  omitted from its enclosing query.
- In `selected`, skip only an invalid label or inheritance entry and retain
  the other declarations. An empty `selected` object is valid. If the
  `selected` value itself is not an object, omit that field and continue with
  the other logic fields.
- Unknown top-level logic fields are logged and ignored. Unparseable JSON or
  a non-object attribute value causes that attribute to be skipped; the other
  attribute is still processed. JSON errors identify the element and attribute
  and include the original `JSON.parse()` message.

For example:

- `["and",null,{"gold":["gt",2]}]` logs the invalid `null` and retains
  `["and",{"gold":["gt",2]}]`.
- `["and",null]` logs the invalid `null`, then logs that `and` has no valid
  expressions, and is omitted entirely.
- `["or",["and",null,42],{"wood":["lt",10]}]` logs both invalid operands,
  then the empty `and`, and retains `["or",{"wood":["lt",10]}]`.

Diagnostics always use the original input paths and array indices. Action
target lookup runs within the same recursive parsing pass, so skipping an
earlier operand does not renumber the location reported for a later failure.

## Logic attributes and inheritance

`src/logic.ts` parses declarations and saves the initial configuration.
`initializeLogic(instance, instances)` saves the validated declarations and
effective logic once per instance. Later calls reuse the saved result without
rereading the attributes. Label references and query expressions are preserved
for planned runtime evaluation.

Action syntax validation, explicit inheritance resolution, label merging, and
state-target validation are implemented. This refactor still awaits the
requested build and test stages. Query evaluation remains planned.

### Logic attributes

The format uses two attributes:

- `data-logic` holds the JSON logic belonging to one instance.
- `data-common` holds reusable declarations for descendant instances. Those
  declarations do not apply to the source instance itself.

Both attributes accept these logic keys, with the following planned runtime
meanings:

- `selected`: label values contributed while the instance is selected.
- `selectable`: a query controlling whether user selection is accepted.
- `lockable`: a query controlling the `locked` state.
- `hideable`: a query controlling the `hidden` state.
- `forceSelectable`: a query controlling forced selection.

Inheritance is requested explicitly inside a declaration:

- Queries use `"inherit:<target>"` at the desired expression position, as
  described under [Query actions](#query-actions).
- `selected` uses the reserved `"inherit": "<target>"` entry to request a
  label merge, as described under [Label declarations](#label-declarations).

Shared declarations are used only where requested. Query composition follows
the designer's expression structure, and labels merge only when `selected`
contains an `inherit` entry.

### Inheritance targets

Query inheritance actions and `selected.inherit` use the same source rules:

- A target beginning with `#` matches an ancestor WIC instance's exact ID, for
  example `"inherit:#day1"` or `"inherit": "#day1"`.
- A target without `#` names a WIC tag and selects the nearest matching
  ancestor, for example `"inherit:wic-day"` or `"inherit": "wic-day"`.
  Tag names are case-insensitive; IDs are case-sensitive. These targets are
  not general CSS selectors.
- The source may be a parent at any ancestor depth, but must be an expanded
  WIC instance. Self, siblings, descendants, unrelated elements, and ordinary
  ancestor elements cannot supply inherited logic.
- Each inherited value comes from the same-named key in the matched
  ancestor's `data-common`: the containing query key for a query action, or
  `selected` for a label merge.
- A missing ancestor or missing resolved key in the matched source logs an
  error and omits that inheritance, as described under
  [Missing inheritance](#missing-inheritance). Resolution does not fall back
  to the source's `data-logic` or a more distant ancestor after finding a match.
- Invalid entries in `data-common` are logged and skipped, leaving its valid
  declarations available for inheritance. If the requested key has no
  surviving value, that inheritance is logged and omitted too.
- Before a child copies a source's key, resolve the source's own declaration.
  Any inheritance within that declaration starts from the source's parent.
  Each step therefore advances to a strict ancestor in the DOM.

For nested `wic-day` instances, an inner day's `"inherit:wic-day"` first
resolves from the closest outer day. A `wic-choice` inside the inner day then
copies that inner day's completed expression, with its inheritance already
resolved.

Every instance's `data-common` is syntax-checked and resolved during its
initialization, or earlier if a descendant needs it. State targets in shared
declarations are checked as part of that source's resolution. Source errors
are logged with the source element and original declaration path. A requested
key that does not survive also logs an error at the requesting inheritance
expression's own element and path.

### Missing inheritance

When no source can supply the requested key, log an error identifying the
element, attribute, and expression path, then treat the inheritance reference
as absent. The reference is omitted rather than replaced with a Boolean
value. This also applies to a negated inheritance action.

- In a Boolean array, remove the missing inherited operand and preserve the
  remaining operands in order. If no operands remain, log the group's own
  error and omit it, following [Error recovery](#error-recovery).
- If the entire query was the missing expression, omit that query key from
  the resolved declaration. Other queries and label declarations still apply.
- If `selected.inherit` has no source, consume the reserved entry and keep
  the local label declarations.

For example, `["or",{"gold":["gt",2]},"inherit:#missing"]` resolves to
`["or",{"gold":["gt",2]}]` when the referenced source is absent. A standalone
`"!inherit:#missing"` leaves its query key absent.

### Initial configuration reuse

The surviving configuration is saved once per instance. Absent or unusable
attributes are recorded as `undefined`, so they are not reread or reported
again during a state reset. Errors themselves are not cached. An ancestor's
shared declarations can be read and cached before that ancestor's own
initialization, so processing order does not matter. Shared declarations are
parsed and fully resolved in their source's own ancestor context before being
cached. Children copy those completed values without repeating source
resolution or copying unresolved inheritance references.

Resolve and copy inherited declarations before saving the effective
configuration. Preserve each inheritance action's position and negation in
the query structure, and perform a label merge only where `selected.inherit`
requests it. Copies must not modify the source's declarations. A later state
reset reuses this configuration without rereading attributes or resolving
inheritance again, even if someone edits the HTML manually. Label totals and
instance states remain live inputs to evaluation.

## Planned declarative reactivity

This section specifies runtime evaluation, which remains planned. Declaration
and action parsing, explicit inheritance, and configuration caching are
implemented as described in
[Logic attributes and inheritance](#logic-attributes-and-inheritance).

### Selection and state

Click opt-in and class toggling are implemented in [Click selection](#click-selection).
The following behavior remains planned:

- A selected instance contributes its effective label values to the global
  label totals.
- Deselecting it removes those values.
- Changes to global label totals reevaluate queries that depend on those
  labels, including changes propagated through live label references.
- Changes to an instance's selected, hidden, or locked state
  reevaluate queries that read that state through an action.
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

The `selected` value is an object containing label declarations and an optional
reserved `inherit` entry. Syntax checking and inheritance merging are
implemented; contributing the resulting values to label totals remains
planned. A label value may be:

- A finite number, used directly.
- A string naming another label, resolved to that label's current global total.

A string used as a label value or comparison operand remains a label name.
The action syntax described under [Query actions](#query-actions) applies to
string expressions in queries.

The `inherit` key is reserved for explicitly importing label declarations from
an ancestor's `data-common.selected`. It cannot be used as a designer-defined
label name or referenced as a label. Its value is an inheritance target, such as `"wic-day"` or
`"#day1"`:

```json
{
	"selected": {
		"gold": 2,
		"inherit": "wic-day"
	}
}
```

When `inherit` is present, copy the source's `selected` label declarations,
then overwrite matching labels with the local declarations. Local numbers
and label references both take precedence. For example, inherited
`{"gold":5,"wood":3}` and local `{"gold":2,"inherit":"wic-day"}` produce
the effective labels `{"gold":2,"wood":3}`. The reserved entry is consumed
during resolution and contributes no label value. Without `inherit`, the
object declares only its own labels; no inherited labels are merged into it.
If an explicit inheritance source is missing, the error is logged and the
local labels are retained.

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

Expression shapes and action syntax are checked by
[Query parsing](#query-parsing). The evaluation behavior described here
remains planned. A query expression may be:

- An action string in the form `"action:target"` or `"!action:target"`, whose
  Boolean result is described under [Query actions](#query-actions).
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

Multiple entries in one label-comparison object combine with OR: any
comparison may pass. For example, `{"gold":["lte",10],"weight":["lt",5]}`
passes when either comparison passes. An object with no valid comparisons
logs an error during parsing and is omitted.

### Query actions

Action syntax and targets are validated during initialization; Boolean
evaluation of instance states and label comparisons remains planned.

An action string contains an action name, a colon, and a target. An optional
leading `!` negates the Boolean result of that action. For example,
`"!inherit:wic-day"` has the same Boolean meaning as
`["not","inherit:wic-day"]`. Negation is available for every query action.

| Action | Target | Boolean result |
| --- | --- | --- |
| `inherit` | Ancestor WIC tag name or `#ID` | Result of the same query key's expression in the target's `data-common` |
| `selected` | Instance `#ID` | Whether the target instance is selected, including through forced selection |
| `hidden` | Instance `#ID` | Whether the target instance is hidden |
| `locked` | Instance `#ID` | Whether the target instance is locked |

State actions read the target's state without changing it. For example,
`"selected:#choice1"` returns whether `choice1` is selected, and
`"!locked:#choice1"` negates its locked state. State targets identify WIC
instances by ID and are not restricted to ancestors. A target is not a
general CSS selector. The `selected` action reads selection state whether
selection resulted from a click or a `forceSelectable` query.

A selection-state check is written explicitly as `"selected:#choice1"`.
A standalone instance ID is not a valid query expression. For state actions,
a missing target or a target that is not an expanded WIC instance logs an
error and omits only that action, including for negated state actions.

The parser checks the supported action name, the optional leading
`!`, and a nonempty target. State actions require a `#ID` with a nonempty ID.
Inheritance actions and `selected.inherit` follow the
[inheritance target rules](#inheritance-targets). Unknown actions and invalid
target syntax log errors and omit that action. Missing inheritance sources are
logged and omitted as described under [Missing inheritance](#missing-inheritance).
`selected.inherit` accepts a target string, not a numeric label value or a
Boolean action.

Errors identify the element, the attribute and query key, and the expression
path with original array indices. For example, an invalid inheritance action
in the query below is at `data-logic.selectable[1][2]`.

An `inherit` action uses the key of the query containing it, even when nested
inside Boolean operations. In a `selectable` query, `"inherit:wic-day"`
imports `data-common.selectable` from the matching ancestor. In a `hideable`
query, the same action imports `data-common.hideable`. The same rule applies
to `lockable` and `forceSelectable`.

The inherited expression occupies the exact position of the action in the
local query. It is evaluated for the instance using that query, including
the containing query key's label-total rules. Reading inherited logic does
not read the source instance's own state. The designer controls composition
with the surrounding Boolean operators; WIC adds no automatic `and` wrapper.
An inheritance action can also be the entire query.

Initialization replaces each resolvable inheritance action with an independent
copy of the source's already resolved expression. A negated inheritance action
is stored as `["not", copiedExpression]`. State-action strings keep their
action and negation for later reactive evaluation.

For example:

```json
{
	"selectable": [
		"and",
		["or", {"gold": ["gt", 2]}, "inherit:wic-day"],
		{"wood": ["lt", 10]}
	]
}
```

This query passes when either the `gold` comparison or the inherited
`selectable` expression passes, and the `wood` comparison also passes.
Replacing the inheritance action with `"!inherit:wic-day"` negates only the
inherited expression's result.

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
- How instances inserted after initialization are detected and expanded:
  Custom Elements, DOM observation, an explicit API, or a combination.
