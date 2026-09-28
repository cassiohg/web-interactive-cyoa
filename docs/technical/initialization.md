# Configuration model and initialization design

This page owns saved representations, caching, and configuration pass
integration. Behavioral owners define [configuration](../behavior/configuration.md),
[copy recipes](../behavior/copying.md), [names](../behavior/scopes.md),
[targets](../behavior/targets.md), [helper assignments](../behavior/dynamic-id.md),
and [observable initialization](../behavior/initialization.md).

## Configuration status

| Subfeature | Status |
| --- | --- |
| Individual query attributes and contribution text | Planned |
| `wic-copy` definition elements | Planned |
| Presence independent of valid content | `selected` click opt-in implemented; `selectable` presence and parsing planned |
| Template/instance configuration merges | Planned; ordinary template defaults implemented |

**Sources:** [src/logic.ts](../../src/logic.ts), `initializeLogic()`,
`resolveSelected()`, and `resolveQueryAction()`; [src/templates.ts](../../src/templates.ts),
`applyTemplateAttributes()`. They do not implement the specified configuration
format or merge behavior.

## Initialization status

| Subfeature | Status |
| --- | --- |
| Parse once and reuse initial configuration | Implemented for supported syntax; syntax verified |
| Separate reusable/resolved forms | Planned |
| Final-ID and target-binding phases | Planned |
| Inspector normalization and helper assignment stage | Planned |

**Sources:** [src/index.ts](../../src/index.ts), `start()`;
[src/logic.ts](../../src/logic.ts), `initializeLogic()` and `initialConfigurations`.
The existing cache is described below; separate reusable/resolved forms are planned.

## Copying status

| Subfeature | Status |
| --- | --- |
| Query copies with explicit source attributes | Planned |
| Contribution copies and grouped source lists | Planned |
| Receiver-context substitution and contextual copy graph | Planned |

**Sources:** [src/logic.ts](../../src/logic.ts), `resolveQueryAction()`,
`resolveSelected()`, and `initialConfigurations`. Current ancestor inheritance
does not implement the specified copy system.

## Scope status

| Subfeature | Status |
| --- | --- |
| Instance scope levels and dynamic counter names | Planned |
| Automatic instance IDs and dynamic element IDs | Planned |
| Missing-depth substitution | Planned |

Receiver-context binding is tracked by [copying status](#copying-status).

**Integration points:** [src/templates.ts](../../src/templates.ts),
`expandTemplates()` and `expandInstance()`; [src/index.ts](../../src/index.ts),
`start()`. They do not currently assign final IDs or bind dynamic names.

## Target status

| Subfeature | Status |
| --- | --- |
| Document-wide CSS targets and first-match suitability | Planned |
| Standalone dynamic ID targets | Planned |
| Fixed bindings with live target state | Planned |

**Source:** [src/logic.ts](../../src/logic.ts), `resolveQueryAction()`. Its
current ID lookup does not implement the shared targeting contract.

## Helper status

| Subfeature | Status |
| --- | --- |
| Helper element and native attribute assignment | Planned |
| Bound selectors and document-order writes | Planned |

No helper implementation exists. [src/index.ts](../../src/index.ts), `start()`,
is the integration point for assignment after normalization.

## Current configuration cache

`initialConfigurations` is a page-lifetime `Map<HTMLElement, InitialConfiguration>`.
An entry caches `dataCommon`, `dataLogic`, `selected`, and `effectiveLogic`.
Own-property presence distinguishes an unread field from a completed read
whose result is `undefined`. `initializeLogic()` saves an effective clone after
reading local and shared declarations; ancestor shared declarations can be
cached before the ancestor's own initialization turn.

`readDataAttribute()` decodes JSON from `data-logic` or `data-common`.
`readSelectedAttribute()` caches contributions from the JSON `selected`
attribute. `resolveSelected()` merges explicit ancestor contributions with
local entries. `resolveQueryAction()` and `readInheritedValue()` copy shared
queries from a matching ancestor's `data-common`, resolved in that source's
ancestor context. This is the current format, not receiver-context copying.
The [parser description](expressions.md#current-parser) records its expression types.

`counterContributionOrigins` keeps authored instance/path metadata separately
from contribution values. `elementDescriptions` caches the first diagnostic
description. Neither structure supplies live state; that runtime is planned.

## Saved forms

Preserve two typed forms for each configured element:

| Form | Representation responsibility |
| --- | --- |
| Reusable | Cleaned parsed declarations, dynamic-reference nodes, declaration layers, and provenance needed for another consumer's resolution |
| Resolved | The receiving instance's bound and validated effective configuration used by evaluation and serialization |

These representations implement [recipe semantics](../behavior/copying.md#sources-and-receiving-context).
Keep template and instance layers until [merging](../behavior/configuration.md#template-and-instance-merging)
has enough consumer context; a flattened display string cannot carry that data.

Keep mutable instance states and the reset baseline separate from both saved
forms. Save query expressions and target bindings independently of their live
results. A reusable definition must not acquire an instance runtime merely
because it stores a recipe.

Remember completed processing even when no expression survives. Empty or
unusable results must not trigger repeated parsing, repeated initial errors,
or rereading of normalized DOM text. Configuration contains surviving typed
values or absence, not cached error objects. Retain authored provenance for
[diagnostic reporting](../behavior/diagnostics.md#diagnostic-content).
The saved representation remains authoritative; inspector text is output.

## Initialization pipeline

The [observable phase order](../behavior/initialization.md#initialization-order)
constrains these planned passes:

1. Expand templates with declaration layers preserved; walk completed DOM
   ancestry to finalize outer scope IDs before descendant IDs.
2. Parse reusable declarations and bind targets across the completed document,
   including sources introduced by expansion. Defer all normalization writes.
3. Analyze bound copy references before recursive expansion, using the
   [contextual copy graph](validation.md#copy-graph). Expand surviving recipes,
   apply consumer substitutions and merge precedence, then validate effective
   contribution dependencies and save resolved configurations.
4. Serialize the saved forms into inspector attributes.
5. Apply the previously bound helper assignments.

A forward source need not finish consumer initialization before its reusable
declaration becomes available. Build copy graphs before expansion so analysis
never requires recursively expanding a cyclic definition. Keep selector
binding as a document-wide barrier, rather than normalizing one element while
another element's first target lookup is pending.

Runtime evaluation reads saved resolved configurations. Initialization and
listener setup do not wait for live propagation to converge; see
[scheduling](reactivity.md#propagation-and-reset). Initial reset-snapshot timing
remains an [open behavioral choice](../behavior/open-decisions.md#reset).
