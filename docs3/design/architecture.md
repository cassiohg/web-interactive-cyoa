# Project architecture and tooling

This file owns project structure, tooling constraints, distribution, runtime
ownership, and the boundary for discovering instances inserted after startup.
See the [design index](../design.md) for terminology and status conventions.

**Dependencies:** [Initialization](initialization.md) owns startup phase order.
[Templates](templates.md) owns expansion, and [State and reactivity](reactivity.md)
owns the page-lifetime click and reactive behavior.

## Feature status

| Subfeature | Status |
| --- | --- |
| TypeScript, Bun, and Vite project structure | Implemented |
| Self-contained browser distribution | Implemented |
| Browser auto-start and page-lifetime Solid ownership | Implemented |
| Final multi-phase initialization pipeline | Planned replacement |
| Automatic handling of later inserted instances | Planned |

## Tooling and module responsibilities

**Current implementation:** [package.json](../../package.json),
[tsconfig.json](../../tsconfig.json), and [vite.config.ts](../../vite.config.ts)
define dependencies, TypeScript settings, commands, and the browser build.

WIC is a TypeScript library that enhances an existing DOM. Solid 2 supplies
internal reactive ownership. The library does not introduce JSX or a
Solid-rendered component tree. Bun manages dependencies and scripts, and Vite
serves the exercise page and builds the browser bundle.

Current source boundaries are:

| Source | Current responsibility |
| --- | --- |
| [src/index.ts](../../src/index.ts) | Document readiness and startup through `start()` |
| [src/templates.ts](../../src/templates.ts) | Template discovery and expansion through `expandTemplates()` |
| [src/logic.ts](../../src/logic.ts) | Legacy configuration parsing and cached declarations |
| [src/queries.ts](../../src/queries.ts) | Legacy query types and parser |
| [src/selection.ts](../../src/selection.ts) | Document click handling through `handleSelectionClick()` |

The configuration and query modules require substantial replacement to satisfy
the final design. New internal modules may be introduced when they give one of
the design responsibilities a clear owner; the public design does not require a
particular file split.

## Runtime and distribution

**Current implementation:** [src/index.ts](../../src/index.ts), `start()` and
its readiness gate; [vite.config.ts](../../vite.config.ts), `build.lib`.

The library entry is `src/index.ts`. WIC auto-starts once the document is ready.
Its distribution artifact is one self-contained minified IIFE with Solid 2
bundled. A consuming site needs no separate Solid installation, package manager,
or application JavaScript. The generated distribution file is never edited by
hand.

The root `index.html` exercises representative designer markup and is not part
of the distributed product.

## Page-lifetime runtime ownership

If the document is loading, startup waits for `DOMContentLoaded` with a
one-shot listener. Otherwise it starts immediately.

One Solid ownership root and one document click listener live for the current
document's lifetime. A page refresh creates a new document and runtime. Runtime
restart, manual reinitialization, and disposal are not public operations; there
is no public `initialize(root)` contract.

Startup must execute the ordered contract in
[Initialization](initialization.md). The runtime then evaluates only saved
resolved configurations. Editing source attributes or IDs does not reparse,
recopy, or retarget initialized instances.

The planned [state reset](reactivity.md#instance-state-reset) occurs inside the
same ownership root and preserves the expanded DOM and click listener.

## Dynamic instance insertion

**Status:** Planned. Current startup performs one expansion scan.

Automatic discovery and expansion of instances inserted after initialization
requires a separate design decision. Possible mechanisms include Custom
Elements, DOM observation, an explicit API, or a combination. Until one is
chosen, later nodes are not instances merely because their tag matches a
template.

The document listener may observe later clicks, but final click eligibility
requires the internal marker assigned during instance expansion. Therefore an
uninitialized inserted element must not accidentally acquire instance behavior
from a `selected` or `selectable` attribute alone.

## Open decision

- Choose the mechanism and lifecycle for discovering and initializing later
  inserted instances without violating save-once configuration and target
  binding.
