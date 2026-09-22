# WIC design

WIC enhances designer-authored HTML with reusable structures and reactive
behavior. Designers use HTML, CSS, standard templates, and declarative
attributes; they need no JavaScript, JSX, TypeScript, or separate Solid setup.
Solid 2 supplies internal reactivity and does not render or own the page.

This is the surviving design from the specification rooted at
[`docs/design.md`](../docs/design.md), reconciled with
[`docs/last-context2.md`](../docs/last-context2.md). The latter controls
conflicting decisions. These pages are self-contained implementation
requirements; the source documents are provenance, not required reading.

## How to read this specification

Start with the relevant row below. Read that page's status and owning sections,
then follow its dependency links only for the behavior being changed. Each
detailed rule has one owner. Examples illustrate rules rather than extending
the language. Unsettled behavior is indexed in [open decisions](open-decisions.md).

| Work | Start here | Read next when needed |
| --- | --- | --- |
| Startup, build, ownership | [Architecture](architecture.md) | [Initialization](initialization.md) for configuration phases |
| HTML expansion and replacements | [Templates](templates.md) | [Configuration merging](configuration.md#template-and-instance-merging), [IDs](scopes.md#final-ids) |
| Attributes, reusable elements, merging | [Configuration](configuration.md) | [Saved forms](initialization.md#saved-forms), [copying](copying.md) |
| Parser or serializer | [Expressions](expressions.md) | [Contributions](contributions.md), [recovery](diagnostics.md), [normalization](initialization.md#inspector-output) |
| Reusable copies | [Copying](copying.md) | [Targets](targets.md), [saved forms](initialization.md#saved-forms), [copy cycles](cycles.md#copy-cycles) |
| Dynamic names | [Scopes and IDs](scopes.md) | [Target binding](targets.md), [initialization order](initialization.md#initialization-order) |
| Target lookup | [Targets](targets.md) | [Scopes](scopes.md) for standalone dynamic IDs |
| Live arithmetic and conditional amounts | [Contributions](contributions.md) | [Expressions](expressions.md), [dependency cycles](cycles.md#contribution-dependencies) |
| Selection and reactive states | [State](state.md) | [Contributions](contributions.md), [expression semantics](expressions.md) |
| Structural validation | [Cycles](cycles.md) | [Merging](configuration.md#template-and-instance-merging), [diagnostics](diagnostics.md) |
| Ordinary HTML ID references | [Native attribute helper](dynamic-id.md) | [Targets](targets.md), [initialization](initialization.md#initialization-order) |
| Invalid input and error reporting | [Diagnostics](diagnostics.md) | The affected syntax or cycle owner |

## Feature status

Status describes the current source, not an implementation performed by this
documentation task. Existing verification qualifications come from the source
specification; no builds or tests were rerun. A working older parser does not
establish support for the target language below.

| Feature | Current implementation | Target owner |
| --- | --- | --- |
| Tooling, bundle, readiness, page-lifetime ownership | Implemented | [Architecture](architecture.md) |
| Template discovery, ordinary defaults, placeholders, forwarding | Implemented | [Templates](templates.md) |
| Reserved template prefix and instance marker | Planned | [Configuration](configuration.md), [state](state.md) |
| Plain query/contribution attributes and new merges | Planned; current parser supports a different format | [Configuration](configuration.md), [expressions](expressions.md) |
| Two saved forms and phased normalization | Planned; an initial-configuration cache exists | [Initialization](initialization.md) |
| Copies, dynamic scopes/IDs, shared CSS targeting, native helper | Planned | [Copying](copying.md), [scopes](scopes.md), [targets](targets.md), [helper](dynamic-id.md) |
| Recovery and dependency graphs for the target language | Planned; older syntax validation was verified | [Diagnostics](diagnostics.md), [cycles](cycles.md) |
| Click class toggling | Implemented; existing E2E verified; instance-only eligibility still planned | [State](state.md#click-selection) |
| Declarative state, counters, arithmetic, conditionals, reset | Planned | [State](state.md), [contributions](contributions.md) |
| Automatic discovery of later insertions | Planned; detection mechanism open | [Architecture](architecture.md#later-insertions) |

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
| Query | A Boolean expression used by `selectable`, `select`, `lock`, `hide`, or a contribution condition |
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
