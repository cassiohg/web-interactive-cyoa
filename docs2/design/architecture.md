# Architecture

WIC is a TypeScript library that enhances designer-authored DOM. It uses Solid 2
for internal reactive ownership, without JSX, Solid-rendered components, or
ownership of the page's HTML. This page owns project tooling, distribution,
browser startup, and runtime lifetime.

## Feature status

| Subfeature | Status | Definition |
| --- | --- | --- |
| TypeScript, Bun, Vite, and Solid 2 foundation | Implemented | [Tooling](#tooling-and-module-responsibilities) |
| Self-contained browser distribution | Implemented | [Runtime and distribution](#runtime-and-distribution) |
| One document-lifetime startup runtime | Implemented | [Runtime ownership](#browser-startup-and-runtime-ownership) |
| Browser yielding during live updates | Planned | [Propagation](state.md#reactive-propagation) |
| Automatic handling of instances inserted after startup | Planned | [Later insertions](#later-insertions) |

The implemented status describes retained current source behavior. Configuration
initialization is being replaced; its final ordering belongs to
[Initialization order](initialization.md#initialization-order).

## Tooling and module responsibilities

**Implementation:** [package.json](../../package.json), [tsconfig.json](../../tsconfig.json),
and [vite.config.ts](../../vite.config.ts).

Bun manages dependencies and project scripts. Vite serves the exercise page and
builds the library. The root [index.html](../../index.html) is designer markup for
exercising WIC; it is not distributed application code.

| Source | Current responsibility |
| --- | --- |
| [src/index.ts](../../src/index.ts) | Browser readiness gate and `start()` |
| [src/templates.ts](../../src/templates.ts) | `expandTemplates()` and template expansion helpers |
| [src/selection.ts](../../src/selection.ts) | `handleSelectionClick()` document event handling |
| [src/logic.ts](../../src/logic.ts) | Current parsing and cache; target saved forms and copy resolution planned |
| [src/queries.ts](../../src/queries.ts) | `QueryExpression` and `parseQueryValue()`; target expression language planned |

## Runtime and distribution

**Implementation:** [src/index.ts](../../src/index.ts) `start()` and
[vite.config.ts](../../vite.config.ts) library build configuration.

The library entry is `src/index.ts`. The build produces `dist/wic.min.js`, one
self-contained minified IIFE that bundles Solid 2. A consuming page needs no
separate Solid installation, package manager, or application JavaScript.

Do not edit `dist/wic.min.js` directly.

## Browser startup and runtime ownership

**Implementation:** [src/index.ts](../../src/index.ts) `start()`, its `createRoot()`
call, and the document-readiness gate.

WIC starts one runtime for the current document. If `document.readyState` is
`loading`, it registers a one-time `DOMContentLoaded` listener. Otherwise it
starts immediately. Loading the bundle after document readiness therefore does
not defer startup.

`start()` creates one Solid `createRoot()` ownership root. The retained runtime
contract is one page-lifetime root and one document click listener; refreshing
the page creates a new document and runtime. There is no public restart,
dispose, or manual `initialize(root)` API.

Within that root, the final work occurs in the observable phases defined by
[Initialization order](initialization.md#initialization-order). In particular,
template expansion completes before configuration processing, and the click
listener is registered for the page lifetime after initialization.

Configuration initialization and listener registration do not require live
queries to reach a stable state. The planned
[reactive propagation policy](state.md#reactive-propagation) yields between
bounded batches so continuing updates leave the browser available for
interaction and [diagnostics](diagnostics.md#state-transition-logging).

A future reset restores state within this same ownership root. It preserves
expanded DOM and the document listener; its behavior is defined in
[Reset](state.md#reset).

## Later insertions

**Implementation:** Not implemented. The current startup calls
[`expandTemplates(document)`](../../src/templates.ts), exactly once.

Instances and definitions inserted after startup are not automatically
discovered, expanded, initialized, or assigned final IDs. The eventual
detection mechanism remains undecided and is owned by
[Open decisions](open-decisions.md#later-insertions).

The enduring document click listener can respond to a later inserted element
only when it already has the planned WIC instance marker and a present
`selected` or `selectable` attribute, subject to the state rules in
[Click selection](state.md#click-selection).
This does not perform template expansion or configuration initialization.
