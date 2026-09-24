# WIC design specification

This directory is the consolidated target design for WIC. It merges the
surviving behavior from the existing design with the accepted configuration
redesign. When an older design document conflicts with this directory, this
directory owns the target behavior.

Implementation status remains explicit. A planned rule is a requirement for
future work, not behavior that callers may assume exists today.

Setup and usage belong in the [README](../README.md). Verification procedures
and coverage belong in the [testing guide](../docs/testing.md). Agent working
agreements remain in [AGENTS.md](../AGENTS.md).

## Product objective

WIC lets website designers add reusable HTML structures and reactive behavior
to ordinary web pages without writing JavaScript. A designer should be able to:

- lay out a page with HTML and CSS;
- import one self-contained browser script;
- define reusable structures with standard `<template>` elements;
- configure each reuse through declarative elements and plain-text attributes;
- express Boolean conditions and live numeric contributions compactly; and
- inspect the normalized configuration that WIC actually saved.

WIC enhances the designer's existing DOM. Solid 2 supplies internal
fine-grained reactivity, but Solid does not render or own the page.

## Non-goals

- Designers should not need JSX, TypeScript, or JavaScript to use WIC.
- WIC does not replace designer-authored pages with a Solid-rendered tree.
- The expression language is not JavaScript and has no bitwise operations or
  general-purpose scripting facilities.
- WIC does not repair authored ID collisions or infer a different scope when a
  requested dynamic scope is missing.
- `index.html` is an exercise page, not application code shipped to consumers.

## Feature index

- **Architecture and distribution:** Tooling, bundle, runtime ownership, and
  the insertion boundary. The runtime and bundle are implemented; insertion
  discovery is planned. [Specification](design/architecture.md)
- **Template expansion:** Discovery, defaults, placeholders, replacements, and
  nested forwarding. Core expansion is implemented; final configuration merging
  and reserved-name handling are planned. [Specification](design/templates.md)
- **Initialization pipeline:** Cross-feature ordering, target binding,
  validation, and normalization. Existing startup is implemented; the
  replacement pipeline is planned. [Specification](design/initialization.md)
- **Configuration lifecycle:** Public attributes, presence, saved recipes,
  merging, and normalization. This is a planned replacement for the implemented
  legacy JSON configuration. [Specification](design/configuration.md)
- **Expression language:** Typed grammar, actions, arithmetic, conditions, and
  recovery. Planned. [Specification](design/expressions.md)
- **Reuse and targets:** `wic-copy`, CSS targets, copy precedence, and
  structural cycles. Planned. [Specification](design/copying.md)
- **Dynamic identity:** Scope lookup, automatic and dynamic IDs, dynamic counter
  names, and `wic-dynamic-id`. Planned. [Specification](design/dynamic-scope.md)
- **State and reactivity:** Click selection, live states and logging, counters,
  evaluation, numeric dependency cycles, live feedback, and reset. The
  click-toggle foundation is implemented; target behavior is otherwise planned.
  [Specification](design/reactivity.md)

The legacy `data-logic`, `data-common`, JSON expression, and `inherit`
implementation is not part of the target design. Its presence in current source
does not make that behavior current product intent.

## Task-oriented reading map

Read this index first, then only the smallest applicable set below.

- **Build, bundle, or runtime ownership:**
  [Architecture](design/architecture.md).
- **Startup phase ordering:** [Initialization](design/initialization.md), then
  the owner of each affected phase.
- **Template expansion or placeholders:** [Templates](design/templates.md).
- **Template-side configuration defaults:**
  [Templates](design/templates.md) and
  [Configuration](design/configuration.md).
- **Configuration parsing or caching:**
  [Configuration](design/configuration.md) and
  [Expressions](design/expressions.md).
- **`wic-copy` or target lookup:** [Copying](design/copying.md). Also read
  [Dynamic identity](design/dynamic-scope.md) for `@` targets.
- **Automatic IDs, dynamic scopes, or `wic-dynamic-id`:**
  [Dynamic identity](design/dynamic-scope.md) and
  [Initialization](design/initialization.md).
- **Counters or state evaluation:**
  [State and reactivity](design/reactivity.md),
  [Expressions](design/expressions.md), and
  [Configuration](design/configuration.md).
- **Expression syntax only:** [Expressions](design/expressions.md). Consult
  [Copying](design/copying.md) for copy actions.
- **Tests:** The owning feature file and the
  [testing guide](../docs/testing.md).

Dependencies at the top of each feature file narrow this further. Detailed
rules have one owner and are linked rather than repeated.

## Final public configuration surface

- Query attributes are `selectable`, `freeze`, `hide`, and `select`.
- `selected` declares counter contributions. The presence of either `selected`
  or `selectable` opts an instance into click handling.
- Queries and contributions use the plain-text language defined in
  [Expressions](design/expressions.md); they are not JSON.
- `wic-copy` stores reusable configuration without acquiring instance state.
- `dynamic-scope` marks an instance as a scope provider for descendants.
- `wic-dynamic-id` copies one final element ID into an ordinary element's
  attribute.
- Template IDs beginning with `wic-` are reserved for WIC custom elements.
- `data-logic`, `data-common`, and every special use of `inherit` are removed.
- `copy` is reserved by the contribution language and is not a counter label.

Template attribute defaults remain, but configuration attributes follow their
special merge rules instead of ordinary whole-value replacement.

## Terminology

### Designer

The person authoring the HTML, CSS, templates, instances, replacements, and
declarative behavior consumed by WIC.

### Template

A `<template>` element with an `id`. Its inert `content` defines the structure
copied into matching instances. The ID is also its template name.

### Instance

An element whose tag name matches a registered template name. For example,
`<template id="my-choice">` defines `<my-choice>` instances. Every expanded
instance receives an internal marker.

### Placeholder and replacement

A template-side `<place-holder name="...">` is a destination. An instance-side
direct child `<replace-with name="...">` supplies content for destinations with
the same name.

### Template scope

The cloned content currently being expanded. Every placeholder already in that
clone belongs to that template, including one nested inside replacement markup
for another instance.

### Query

A Boolean expression saved for `selectable`, `freeze`, `hide`, or `select`.

### Instance state

Every expanded instance has live `selectable`, `freeze`, `hide`, `select`, and
`selected` states. The four query states are the current results of their
corresponding saved queries. `selected` is mutable state reconciled from the
query states, the initial `selected` class, and accepted user clicks.

### Counter, label, and contribution

A counter is a live numeric total identified by a counter label. A selected
instance supplies one effective numeric contribution expression per label.
Contributions may be positive, negative, zero, or depend on other counters.

### Reusable recipe

The cleaned parsed declaration saved before receiver-specific dynamic-scope
substitution. Copies read this form.

### Resolved configuration

The consumer-specific configuration after template and instance merging,
copies, dynamic substitution, and validation. Runtime behavior reads this form.

### Dynamic scope

An expanded ancestor instance carrying `dynamic-scope`. It supplies its final
ID when descendants resolve leading `@` scope selectors.

## Specification boundaries

- [Templates](design/templates.md) owns DOM structure and the origin of
  template-versus-instance declarations.
- [Configuration](design/configuration.md) owns attribute presence, saved forms,
  merge rules, and normalization.
- [Expressions](design/expressions.md) owns grammar, types, parsing, and local
  error recovery.
- [Copying](design/copying.md) owns source selection, copy expansion, and
  structural copy cycles.
- [Dynamic identity](design/dynamic-scope.md) owns `@`, generated names, and
  native-attribute ID propagation.
- [State and reactivity](design/reactivity.md) owns live evaluation, state
  transitions, counter dependencies, and reset.
- [Initialization](design/initialization.md) owns ordering across those features.

Keep public syntax and behavior in these files. Implementation comments and
source pointers may explain how the current code relates to the contract, but
they must not redefine it.
