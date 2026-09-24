# WIC design

WIC enhances designer-authored HTML with reusable structures and reactive
behavior. Designers use HTML, CSS, standard templates, and declarative
attributes; they need no JavaScript, JSX, TypeScript, or separate Solid setup.
Solid 2 supplies internal reactivity and does not render or own the page.

This specification incorporates the design rooted at
[`docs/design.md`](../docs/design.md), its reconciliation in
[`docs/last-context2.md`](../docs/last-context2.md), and subsequent agreed state
and diagnostic changes. These pages are the self-contained implementation
requirements and control conflicts with those earlier documents. The source
documents are provenance, not required reading.

## How to read this specification

Start with the relevant row below. Read that page's status and owning sections,
then follow its dependency links only for the behavior being changed. Each
detailed rule has one owner. Examples illustrate rules rather than extending
the language. Unsettled behavior is indexed in [open decisions](design/open-decisions.md).

| Work | Start here | Read next when needed |
| --- | --- | --- |
| Startup, build, ownership | [Architecture](design/architecture.md) | [Initialization](design/initialization.md) for configuration phases |
| HTML expansion and replacements | [Templates](design/templates.md) | [Configuration merging](design/configuration.md#template-and-instance-merging), [IDs](design/scopes.md#final-ids) |
| Attributes, reusable elements, merging | [Configuration](design/configuration.md) | [Saved forms](design/initialization.md#saved-forms), [copying](design/copying.md) |
| Parser or serializer | [Expressions](design/expressions.md) | [Contributions](design/contributions.md), [recovery](design/diagnostics.md), [normalization](design/initialization.md#inspector-output) |
| Reusable copies | [Copying](design/copying.md) | [Targets](design/targets.md), [saved forms](design/initialization.md#saved-forms), [copy cycles](design/cycles.md#copy-cycles) |
| Dynamic names | [Scopes and IDs](design/scopes.md) | [Target binding](design/targets.md), [initialization order](design/initialization.md#initialization-order) |
| Target lookup | [Targets](design/targets.md) | [Scopes](design/scopes.md) for standalone dynamic IDs |
| Live arithmetic and conditional amounts | [Contributions](design/contributions.md) | [Expressions](design/expressions.md), [dependency cycles](design/cycles.md#contribution-dependencies) |
| Selection and reactive states | [State](design/state.md) | [Contributions](design/contributions.md), [expression semantics](design/expressions.md) |
| Structural validation | [Cycles](design/cycles.md) | [Merging](design/configuration.md#template-and-instance-merging), [diagnostics](design/diagnostics.md) |
| Ordinary HTML ID references | [Native attribute helper](design/dynamic-id.md) | [Targets](design/targets.md), [initialization](design/initialization.md#initialization-order) |
| Errors and live diagnostics | [Diagnostics](design/diagnostics.md) | The affected syntax or runtime owner |

## Feature status

Status describes the current source, not an implementation performed by this
documentation task. Existing verification qualifications come from the source
specification; no builds or tests were rerun. A working older parser does not
establish support for the target language below.

| Feature | Current implementation | Target owner |
| --- | --- | --- |
| Tooling, bundle, readiness, page-lifetime ownership | Implemented | [Architecture](design/architecture.md) |
| Template discovery, ordinary defaults, placeholders, forwarding | Implemented | [Templates](design/templates.md) |
| Reserved template prefix and instance marker | Planned | [Configuration](design/configuration.md), [state](design/state.md) |
| Plain query/contribution attributes and new merges | Planned; current parser supports a different format | [Configuration](design/configuration.md), [expressions](design/expressions.md) |
| Two saved forms and phased normalization | Planned; an initial-configuration cache exists | [Initialization](design/initialization.md) |
| Copies, dynamic scopes/IDs, shared CSS targeting, native helper | Planned | [Copying](design/copying.md), [scopes](design/scopes.md), [targets](design/targets.md), [helper](design/dynamic-id.md) |
| Recovery for target syntax | Planned; older syntax verified | [Diagnostics](design/diagnostics.md) |
| Copy/contribution cycle checks | Older syntax verified; target planned | [Cycles](design/cycles.md) |
| Click class toggling | Implemented; E2E verified | [State](design/state.md#click-selection) |
| Click opt-in via either attribute on marked instances | Planned | [State](design/state.md#click-selection) |
| Declarative state, counters, arithmetic, conditionals, reset | Planned | [State](design/state.md), [contributions](design/contributions.md) |
| State logs and yielding | Planned | [State](design/state.md), [diagnostics](design/diagnostics.md) |
| General state-feedback cycle checks | Deferred | [Cycles](design/cycles.md#state-feedback-cycles) |
| Automatic discovery of later insertions | Planned; detection mechanism open | [Architecture](design/architecture.md#later-insertions) |

Each feature page refines this status and identifies existing source symbols
to inspect. Those pointers do not prescribe the final module layout or promise
new behavior in the current implementation.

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
| Counter | The total of selected instances' effective contributions; totals may be positive or negative |
| Contribution | An instance's current numeric amount for a counter, calculated from its saved expression |
| Query | A Boolean expression for `selectable`, `select`, `freeze`, `hide`, or contribution conditions |
| Instance state | A live Boolean `selected`, `selectable`, `select`, `freeze`, or `hide` value on an instance |
| Reusable configuration | Cleaned declarations retained for copying into another receiving context |
| Resolved configuration | The receiving instance's bound and validated configuration used at runtime |

Template scope controls content replacement. Dynamic scope controls names.
They are separate mechanisms.

## Implementation boundaries

WIC enhances the existing DOM; it does not replace pages with a component
render tree. Its distribution is one self-contained script. The root
`index.html` is an exercise page, not consumer application code.

Represent declarative formats with TypeScript types. Runtime JSON Schema
validation and speculative validation infrastructure are outside this design.
The expression language is restricted WIC syntax, not arbitrary JavaScript.

Keep parsing and saved configuration separate from live evaluation. Preserve
source/consumer provenance without giving a reusable definition instance
behavior. Keep implemented, planned, and undecided behavior distinct when
updating these pages.

Setup is in [README.md](../README.md). Work and verification authorization
remain in [AGENTS.md](../AGENTS.md); procedures are in
[development.md](../docs/development.md) and [testing.md](../docs/testing.md).
