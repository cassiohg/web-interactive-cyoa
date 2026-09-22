# WIC Design Specification

This page defines WIC's objective, non-goals, and terminology, and links to its
feature specifications. Each feature file owns its detailed requirements,
subfeature status, implementation pointers, and any open design decisions.

Start with the [feature index](#feature-status), then read the relevant feature's
status table and required sections. Follow dependency links when a task crosses
feature boundaries.

Setup and usage are in the [README](../README.md); verification procedures and
coverage are in the [testing guide](testing.md). Agent working agreements are in
[AGENTS.md](../AGENTS.md).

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

| Major feature | Scope | Implementation status | Design file |
| --- | --- | --- | --- |
| Project architecture and tooling | Module responsibilities, tooling, distribution, startup, and runtime ownership | Auto-start, page-lifetime runtime, and distribution implemented; automatic discovery of inserted instances planned | [Architecture](design/architecture.md) |
| Template expansion | Discovery, attribute defaults, placeholders, replacement precedence, and nested forwarding | Implemented | [Templates](design/templates.md) |
| Logic parsing and inheritance | JSON declarations, validation, explicit inheritance, error recovery, and configuration caching | Implemented; syntax verified | [Logic configuration](design/logic-configuration.md) |
| State and reactivity | Click selection, state constraints and reset, counters, query evaluation, and contribution transformations | Click selection implemented; E2E verified. Declarative evaluation and instance state reset planned | [State and reactivity](design/reactivity.md) |

Feature files record status at the subfeature level. Planned behavior must not
be treated as available. An implemented status does not imply that verification
has passed; existing unverified qualifications remain explicit.

The [agreed new features](new-features.md) specify the upcoming configuration
language, copying, dynamic scopes and IDs, and live arithmetic contributions.
Read its task-oriented section map when working on those changes. It supersedes
conflicting target behavior in the older feature files; the implementation
statuses above continue to describe the existing code, not those new features.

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

### Counter

A planned total numeric value uniquely identified by its counter label. A
counter accumulates the contributions of selected instances and may have a
positive or negative value.

### Counter label

The string name that uniquely identifies a counter.

### Counter contribution

A finite number, or a value obtained through a counter reference, that a
selected instance adds to the counter identified by a `selected` object's
counter-label key.

### Counter comparison

A query expression entry that compares a counter with a number or another
counter. Its key is the compared counter's counter label, and its value contains
a counter-inequality name and an operand. Counter inequality is another name
for this comparison form.

### Query

A planned declarative Boolean expression evaluated as the value of
`selectable`, `lock`, `hide`, or `select`.

## Specification boundaries

Classify features by the responsibility they own. Parsing and inheritance
produce a saved configuration; state and reactivity use that configuration to
evaluate live behavior. This keeps syntax and resolution rules separate from
evaluation rules.

Keep one authoritative definition for each rule and link to it from dependent
features. Split a feature further when a substantial part can be understood and
changed independently. Update the owning specification, its subfeature status,
and this summary when behavior or implementation status changes. Link to source
files and function or type names instead of line numbers that drift as code moves.
