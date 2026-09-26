# Agreed context for the planned WIC configuration redesign

This file records the behavior that survived the design discussion in task
`01a0a917-6fce-7033-ab37-ead6a3ba95a8`. It is an implementation handoff, not a statement that the behavior is
already implemented.

Later decisions in that discussion override earlier ones. In particular, the final design does not use JSON for
queries or contributions, does not have separate `wic-query` and `wic-selected` elements, and does not have a generic
query `copy` action.

## Public surface and removals

- Template IDs starting with `wic-` are reserved for WIC custom elements. Designer examples must use names such as
  `my-choice`, not `wic-choice`.
- `data-logic` and `data-common` disappear. Their useful keys become attributes directly on templates, instances, and
  reusable definitions.
- The query attributes are `lock`, `hide`, `selectable`, and `select`.
- Counter contributions are declared by `selected`.
- `inherit` is removed as though it had never existed: no query action, contribution directive, special type,
  diagnostic, example, or test should retain inheritance behavior. The word has no reserved WIC meaning afterward.
- Template-to-instance attribute defaults remain. They are separate from the removed inheritance feature.
- `copy` is reserved by the contribution language for its copy directive and must not also be treated as a counter
  label.

## Instances, attribute presence, and clicking

Every expanded WIC instance receives an internal instance marker. `wic-copy` is not an instance and receives no such
marker.

Click handling finds the closest expanded instance that has a `selected` attribute. It must skip ordinary elements
that happen to have a `selected` attribute, and it must never select `wic-copy`.

The presence of `selected`, rather than the existence of a surviving contribution, opts an instance into click
selection. Therefore all of these remain clickable and contribute nothing:

- a bare `selected` attribute;
- `selected=""`;
- a declaration from which every invalid entry was removed;
- a declaration whose copies supplied nothing;
- a declaration whose contributions were removed by cycle validation.

Malformed configuration still produces diagnostics, but it does not revoke click eligibility. This lets a designer
make a cost-free choice with an empty `selected` attribute.

The same presence-preservation rule applies to query attributes. If the designer or template supplied an attribute,
WIC keeps the attribute in the DOM even when no valid expression survives. No expression is not implicitly `true` or
`false`; it is simply absent from saved behavior.

## Saved configurations and DOM normalization

WIC keeps two forms of each parsed declaration:

1. A cleaned reusable recipe, after syntax recovery but before dynamic-scope substitution.
2. A consumer-specific resolved configuration, after copies, dynamic substitutions, merging, and applicable
   validation.

Copies always read the reusable recipe. Runtime behavior always reads the resolved configuration. A source recipe
containing `@gold` therefore rebinds `@gold` in each receiver instead of leaking the source instance's resolved counter
identity.

After saving configuration, WIC rewrites configuration attributes to an unambiguous normalized form:

- an expanded instance displays its resolved configuration;
- `wic-copy` displays its cleaned reusable recipe, with dynamic references still unresolved;
- an attribute stays present when its normalized configuration is empty.

The final syntax is plain text, so normalization emits canonical expression or contribution text, not JSON and not
`JSON.stringify()` output. The exact whitespace style may be chosen by the implementation, but it must be stable and
unambiguous.

Parsing and target binding happen once during initialization. Later changes to a source attribute, an ID, or DOM
placement do not mutate already saved copies or retarget actions. Automatic discovery of later DOM insertions remains
a separate feature.

## Template and instance merging

### Query attributes

When a template and its instance both supply the same query attribute, WIC combines their surviving expressions with
logical `&`:

```text
(instance expression) & (template expression)
```

If only one side supplies a valid expression, that expression survives alone. If neither side does, no expression is
saved, while supplied attribute presence is retained.

This conjunction applies uniformly. It intentionally makes `selectable` more restrictive, while `lock` and `hide`
activate only when both the instance and template expressions are true. An empty or malformed instance declaration
contributes no operand; it does not clear a valid template expression.

### Contributions

Template and instance `selected` declarations merge by counter label. Only valid entries participate in precedence.
From highest to lowest priority:

1. Direct entries on the instance.
2. Direct entries on the template.
3. Entries copied by the instance, with later copy sources winning over earlier sources.
4. Entries copied by the template, with later copy sources winning over earlier sources.

Local entries beat copied entries regardless of textual position. A malformed local entry is omitted and therefore
does not hide a valid lower-priority entry. A valid zero is a real local value and does win. Repeated valid direct
entries in one declaration use the last entry.

An empty or malformed instance declaration contributes no entries; it no longer clears valid template entries. The
merge is saved on the instance and never mutates the template or a reusable source.

## `wic-copy`

`wic-copy` replaces the discarded `wic-query` and `wic-selected` ideas. It may carry `selected` and any of the four
query attributes and serves as a reusable configuration source.

`wic-copy`:

- is hidden by WIC's default presentation;
- remains a definition even if designer CSS makes it visible;
- has no selection, locking, hiding, counter, or other instance state of its own;
- cannot be the target of state-reading actions such as `selected`, `locked`, or `hidden`;
- may copy other reusable declarations;
- may be targeted by contribution-copy and query-copy directives;
- is parsed after template expansion, so source order in the document does not restrict references.

An expanded instance may also be a copy source. Copying an instance reads its cleaned, effective reusable recipe, not
its current selected state and not its already scope-resolved runtime configuration.

## Target selectors and binding

Every target used by a state action, a query-copy action, a contribution copy, or `wic-dynamic-id` accepts a CSS
selector. Selection is document-wide and uses the first match in DOM order, like `querySelector()`.

If the first match has the wrong kind, the operation is invalid. WIC does not continue through later matches looking
for an eligible instance or source. Targets are resolved and saved during initialization; they do not retarget when
classes or state later change.

Dynamic ID targets use a deliberately restricted extension:

- An ordinary CSS selector passes through to the browser unchanged.
- A target consisting entirely of `#@name`, `#@@name`, and so on is dynamically resolved before browser lookup.
- Dynamic substitution inside a larger selector such as `.panel #@name` is unsupported.

When contribution-copy syntax contains several target selectors, WIC splits only the copy-source list's top-level
commas. Commas inside quotes, brackets, selector functions, or other CSS constructs do not split a source. The browser
still performs actual selector matching.

## Dynamic scopes, IDs, and counter names

`dynamic-scope` marks an expanded instance as a scope provider. A template may provide it as an ordinary default to
its instances.

All dynamic lookup follows one parent-only rule:

- Start at the consuming element's parent; never include the consuming element itself.
- `@` uses the closest ancestor expanded instance carrying `dynamic-scope`.
- `@@` uses the second such ancestor, and additional `@` characters continue outward.
- Ancestors without `dynamic-scope` do not count as levels.
- A requested level that does not exist contributes an empty scope ID; it does not fall back to another level.

A marked instance establishes a scope for descendants, not for its own ID or configuration. Copied recipes use the
receiver's ancestors. This one rule applies to dynamic IDs, dynamic counter references, and standalone dynamic target
selectors.

The separator used for generated joins is `__`.

Only authored IDs whose value begins with one or more `@` characters receive scope substitution. Ordinary authored
IDs are left unchanged, even when that creates duplicates after template expansion. The designer is responsible for
those duplicates and for collisions caused by authored names, cloned replacement content, or concatenation.

An expanded instance without an authored ID receives an automatic ID made from its tag name and a number. A scope
provider's automatic or authored final ID is what descendants use. Outer IDs must therefore be final before inner
dynamic IDs and configurations are resolved.

Example:

```html
<template id="my-task" selected="@slot += 1; @@slot += 1"></template>
<template id="my-day" dynamic-scope>
	<my-task id="@task1"></my-task>
</template>
<template id="my-week" dynamic-scope>
	<my-day id="@monday"></my-day>
</template>
<my-week></my-week>
```

If the outer instance receives `my-week1`, the dynamic IDs become:

```text
@monday -> monday__my-week1
@task1  -> task1__monday__my-week1
```

The task's counter references become:

```text
@slot  -> monday__my-week1__slot
@@slot -> my-week1__slot
```

With no matching scope, `@task` becomes `task__` and `@slot` becomes `__slot`. These deterministic but likely
undesired names remain the designer's mistake rather than silently binding to another scope.

Dynamic substitution changes parsed counter-reference or target nodes. It must never paste a resolved name back into
source text and reparse it, because a final ID may contain characters such as `-` that are operators in the language.

## Counter-name syntax

Unquoted counter names may be broader than JavaScript identifiers, but they must remain distinguishable from numbers,
whitespace, operators, delimiters, functions, and action syntax. Leading `@` characters are scope selectors and are
not part of the underlying counter name.

A counter name containing `-` or another expression-syntax character is written as a double-quoted counter name:

```text
"gold-total" >= 5
```

Normalization must quote a resolved counter name whenever printing it unquoted would change its parse. Repeated reads
of the same counter are valid, including on both sides of a comparison. Every occurrence uses the same evaluation
snapshot, including a prospective-selection snapshot.

## Query expression language

Each query attribute contains raw WIC expression text. JSON quoting is not part of the language.

Precedence, from highest to lowest, is:

1. Parenthesized expressions.
2. Unary `!`, unary `+`, and unary `-`.
3. `*` and `/`.
4. Binary `+` and `-`.
5. `<`, `<=`, `>`, and `>=`.
6. `==` and `!=`.
7. Logical `&`.
8. Logical `|`.

Multiplication, division, addition, and subtraction associate left to right. WIC's single-character `&` and `|` are
logical operators; there are no bitwise operators.

Numbers and Booleans remain distinct. Arithmetic consumes and produces numbers, comparisons produce Booleans, and
logical operators consume Booleans. Chained comparisons such as `1 < gold < 5` are invalid; write
`1 < gold & gold < 5`.

### Arithmetic functions and division

The expression language provides:

```text
ceil(value, places)
floor(value, places)
round(value, places)
```

`places` is a nonnegative integer and defaults to zero when omitted. `ceil` rounds toward positive infinity, `floor`
toward negative infinity, and `round` selects the nearest value with halfway ties away from zero:

```text
round(1.21, 1)  -> 1.2
round(1.25, 1)  -> 1.3
round(-1.21, 1) -> -1.2
round(-1.25, 1) -> -1.3
```

An evaluated zero divisor, including negative zero, is replaced with `1`. Thus `10 / 0` is `10` and `0 / 0` is `0`.
The substitution happens at evaluation time before an enclosing rounding function is applied.

### Query actions

Actions use `${action:selector}`. Braces avoid the routine conflict between action boundaries and selector functions
such as `:nth-child(...)`. The action scanner must still respect CSS quotes, escapes, comments, brackets, and nested
constructs when locating its closing brace.

State-reading actions remain:

```text
${selected:selector}
${locked:selector}
${hidden:selector}
```

They only target expanded instances. Unary `!` may negate an action result just as it may negate any other Boolean
operand. A missing, invalid, or wrong-kind target removes the action; negating a missing action does not manufacture a
Boolean value.

Query copying uses four explicit actions:

| Action | Attribute copied from the source |
| --- | --- |
| `${copylock:selector}` | `lock` |
| `${copyhide:selector}` | `hide` |
| `${copyselectable:selector}` | `selectable` |
| `${copyselect:selector}` | `select` |

There is no generic query `${copy:...}` action. The explicit name lets a contribution condition copy a particular
query attribute without confusing it with `selected`.

A copied expression occupies exactly the copy action's operand position and retains its parsed grouping. It evaluates
in the receiving instance's context. Copying an instance's `lock` expression is therefore not the same as reading that
source instance's locked state; `${locked:selector}` is the state-reading operation.

For example, if a source expression is `gold >= 5 | wood >= 3`, inserting it into
`${copyselectable:#rules} & stone >= 2` behaves as:

```text
(gold >= 5 | wood >= 3) & stone >= 2
```

### Query recovery

Diagnostics identify the element, attribute, source text, and recoverable expression location.

- Invalid arithmetic invalidates its containing comparison. WIC does not discard arbitrary arithmetic tokens and
  reinterpret the remainder as a different equation.
- When Boolean operand boundaries remain clear, an invalid operand is omitted and surviving operands are preserved.
- One surviving operand has its own value; applying `!` to that remaining group negates that value.
- No surviving operands means no expression, not a Boolean constant.
- Broken grouping or another syntax error that makes operand boundaries unreliable invalidates the whole query
  configuration while preserving attribute presence.
- Missing copies and invalid targets follow the same omission rules.

This recovery can make an `&` expression less restrictive after a broken operand is removed. That is intentional;
diagnostics let the designer find the mistake.

### Query-copy cycles

All structural copy cycles are rejected, including cycles hidden behind conditions that currently evaluate false.
There is no attempt to prove that a cyclic path is unreachable.

The graph node is an element plus an attribute. Copy actions may create cross-attribute paths such as:

```text
A.lock -> B.hide -> A.lock
```

Referencing another attribute on the same element is not by itself a cycle. WIC resolves dynamic targets for the
receiver, builds the graph before expanding copies, and rejects every copy reference participating in a cycle while
preserving unrelated operands. The result must not depend on declaration or parsing order.

## Contribution language

`selected` contains a semicolon-separated plain-text list. A local contribution uses `+=`; a copy uses `:`:

```html
selected="gold += 2; copy:{#base, #extra}; wood += bonus * 2 + extra"
```

Top-level semicolons separate entries. The parser must not split semicolons inside quoted text, action braces,
parentheses, selector syntax, or other nested constructs.

`label += expression` declares the instance's current contribution for that label. It is not an instruction to add a
second local entry every time it is encountered. Merge precedence chooses one effective expression per label.

Contribution copies accept one selector directly or several selectors inside braces:

```text
copy:#base
copy:{#base, #extra}
```

Each source contributes the effective reusable `selected` recipe from an expanded instance or `wic-copy`. Later
sources override earlier copied entries, and valid local entries retain the higher precedence described above. A
missing source or source without `selected` contributes nothing.

Structural `selected`-copy cycles are forbidden, including self-copy and longer chains through instances or
`wic-copy` definitions. WIC rejects every participating copy reference deterministically and preserves unrelated
local or copied entries. As with query copies, current selection state and unreachable conditional branches do not
make a structural cycle acceptable.

### Live contribution values

Contribution arithmetic is live. If an instance currently contributes `wood += bonus * 2` and `bonus` changes from
`3` to `4`, its wood contribution changes from `6` to `8`; the total changes only by the difference. Deselecting the
instance removes its latest evaluated amount.

Counter dependencies include every counter read by the arithmetic, conditions, and all possible value branches. WIC
computes acyclic dependencies in dependency order.

An unused `wic-copy` recipe does not participate in the live counter-dependency graph merely because it exists.
Counter dependencies from that recipe matter only after it is copied into an expanded instance. Rejection in one
consumer must not damage the reusable source or another consumer's resolved copy.

### First-match conditional values

Numeric contribution expressions may use a right-associative conditional chain:

```text
condition1 ? value1 : condition2 ? value2 : fallback
```

`?:` has lower precedence than `|`. Conditions must be Boolean, value branches must be numeric, and the final fallback
is mandatory. The first true condition supplies the amount; otherwise the fallback does. Only the selected value
branch is evaluated at runtime.

Recovery follows the chain structure:

- if a complete condition is removed, continue with its right-hand branch;
- if a condition's associated value is invalid, continue with its right-hand branch;
- if the final fallback is invalid, omit the entire contribution;
- an unclosed delimiter or missing `:` follows ordinary syntax-error recovery and cannot assume a branch boundary.

### Summing conditional values

`sumif(...)` uses the same condition/value/fallback shape but sums every matching case:

```text
wood += sumif(
	${selected:#choice1} ? bonus * 2 + extra :
	${selected:#choice2} & gold >= 5 ? bonus * 2 :
	1
)
```

All conditions read the same state and counter snapshot. Only values belonging to true conditions are evaluated, and
all such values are summed. The final fallback is used only when no condition matches; it is not added to matches and
is not used merely because the matching sum is zero.

An invalid condition or its associated value removes that case. An invalid final fallback invalidates the whole
contribution. Dependency and cycle analysis includes every condition, value, and fallback regardless of current state.

Outside `sumif`, a normal conditional chain continues to stop at its first true condition.

### Contribution cycles and previews

All contribution dependency cycles remain prohibited. WIC does not iterate a cyclic system to see whether it happens
to settle for current inputs. Validation examines the complete structural dependency graph after copy expansion,
template/instance precedence, and dynamic-scope resolution, including inactive conditional and `sumif` branches.
Unrelated acyclic contributions survive rejected cyclic entries.

For a prospective selection, WIC first calculates the candidate's hypothetical live contributions in dependency
order, then evaluates `selectable` against the resulting counter snapshot. This prevents a contribution condition from
being previewed with totals that would immediately change once the choice becomes selected.

## `wic-dynamic-id`

`wic-dynamic-id` connects final generated IDs to ordinary HTML attributes that WIC otherwise does not control:

```html
<wic-dynamic-id
	for="#@name-label"
	attribute="for"
	from="#@name-input"
></wic-dynamic-id>
```

Its operation is:

1. Resolve `for` and `from` with the common selector and dynamic-target rules.
2. Use the first match for each selector.
3. Read the source element's complete final `id`.
4. Assign that exact string as the named attribute on the ordinary destination element.

`from` does not supply a suffix and the helper does not edit marked fragments inside the destination's old value. It
copies the whole final ID verbatim. The helper therefore directly supports an attribute such as `for`; composing a
fragment value such as `#id` or a space-separated list of IDs is outside this agreed operation.

The destination is intended to be an ordinary, non-WIC-controlled element. `id` is forbidden as a destination
attribute, so helpers cannot invalidate the already-final ID graph. Helpers run after all instance IDs are final.

Helper targets are captured before configuration normalization can change selector-matching attribute text. Helpers
that write the same destination attribute run in document order, so the last write wins. Invalid selectors, missing
matches, or a source without an ID are logged and skipped.

## Initialization order

The agreed ordering constraints can be implemented as these phases:

1. Expand templates, apply ordinary attribute defaults, and mark every expanded instance.
2. Assign automatic IDs and resolve dynamic IDs from outer scopes inward until instance IDs are final.
3. Discover instances and `wic-copy` definitions in the completed DOM.
4. Parse declarations into cleaned reusable expression trees without resolving consumer-specific dynamic references.
5. Resolve and save all CSS-selector targets while attributes still contain their authored values.
6. Merge template and instance declarations, expand copies, reject structural copy cycles, and apply receiver-local
   dynamic substitutions.
7. Validate effective counter dependencies after every instance has a resolved configuration; reject all contribution
   cycles.
8. Save resolved configurations and rewrite configuration attributes to normalized plain text without removing
   supplied attributes.
9. Apply the previously bound `wic-dynamic-id` operations in document order.
10. Start click selection and planned reactive evaluation from the saved resolved configurations.

The exact internal data structures are not prescribed. Parsed trees are strongly preferred because they preserve
copy grouping, typed operands, and dynamic counter identity without reparsing generated names.

## Decisions deliberately left to a later discussion

Do not silently invent these while implementing an unrelated part:

- The exact lexical character set and escaping rules for quoted and unquoted counter names need a formal grammar.
- The allocation scope for automatic ID numbers (one global sequence or another deterministic sequence) was not
  finalized, although the visible shape `tag-name` plus a number was agreed.
- Arithmetic behavior for overflow and other non-finite results, apart from the settled zero-divisor rule, was not
  finalized.
- The exact enforcement and diagnostic policy for a designer template whose ID uses the reserved `wic-` prefix was
  not finalized beyond the fact that such template names are prohibited.
- Automatic discovery and initialization of instances inserted after startup remains a separate planned feature.
