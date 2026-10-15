# Runtime architecture

This page owns tooling integration, module responsibilities, Solid ownership,
and startup orchestration. Observable delivery and lifetime guarantees belong
to [runtime behavior](../behavior/runtime.md).

## Feature status

| Subfeature | Status | Definition |
| --- | --- | --- |
| TypeScript, Bun, Vite, and Solid 2 foundation | Implemented | [Tooling](#tooling-and-module-responsibilities) |
| Self-contained browser distribution | Implemented | [Runtime and distribution](#distribution) |
| One document-lifetime startup runtime | Implemented | [Runtime ownership](#startup-and-ownership) |
| Automatic handling of instances inserted after startup | Planned | [Later insertions](../behavior/runtime.md#later-insertions) |

## Tooling and module responsibilities

**Sources:** [package.json](../../package.json), [tsconfig.json](../../tsconfig.json),
and [vite.config.ts](../../vite.config.ts).

Vite uses `playground/` as its development root, serving
[playground/index.html](../../playground/index.html) at `/` as an exercise page.
The `/src` alias resolves to the repository's `src/` directory so the page can
load the library source. Builds use the repository root and the library entry
defined below. That HTML is designer markup for exercising WIC, not consumer
application code. Dependency and generated-file conventions belong to the
[development guide](../development.md#tooling-and-code-conventions).

| Source | Current responsibility |
| --- | --- |
| [src/index.ts](../../src/index.ts) | Readiness gate and `start()` |
| [src/templates.ts](../../src/templates.ts) | `expandTemplates()` and expansion helpers |
| [src/selection.ts](../../src/selection.ts) | `handleSelectionClick()` |
| [src/logic.ts](../../src/logic.ts) | Initial configuration cache, JSON attribute parsing, inheritance, and simple counter-cycle validation |
| [src/queries.ts](../../src/queries.ts) | `QueryExpression` and `parseQueryValue()` for the current JSON format |

## Distribution

The Vite library entry is `src/index.ts`; the output is a minified IIFE at
`dist/wic.min.js` that bundles Solid 2. This implements the
[self-contained distribution requirement](../behavior/runtime.md#runtime-and-distribution).

## Startup and ownership

**Source:** [src/index.ts](../../src/index.ts), `start()` and its readiness gate.

Implement [readiness behavior](../behavior/runtime.md#browser-startup-and-runtime-ownership)
with a one-time `DOMContentLoaded` listener while `document.readyState` is
`loading`, or call `start()` immediately otherwise.

`start()` creates one page-lifetime Solid `createRoot()` ownership root. Within
it, current code calls `expandTemplates(document)`, runs `initializeLogic()`
for the returned instances, runs `validateCounterDependencies()`, and registers
one document click listener using `handleSelectionClick()`.

The planned configuration passes belong to the
[initialization pipeline](initialization.md#initialization-pipeline). Listener
registration follows initialization and does not wait for reactive convergence.
Reset runs inside the existing ownership root; its public guarantees belong
to [reset behavior](../behavior/state.md#reset).

## Later insertions

The current startup invokes `expandTemplates(document)` once. There is no
insertion-discovery mechanism. The existing listener's narrower implementation
is described in [current click handling](reactivity.md#current-click-handler).

The mechanism for the [planned insertion feature](../behavior/runtime.md#later-insertions)
is unresolved: Custom Elements, DOM observation, an explicit API, or a
combination were identified as candidates. This list chooses no mechanism and
introduces no public API. Any choice affecting public activation behavior must
be settled in the behavioral specification before implementation.
