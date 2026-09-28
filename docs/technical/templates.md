# Template expansion design

This page owns expansion data structures, the internal call contract, and the
recursive algorithm. [Template behavior](../behavior/templates.md) owns the
resulting HTML and declaration semantics.

## Feature status

| Subfeature | Status |
| --- | --- |
| Declaration-order-independent discovery | Implemented |
| Ordinary template attribute defaults | Implemented |
| Placeholders, replacement precedence, and fan-out | Implemented |
| Nested expansion and replacement forwarding | Implemented |
| Reserved `wic-` template-name restriction | Planned |
| Instance marker | Planned |

Configuration-layer merging and final IDs are tracked by
[configuration](initialization.md#configuration-status) and
[scope status](initialization.md#scope-status).

## Expansion contract and data

**Source:** [src/templates.ts](../../src/templates.ts), `expandTemplates()`,
`expandInstance()`, `applyTemplateAttributes()`, and `readReplacements()`.

`expandTemplates(root: ParentNode): Set<HTMLElement>` discovers declarations
below `root` and returns completed instances in insertion order, nested
instances before containing instances. Startup supplies the document root.

`TemplateRegistry` maps normalized template names to `HTMLTemplateElement`s.
Collect every `template[id]` before beginning expansion, normalize each ID to
the browser-normalized tag name, then scan matching tags under the same root.
`ReplacementContent` maps a name to its chosen source element.

The module's `expandedInstances` `WeakSet` prevents duplicate processing when
recursive expansion and the registry scan encounter the same element. An
ancestry set of active template names guards recursive template composition;
this guard is separate from configuration [cycle validation](validation.md).

## Expansion algorithm

For each candidate, `expandInstance()`:

1. Returns if the element is already in `expandedInstances`.
2. Looks up its template by normalized tag name; returns if no template exists.
3. Marks the element before checking the branch's circular-template guard.
4. Calls `applyTemplateAttributes()` for [ordinary defaults](../behavior/templates.md#ordinary-attributes).
5. Calls `readReplacements()` while original children are still available.
6. Clones inert template content into a detached fragment and resolves the
   scope's placeholders using the [replacement contract](../behavior/templates.md#placeholders-and-replacements).
7. Recursively expands nested candidates using a separate ancestry set for
   each branch, after [forwarding](../behavior/templates.md#nested-expansion-and-forwarding).
8. Commits the completed fragment with `replaceChildren()` and records the instance.

The planned configuration integration must preserve authored declaration
layers at step 4; ordinary whole-attribute defaults cannot implement the
[configuration merge contract](../behavior/configuration.md#template-and-instance-merging).
Final-ID assignment belongs to the later
[initialization pipeline](initialization.md#initialization-pipeline), once
clone ancestry has become final DOM ancestry.

## Instance marker

Mark every expanded instance with a WIC-owned DOM marker. Its spelling is an
implementation detail. The marker is sufficient for
[click eligibility traversal](../behavior/state.md#click-selection); a second
instance-tree representation is not required.
