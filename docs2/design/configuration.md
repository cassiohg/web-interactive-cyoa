# Configuration attributes and merging

This page owns element roles, attribute presence, and template/instance
precedence. Read [initialization](initialization.md) for saved forms and timing;
[expressions](expressions.md), [contributions](contributions.md), and
[copying](copying.md) own the contents of declarations.

## Feature status

| Subfeature | Status |
| --- | --- |
| Individual query attributes and contribution text | Planned |
| `wic-copy` and reserved designer-template prefix | Planned |
| Presence independent of valid content | `selected` click opt-in implemented; `selectable` presence and parsing planned |
| Template/instance configuration merges | Planned; ordinary template defaults implemented |

Implementation points are [src/logic.ts](../../src/logic.ts),
`initializeLogic()`, `resolveSelected()`, and `resolveQueryAction()`, and
[src/templates.ts](../../src/templates.ts), `applyTemplateAttributes()`.
They do not implement the specified configuration format or merge behavior.

## Element roles

Only expanded instances have runtime selection, freezing, hiding, and counter
contributions. Their five Boolean states are `selected`, `selectable`,
`select`, `freeze`, and `hide`. Templates supply declarations that become
effective on their instances. Every expanded instance receives a WIC-owned DOM
marker; its exact spelling is an implementation detail. [Click selection](state.md#click-selection)
uses that marker without requiring another instance-tree representation.

The `wic-` prefix is reserved for WIC custom-element names. Designer template
IDs define instance tags and must not start with this prefix. Use names such
as `my-choice`, `my-day`, and `my-week`. This restriction does not prohibit
arbitrary element IDs beginning with `wic-`.

`wic-copy` supplies reusable `selected`, `selectable`, `select`, `freeze`, and
`hide` declarations, including declarations that themselves use copies:

```html
<wic-copy id="shared-rules"
	selected="gold += 2; wood += bonus * 2"
	selectable="gold >= 5"
></wic-copy>
```

It is hidden by default; designers can override its presentation with CSS.
Showing it does not grant instance behavior. It has none of the five reactive
states, contributes nothing by itself, and cannot be a state-action target.
Its queries are recipes, not expressions to execute for the definition.
Unused definitions add no effective instance counter
dependencies. An ID is convenient for targeting, but CSS selectors also work.

## Attributes and presence

| Attribute | Declaration on an instance |
| --- | --- |
| `selected` | Counter contributions; presence also opts into click selection |
| `selectable` | Query constraining selection; presence also opts into click selection |
| `select` | Query forcing selection while true |
| `freeze` | Query controlling the `freeze` state |
| `hide` | Query controlling the `hide` state |
| `dynamic-scope` | Establishes a dynamic-name scope for descendants |

Query attributes contain plain expression text. `selected` contains plain
contribution declarations. Authored and normalized DOM forms use these same
languages without JSON encoding. `dynamic-scope` is a presence marker, not a
query; it follows [scope rules](scopes.md#scope-lookup).

Presence and saved content are separate facts:

- Preserve each query or `selected` attribute supplied by an instance or its
  template, even when empty, invalid, or emptied by recovery or cycle rejection.
- On a marked expanded instance, presence of either `selected` or `selectable`
  opts into clicking, subject to [state constraints](state.md#state-constraints).
  This includes template-supplied, bare, empty, invalid, and recovered-empty
  attributes. Invalid entries, unavailable copies, or rejected dependencies do not remove
  this opt-in. When no other declaration supplies contributions, the instance
  is cost-free, subject to its selection constraints.
- A valid zero contribution is allowed and has no counter effect.
- Empty query content supplies no expression, neither `true` nor `false`.
- `select`, `freeze`, and `hide` alone do not enable clicking. With neither
  `selected` nor `selectable` present, the instance has no click opt-in even
  when its query states would allow a click. The defaults used when no
  effective merged query survives are defined in
  [state constraints](state.md#state-constraints).

An empty string is sufficient when normalizing an attribute with no surviving
content. See [inspector output](initialization.md#inspector-output).

## Template and instance merging

Merge on the expanded instance without modifying the template or another
instance's recipe. Preserve the two authored declaration layers until their
rules have been applied. Empty, absent, or wholly invalid content supplies no
entries/expressions; invalid content still produces diagnostics. An empty
instance attribute does not clear valid template configuration.

These merge rules apply to `selected`, `selectable`, `select`, `freeze`, and
`hide`. `dynamic-scope` follows ordinary presence/default propagation, not
query or contribution merging. Other attributes also follow
[ordinary template defaults](templates.md#ordinary-attributes).

### Contributions

Choose one effective expression per counter label, in this priority order:

1. Valid direct instance contributions.
2. Valid direct template contributions.
3. Instance-declared copies, later sources overriding earlier sources.
4. Template-declared copies, later sources overriding earlier sources.

Both copy layers participate. An instance copy does not erase template copies.
Direct entries beat copied entries regardless of textual position. Invalid
direct entries do not suppress valid lower-priority entries; valid zero does.
`+=` does not implicitly accumulate duplicate declarations.

For example, template `gold += 2` beats an instance copy supplying `gold += 9`.
An instance's direct `gold += 4` beats both. A malformed instance entry does
not override the valid template value; direct `gold += 0` does.

Copying an instance uses its merged reusable recipe. On the receiver, the
whole supplied recipe belongs to a copy layer: the source's direct entries do
not become direct entries on the receiver. Establish copying, scope binding,
and precedence before [effective dependency validation](cycles.md#contribution-dependencies).
Consumer rejection must not damage reusable source declarations.

Repeated direct entries, repeated copy directives, and names collapsing to
one dynamic label are [unspecified](open-decisions.md#duplicate-declarations).

### Queries

For each of `selectable`, `select`, `freeze`, and `hide`, combine surviving
instance and template expressions with AND, preserving internal grouping:

```text
(instanceQuery) & (templateQuery)
```

With one surviving expression, use it; with none, save no expression. Preserve
attribute presence if either side supplied it. A template `freeze=A` and
instance `freeze=B` therefore freeze only when both hold. `hide` uses the same AND
rule. [Explicit query copies](copying.md#query-copies) are inserted at their
authored positions; they do not themselves request this template merge.
