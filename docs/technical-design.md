# WIC technical design

These pages own internal implementation decisions and the status of current
source. The [behavioral specification](behavior.md) owns observable requirements;
[design documentation](design.md) explains the relationship between the layers.

## Architecture boundaries

WIC enhances the existing DOM without a component render tree. TypeScript is
the implementation language; Solid 2 supplies internal reactivity and ownership
without JSX or Solid-rendered components. The [runtime design](technical/runtime.md)
owns distribution tooling and browser integration.

Represent declarative formats with TypeScript types. Runtime JSON Schema
validation and speculative validation infrastructure are outside this design.
Keep parsing and saved configuration separate from live evaluation. The
[configuration model](technical/initialization.md#saved-forms) owns that
separation and the source/consumer provenance needed by later passes.

## Feature map

Each linked technical section owns its subfeature status and implementation
pointers. Planned entries identify requirements not implemented by current
source. Parser verification covers the implemented format; it does not
establish support for the specified expression language.

| Feature | Behavioral owner | Technical design and status |
| --- | --- | --- |
| Tooling, distribution, startup, lifetime, later insertions | [Runtime](behavior/runtime.md) | [Runtime](technical/runtime.md#feature-status) |
| Template expansion and replacements | [Templates](behavior/templates.md) | [Templates](technical/templates.md#feature-status) |
| Attributes, reusable elements, and merging | [Configuration](behavior/configuration.md) | [Configuration](technical/initialization.md#configuration-status) |
| Saved configuration and normalization | [Initialization](behavior/initialization.md) | [Initialization](technical/initialization.md#initialization-status) |
| Copies and receiving contexts | [Copying](behavior/copying.md) | [Copies](technical/initialization.md#copying-status) |
| Dynamic scopes and IDs | [Scopes](behavior/scopes.md) | [Names](technical/initialization.md#scope-status) |
| Shared target lookup | [Targets](behavior/targets.md) | [Bindings](technical/initialization.md#target-status) |
| Native attribute helper | [Helper](behavior/dynamic-id.md) | [Assignments](technical/initialization.md#helper-status) |
| Expression parsing and representation | [Expressions](behavior/expressions.md) | [Expressions](technical/expressions.md#feature-status) |
| Live contributions and conditional values | [Contributions](behavior/contributions.md) | [Contributions](technical/reactivity.md#contribution-status) |
| Selection, propagation, and reset | [State](behavior/state.md) | [State](technical/reactivity.md#state-status) |
| Structural cycle rejection | [Cycles](behavior/cycles.md) | [Validation](technical/validation.md#cycle-status) |
| Recovery and runtime diagnostics | [Diagnostics](behavior/diagnostics.md) | [Diagnostics](technical/validation.md#diagnostic-status) |

## Reading and maintaining technical designs

Current-code descriptions explain the implementation that exists. Planned
sections record established internal constraints; algorithms, interfaces, and
representations beyond those constraints remain implementation work. Link to
behavioral rules instead of copying their definitions into technical pages.

Keep enduring technical decisions here. Task-specific work order and recovery
checkpoints belong in the [task log](../AGENTS.md#task-recovery), and tooling
and code-documentation conventions belong in the
[development guide](development.md).
