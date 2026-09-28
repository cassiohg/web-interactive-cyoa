# WIC behavioral specification

WIC enhances designer-authored HTML with reusable structures and reactive
behavior. Designers use HTML, CSS, standard templates, and declarative
attributes; they need no application JavaScript, JSX, TypeScript, or separate
reactivity setup. The designer owns the HTML and CSS.

This specification defines required and permitted behavior, including behavior
necessarily implied by those definitions. Other behavior is unsupported.
Known unresolved choices within required or planned features are indexed in
[open decisions](behavior/open-decisions.md); missing definitions alone do not
create open decisions. The [technical feature map](technical-design.md#feature-map)
links to implementation status, which must be checked before relying on a feature.

## Behavioral owners

| Subject | Owning definition |
| --- | --- |
| Distribution, startup, and document lifetime | [Runtime](behavior/runtime.md) |
| Template discovery, defaults, replacements, and forwarding | [Templates](behavior/templates.md) |
| Element roles, attribute presence, and merge precedence | [Configuration](behavior/configuration.md) |
| Expression grammar, state actions, arithmetic, and rounding | [Expressions](behavior/expressions.md) |
| Contribution syntax, live amounts, and conditional values | [Contributions](behavior/contributions.md) |
| Reusable recipes and copy substitution | [Copying](behavior/copying.md) |
| Dynamic ancestry, counter names, and final IDs | [Scopes](behavior/scopes.md) |
| Target matching and operation-specific suitability | [Targets](behavior/targets.md) |
| Observable initialization order, normalization, and binding lifetime | [Initialization](behavior/initialization.md) |
| Selection, query contexts, propagation, and reset | [State](behavior/state.md) |
| Prohibited copy/contribution dependencies and rejection boundaries | [Cycles](behavior/cycles.md) |
| Native attribute assignments | [Dynamic ID helper](behavior/dynamic-id.md) |
| Error recovery, diagnostic content, and state logs | [Diagnostics](behavior/diagnostics.md) |

## Terminology

| Term | Meaning |
| --- | --- |
| Designer | Author of the HTML, CSS, templates, replacements, and declarative behavior |
| Template | A standard `<template id="my-choice">` whose ID names the matching instance tag |
| Instance | An element expanded from its matching template, such as `<my-choice>` |
| Placeholder | A template-side `<place-holder name="...">` content destination |
| Replacement | An instance-side `<replace-with name="...">` whose children supply a placeholder |
| Template scope | The clone currently being expanded; includes its placeholders inside nested replacement wrappers |
| Dynamic scope | An ancestor instance marked `dynamic-scope`, used to bind dynamic names |
| Counter label | A string identifying one numeric counter |
| Counter | A named total defined by [contribution semantics](behavior/contributions.md#live-amounts-and-counters) |
| Contribution | An instance's current numeric amount for a counter, calculated from its saved expression |
| Query | A Boolean expression for `selectable`, `select`, `freeze`, `hide`, or contribution conditions |
| Instance state | A live Boolean `selected`, `selectable`, `select`, `freeze`, or `hide` value on an instance |
| Reusable configuration | The recipe supplied by a [copy source](behavior/copying.md#sources-and-receiving-context) |
| Resolved configuration | A receiving instance's effective configuration, reflected in [inspector output](behavior/initialization.md#inspector-output) |

Template scope controls content replacement. Dynamic scope controls names.
They are separate mechanisms.
