# Project architecture and tooling

This file owns project structure, tooling constraints, distribution, startup,
runtime ownership, and the boundary for discovering newly inserted instances.
See the [project overview](../design.md) for objectives and terminology.

**Dependencies:** Startup invokes [template expansion](templates.md#template-discovery-and-expansion),
[logic initialization](logic-configuration.md#logic-attributes-and-inheritance),
and [click selection](reactivity.md#click-selection). Read those contracts when
changing the startup sequence.

## Feature status

| Subfeature | Implementation status | Detailed definition |
| --- | --- | --- |
| Project architecture and tooling | Implemented | [Definition](#tooling-and-module-responsibilities) |
| Runtime and distribution | Implemented | [Definition](#runtime-and-distribution) |
| Browser auto-start and page-lifetime runtime | Implemented | [Definition](#initialization-and-runtime-ownership) |
| Automatic handling of dynamically inserted instances | Planned | [Definition](#dynamic-instance-insertion) |

## Tooling and module responsibilities

**Implementation:** [package.json](../../package.json), [tsconfig.json](../../tsconfig.json),
and [vite.config.ts](../../vite.config.ts) define dependencies, TypeScript
settings, development commands, and the browser build.

WIC is a TypeScript library that enhances existing DOM. Solid 2 supplies internal
reactive ownership; the library does not introduce JSX or Solid-rendered
components. Bun manages dependencies and scripts, and Vite serves the exercise
page and builds the bundle. The root `index.html` exercises designer markup and
is not part of the distributed product.

| Source | Responsibility and entry points |
| --- | --- |
| [src/index.ts](../../src/index.ts) | Document readiness and startup through `start()` |
| [src/templates.ts](../../src/templates.ts) | Template discovery and expansion through `expandTemplates()` |
| [src/logic.ts](../../src/logic.ts) | Declaration parsing, inheritance resolution, and saved configuration through `initializeLogic()`; counter-reference dependency checks through `validateCounterDependencies()` |
| [src/queries.ts](../../src/queries.ts) | Query shapes and action syntax through `QueryExpression` and `parseQueryValue()` |
| [src/selection.ts](../../src/selection.ts) | Click handling through `handleSelectionClick()` |

Setup and command recipes live in the [README](../../README.md#development).
Verification procedures and coverage live in the [testing guide](../testing.md).

## Runtime and distribution

**Implementation:** [src/index.ts](../../src/index.ts), `start()` and the readiness gate;
[vite.config.ts](../../vite.config.ts), the `build.lib` configuration.
The generated bundle is not edited directly.

The library entry is `src/index.ts`. WIC auto-starts when the document is ready.
Its distribution artifact, `dist/wic.min.js`, is one self-contained, minified
IIFE with Solid 2 bundled. A consuming site needs no separate Solid installation,
package manager, or application JavaScript.

## Initialization and runtime ownership

**Implementation:** [src/index.ts](../../src/index.ts), `start()`, its
`createRoot()` call, and the document-readiness gate.

**Verification:** [tests/e2e/selection.spec.ts](../../tests/e2e/selection.spec.ts)
covers retained DOM and state after insertions, page reload, absence of a public
restart API, and startup when the bundle loads after document readiness.

WIC starts one runtime for the current document. If the document is still
loading, startup waits for `DOMContentLoaded` with a listener that runs once.
Otherwise, startup runs immediately.

Startup creates a Solid ownership root and performs these steps inside it:

1. Expand templates throughout the document with `expandTemplates(document)`.
2. Save each expanded instance's initial logic configuration with `initializeLogic()`,
   then call `validateCounterDependencies()` on the saved declarations as defined by
   [counter dependency validation](logic-configuration.md#counter-dependency-validation).
3. Register one document click listener using `handleSelectionClick()`.

The runtime, its Solid ownership root, and the document click listener remain
active for the page's lifetime. Refreshing the webpage starts a new document
and runtime. Runtime restart, manual reinitialization, and runtime disposal are
not supported public operations; there is no public `initialize(root)` API.

Startup performs one expansion scan. Automatic discovery and expansion of later
insertions are [planned](#dynamic-instance-insertion). The document listener can
already handle clicks on newly inserted elements with a `selected` attribute according to the
[click-selection rules](reactivity.md#click-selection).

The planned [instance state reset](reactivity.md#instance-state-reset) restores
saved state within this same runtime, preserving the ownership root, expanded
DOM, and click listener.

## Planned behavior

### Dynamic instance insertion

**Implementation:** Not implemented. The existing scan is
[expandTemplates()](../../src/templates.ts); it is called during startup by
[start()](../../src/index.ts).

Automatic detection and expansion of instances inserted after initialization
remain planned. The startup scan does not observe subsequent DOM insertions.
The detection mechanism is an [open decision](#open-design-decisions).

## Open design decisions

- How instances inserted after initialization are detected and expanded:
  Custom Elements, DOM observation, an explicit API, or a combination.
