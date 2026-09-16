# Logic parsing and inheritance

This file owns declaration syntax, validation, target lookup, explicit inheritance,
error recovery, and saved initial configuration. It defines how authored JSON
becomes the configuration used by runtime behavior.

See the [project overview](../design.md) for objectives and terminology.

**Dependencies:** [Template attribute inheritance](templates.md#template-attribute-inheritance)
supplies defaults before configuration is read.
[State and reactivity](reactivity.md) owns live evaluation; parsing an expression
does not mean its runtime behavior is implemented.

## Feature status

| Subfeature | Implementation status | Detailed definition |
| --- | --- | --- |
| Logic JSON validation and configuration caching | Implemented; syntax verified | [Definition](#logic-attributes-and-inheritance) |
| Logic attributes and supported fields | Implemented; syntax verified | [Definition](#logic-attributes) |
| Selected attribute, shared counter contributions, and merging | Implemented; syntax verified | [Definition](#counter-contributions) |
| Query expression shapes and parsing | Implemented; syntax verified | [Definition](#query-parsing) |
| Action syntax and state-target validation | Implemented; syntax verified | [Definition](#query-actions) |
| Explicit query and counter-contribution inheritance | Implemented; syntax verified | [Definition](#inheritance-targets) |
| Missing inheritance recovery | Implemented; syntax verified | [Definition](#missing-inheritance) |
| Logging and skipping invalid expressions and contributions | Implemented; syntax verified | [Definition](#error-recovery) |
| Initial configuration reuse | Implemented; syntax verified | [Definition](#initial-configuration-reuse) |
| Circular counter reference rejection | Implemented; syntax verified | [Definition](#counter-dependency-validation) |
| Counter self-comparison rejection | Implemented; syntax verified | [Definition](#counter-self-comparisons) |

## Implemented configuration

### Logic attributes and inheritance

**Implementation:** [src/logic.ts](../../src/logic.ts),
`initializeLogic()`, `validateCounterDependencies()`, `LogicDeclaration`, `CounterContributions`, and `InitialConfiguration`.

`src/logic.ts` parses declarations and saves the initial configuration.
`initializeLogic(instance, instances)` saves the validated `data-logic`,
`data-common`, and `selected` declarations and effective logic once per
instance. Later calls reuse the saved result without
rereading the attributes. After all instances are initialized, startup calls
`validateCounterDependencies(instances)` to remove circular references from the
saved declarations, following [Counter dependency validation](#counter-dependency-validation).
Surviving counter references and query expressions are preserved for planned
runtime evaluation.

Action syntax validation, explicit inheritance resolution, contribution
merging, state-target validation, and contribution validation are implemented.
Typechecking, the production build, and the native
[syntax test hierarchy](../testing.md#syntax-test-hierarchy) pass. Query
evaluation remains planned.

### Logic attributes

**Implementation:** [src/logic.ts](../../src/logic.ts),
`LogicDeclaration`, `readDataLogicAttribute()`, and `readDataCommonAttribute()`.
The runtime meanings of these keys belong to
[selection and state](reactivity.md#selection-and-state).

The format uses three attributes:

- `data-logic` holds the JSON queries belonging to one instance.
- `data-common` holds reusable declarations for descendant instances. Those
  declarations do not apply to the source instance itself.
- `selected` opts an element into [click selection](reactivity.md#click-selection)
  and holds an instance's own counter contributions, as defined under
  [Counter contributions](#counter-contributions).

All three attributes can be declared on a template as defaults, or directly on
an instance, following [template attribute inheritance](templates.md#template-attribute-inheritance).
Configuration is read from the expanded instance after those defaults are copied.

`data-logic` and `data-common` accept these query keys, with the following
planned runtime meanings:

- `selectable`: a query controlling whether user selection is accepted.
- `lock`: a query controlling the `locked` state.
- `hide`: a query controlling the `hidden` state.
- `select`: a query controlling forced selection.

Every supported `data-logic` value is a query. `data-common` additionally
accepts `selected`, an object supplying shared counter contributions. An instance can have
its own `selected` attribute and a different `data-common.selected` object.
The shared object neither opts its source into clicking nor supplies that
source's own counter contributions. Query keys do not opt an element into clicking.

Inheritance from another instance's `data-common` is requested explicitly
inside a declaration. Template attribute copying does not require these expressions:

- Queries use `"inherit:<target>"` at the desired expression position, as
  described under [Query actions](#query-actions).
- The `selected` attribute and `data-common.selected` use the reserved
  `"inherit": "<target>"` entry to request a contribution merge, as described under
  [Counter contributions](#counter-contributions).

Shared declarations are used only where requested. Query composition follows
the designer's expression structure, and counter contributions merge only when
their object contains an `inherit` entry.

### Counter contributions

**Implementation:** [src/logic.ts](../../src/logic.ts),
`readSelectedAttribute()` reads and caches own contributions;
`readDataLogicAttribute()` reads shared contributions; `parseSelected()` and
`resolveSelected()` validate and merge both formats.
[Counters and live references](reactivity.md#counters-and-live-references)
define the planned runtime use of the resulting values.

The `selected` attribute contains a JSON object of counter contributions and an
optional reserved `inherit` entry. A bare attribute, an empty string, and `{}`
all enable clicking without declaring any contributions. They can be supplied
by a template or an instance:

```html
<template id="wic-choice" selected>
	<p>Rope</p>
</template>

<wic-choice></wic-choice>
<wic-choice selected=""></wic-choice>
<wic-choice selected='{}'></wic-choice>
```

The first instance receives the template's bare `selected` attribute; the
others supply their own empty values. All three opt into clicking.

An attribute still missing after template expansion does not opt the element
into clicking or declare contributions.
A bare attribute and an empty attribute string are saved as `{}`, preserving
their distinction from an absent attribute. A nonempty attribute value must
decode to an object; whitespace alone or a JSON string, array, primitive, or
`null` is invalid. Attribute presence determines click eligibility even if
its contributions are invalid. Clicks toggle the `selected` class; an initial
`class="selected"` marks the initial state independently of these declarations.

An instance's own counter contributions appear in its resulting `selected`
attribute, whether copied from its template or authored on the instance.
Shared contributions remain in `data-common.selected`, which must
be an object and may be empty. Syntax checking and inheritance merging are
implemented; applying the resulting contributions to counters remains planned.

Each ordinary key is a counter label: the string name of the counter that
receives the contribution. Its value is one of:

- A finite number, added directly to the identified counter.
- Another counter label, making the contribution equal that counter's current value.

A string used as a contribution or comparison operand remains a counter label.
The action syntax described under [Query actions](#query-actions) applies to
string expressions in queries.

The `inherit` key is reserved for explicitly importing counter contributions from
an ancestor's `data-common.selected`. It cannot be used as a designer-defined
counter label or referenced as a counter. Its value is an inheritance target,
such as `"wic-day"` or `"#day1"`:

```html
<wic-day selected='{"wood":1}' data-common='{"selected":{"gold":5,"wood":3}}'>
	<wic-choice selected='{"gold":2,"inherit":"wic-day"}'></wic-choice>
</wic-day>
```

Here the day declares its own `wood` contribution separately from the
contributions offered to descendants. The choice inherits the shared
contributions. An ancestor's standalone `selected` attribute is never a
counter-contribution inheritance source.

When `inherit` is present, copy the source's `data-common.selected` declarations,
then overwrite matching counter-label keys with local contributions. Local
numbers and counter references both take precedence. For example, inherited
`{"gold":5,"wood":3}` and local `{"gold":2,"inherit":"wic-day"}` produce
the effective contributions `{"gold":2,"wood":3}`. The reserved entry is
consumed during resolution and contributes no value. Without `inherit`, the
object declares only its own contributions; no inherited contributions are merged into it.
If an explicit inheritance source is missing, the error is logged and the
local contributions are retained.

Counter references also undergo [dependency validation](#counter-dependency-validation).
It checks direct self-references during parsing and indirect cycles after all
instances' effective declarations are available.

### Query expressions

**Implementation:** [src/queries.ts](../../src/queries.ts),
`QueryExpression`, `ActionExpression`, `BooleanOperator`, `CounterComparison`,
`CounterInequality`, `CounterInequalityName`, and `parseQueryValue()`.

[Query parsing](#query-parsing) checks expression shapes and action syntax.
Runtime [evaluation](reactivity.md#query-expressions) remains planned.
A query expression may be:

- An action string in the form `"action:target"` or `"!action:target"`, whose
  Boolean result is described under [Query actions](reactivity.md#query-actions).
- An operation array whose first item is a Boolean operator and whose remaining
  items are nested expressions.
- A counter-comparison object whose keys are counter labels and whose values
  are counter comparisons, also called counter inequalities.

Accepted Boolean operator names are `and`, `or`, `not`, `!and`, `and!`, `!or`, and
`or!`. Accepted counter-inequality names are `lt`, `gt`, `lte`, `gte`, `eq`, and `neq`.
[Query parsing](#query-parsing) owns operand validation and recovery rules;
[query evaluation](reactivity.md#query-expressions) owns the operators' meanings.

### Query parsing

**Implementation:** [src/queries.ts](../../src/queries.ts), `parseQueryValue()`.

Query syntax checking is implemented in `src/queries.ts`.
`parseQueryValue(value, elementName, path, resolveAction?)` accepts a decoded
expression and returns the surviving typed `QueryExpression`, or `undefined`
when the expression is unusable. Errors are printed with `console.error`.
Logic attribute parsing uses it for query fields in `data-logic` and
`data-common`.

The parser checks the expression shapes and action syntax described in
[Query expressions](#query-expressions) and [Query actions](#query-actions):

- String expressions must contain a supported action and target, with an
  optional leading `!`. An optional action resolver handles target lookup and
  inheritance immediately after the action passes syntax validation. Without
  that resolver, the checked string is preserved.
- Boolean operation arrays are checked recursively. Every operator requires
  at least one surviving expression. `not` considers only its first operand
  and ignores later operands, including when its first operand is invalid.
- Each counter comparison contains exactly one supported counter-inequality name
  and one operand. The operand is a finite number or a counter label.
- Comparison objects preserve ordinary counter labels, including `__proto__`.
  The reserved name `inherit` cannot be a compared counter label or counter-reference
  operand. Invalid comparisons are skipped individually; the object requires
  at least one surviving comparison.
- Unsupported values log an error identifying the owning element and the
  failing expression path, then are omitted while surrounding parsing continues.

Parsing does not evaluate queries or resolve counters. Evaluation,
including the agreed OR semantics for multiple counter comparisons, remains
planned under [Query expressions](reactivity.md#query-expressions).

[Counter self-comparisons](#counter-self-comparisons) are rejected during this
parsing pass. [Counter dependency validation](#counter-dependency-validation)
separately checks references in counter contributions.

### Query actions

**Implementation:** [src/queries.ts](../../src/queries.ts),
`parseQueryValue()` validates action syntax.
[src/logic.ts](../../src/logic.ts), `resolveQueryAction()` checks state targets
and substitutes inherited expressions through `readInheritedValue()`.

Action syntax and targets are validated during initialization; Boolean
evaluation of instance states and counter comparisons remains planned.

An action string contains an action name, a colon, and a target. An optional
leading `!` negates the Boolean result of that action. For example,
`"!inherit:wic-day"` has the same Boolean meaning as
`["not","inherit:wic-day"]`. Negation is available for every query action.

A selection-state check is written explicitly as `"selected:#choice1"`.
A standalone instance ID is not a valid query expression. For state actions,
a missing target or a target that is not an expanded WIC instance logs an
error and omits only that action, including for negated state actions.

The parser checks the supported action name, the optional leading
`!`, and a nonempty target. State actions require a `#ID` with a nonempty ID.
Inheritance actions and the reserved `inherit` entry in contribution objects follow the
[inheritance target rules](#inheritance-targets). Unknown actions and invalid
target syntax log errors and omit that action. Missing inheritance sources are
logged and omitted as described under [Missing inheritance](#missing-inheritance).
The contribution-object `inherit` entry accepts a target string, not a numeric contribution
or a Boolean action.

Errors identify the element, the attribute and query key, and the expression
path with original array indices. For example, an invalid inheritance action
in the query below is at `data-logic.selectable[1][2]`.

An `inherit` action uses the key of the query containing it, even when nested
inside Boolean operations. In a `selectable` query, `"inherit:wic-day"`
imports `data-common.selectable` from the matching ancestor. In a `hide`
query, the same action imports `data-common.hide`. The same rule applies
to `lock` and `select`.

Initialization replaces each resolvable inheritance action with an independent
copy of the source's already resolved expression. A negated inheritance action
is stored as `["not", copiedExpression]`. State-action strings keep their
action and negation for later reactive evaluation.

For example:

```json
{
	"selectable": [
		"and",
		["or", {"gold": ["gt", 2]}, "inherit:wic-day"],
		{"wood": ["lt", 10]}
	]
}
```

The [runtime action definition](reactivity.md#query-actions) specifies Boolean
results, the consuming instance's evaluation context, and the meaning of this
example. State-action target lookup accepts any expanded WIC instance by ID,
not just ancestors.

### Inheritance targets

**Implementation:** [src/logic.ts](../../src/logic.ts),
`findInheritanceSource()` finds the source; `readInheritedValue()` copies its
resolved query and `resolveSelected()` copies and merges its shared contributions;
`readDataCommonAttribute()` resolves and caches declarations in the source context.

Query inheritance actions and contribution-object `inherit` entries use the same source rules:

- A target beginning with `#` matches an ancestor WIC instance's exact ID, for
  example `"inherit:#day1"` or `"inherit": "#day1"`.
- A target without `#` names a WIC tag and selects the nearest matching
  ancestor, for example `"inherit:wic-day"` or `"inherit": "wic-day"`.
  Tag names are case-insensitive; IDs are case-sensitive. These targets are
  not general CSS selectors.
- The source may be a parent at any ancestor depth, but must be an expanded
  WIC instance. Self, siblings, descendants, unrelated elements, and ordinary
  ancestor elements cannot supply inherited logic.
- Each inherited value comes from the same-named key in the matched
  ancestor's `data-common`: the containing query key for a query action, or
  `selected` for a counter-contribution merge.
- A missing ancestor or missing resolved key in the matched source logs an
  error and omits that inheritance, as described under
  [Missing inheritance](#missing-inheritance). Resolution does not fall back
  to the source's own `selected` attribute, its `data-logic`, or a more distant
  ancestor after finding a match.
- Invalid entries in `data-common` are logged and skipped, leaving its valid
  declarations available for inheritance. If the requested key has no
  surviving value, that inheritance is logged and omitted too.
- Before a child copies a source's key, resolve the source's own declaration.
  Any inheritance within that declaration starts from the source's parent.
  Each step therefore advances to a strict ancestor in the DOM.

For nested `wic-day` instances, an inner day's `"inherit:wic-day"` first
resolves from the closest outer day. A `wic-choice` inside the inner day then
copies that inner day's completed expression, with its inheritance already
resolved.

Every instance's `data-common` is syntax-checked and resolved during its
initialization, or earlier if a descendant needs it. State targets in shared
declarations are checked as part of that source's resolution. Source errors
are logged with the source element and original declaration path. A requested
key that does not survive also logs an error at the requesting inheritance
expression's own element and path.

### Missing inheritance

**Implementation:** [src/logic.ts](../../src/logic.ts),
`readInheritedValue()`, `resolveQueryAction()`, and `readDataLogicAttribute()`
handle query inheritance; `resolveSelected()` handles counter-contribution inheritance.
They omit unavailable inherited values. [src/queries.ts](../../src/queries.ts),
`parseQueryValue()` retains surviving operands and rejects empty groups.

When no source can supply the requested key, log an error identifying the
element, attribute, and expression path, then treat the inheritance reference
as absent. The reference is omitted rather than replaced with a Boolean
value. This also applies to a negated inheritance action.

- In a Boolean array, remove the missing inherited operand and preserve the
  remaining operands in order. If no operands remain, log the group's own
  error and omit it, following [Error recovery](#error-recovery).
- If the entire query was the missing expression, omit that query key from
  the resolved declaration. Other queries and counter contributions still apply.
- If an `inherit` entry in the `selected` attribute or `data-common.selected`
  has no source, consume the reserved entry and keep the local counter contributions.

For example, `["or",{"gold":["gt",2]},"inherit:#missing"]` resolves to
`["or",{"gold":["gt",2]}]` when the referenced source is absent. A standalone
`"!inherit:#missing"` leaves its query key absent.

### Error recovery

**Implementation:** [src/queries.ts](../../src/queries.ts),
`parseQueryValue()`; [src/logic.ts](../../src/logic.ts),
`readJsonAttribute()`, `readSelectedAttribute()`, `parseSelected()`, `resolveSelected()`, `readDataLogicAttribute()`,
`resolveQueryAction()`, `readInheritedValue()`, and `validateCounterDependencies()`.

Parsing and reference resolution log errors immediately through `console.error`.
They return only surviving declarations or `undefined`; error objects are
neither returned nor saved in the initial configuration cache.

- Inspect each used query operand in order. Log and omit an invalid operand,
  then continue with its siblings.
- After processing a Boolean group's operands, log a separate error if none
  remain and omit the group. Its enclosing group then continues in the same
  way. This includes groups that were authored with no operands.
- Skip invalid counter comparisons individually. An empty counter-comparison object,
  including one emptied by skipped comparisons, logs its own error and is
  omitted from its enclosing query.
- In the `selected` attribute or `data-common.selected`, skip only an invalid
  counter contribution or inheritance entry and retain the other declarations.
  An empty contribution object is valid. If the contribution declaration is not an object, omit it
  and continue with the other declarations. [Dependency validation](#counter-dependency-validation)
  applies the same recovery to every reference participating in a cycle.
- Unknown top-level logic fields are logged and ignored. Unparseable JSON or
  a non-object attribute value causes that attribute to be skipped; the other
  attributes are still processed. JSON errors identify the element and attribute
  and include the original `JSON.parse()` message.

For example:

- `["and",null,{"gold":["gt",2]}]` logs the invalid `null` and retains
  `["and",{"gold":["gt",2]}]`.
- `["and",null]` logs the invalid `null`, then logs that `and` has no valid
  expressions, and is omitted entirely.
- `["or",["and",null,42],{"wood":["lt",10]}]` logs both invalid operands,
  then the empty `and`, and retains `["or",{"wood":["lt",10]}]`.

Diagnostics always use the original input paths and array indices. Action
target lookup runs within the same recursive parsing pass, so skipping an
earlier operand does not renumber the location reported for a later failure.

### Initial configuration reuse

**Implementation:** [src/logic.ts](../../src/logic.ts),
`initialConfigurations`, `initializeLogic()`, `readDataCommonAttribute()`, `readSelectedAttribute()`, and
`validateCounterDependencies()`.
These save independent resolved values; live state evaluation remains
[planned](reactivity.md#planned-declarative-reactivity).

The surviving configuration is saved once per instance. Absent or unusable
attributes are recorded as `undefined`, so later calls to `initializeLogic()`
do not reread or report them again. Empty `selected` attributes are saved as
empty contribution objects. Errors themselves are not cached. An ancestor's
shared declarations can be read and cached before that ancestor's own
initialization, so processing order does not matter. Shared declarations are
parsed and fully resolved in their source's own ancestor context before being
cached. Children copy those completed values without repeating source
resolution or copying unresolved inheritance references.

Resolve and copy inherited declarations before saving the effective
configuration. Preserve each inheritance action's position and negation in
the query structure, and perform a contribution merge only where the declaration's
`inherit` entry requests it. Copies must not modify the source's declarations. After every
instance has been initialized, [dependency validation](#counter-dependency-validation)
removes cyclic references from both its saved local and effective declarations.
That pass uses the cache without scanning the DOM or decoding attributes again.
The planned [instance state reset](reactivity.md#instance-state-reset) reuses this configuration
without rereading attributes or resolving inheritance again, even if someone
edits the HTML manually. The configuration cache is separate from the planned
snapshot of mutable instance state. Counters and instance states remain
live inputs to evaluation.

## Counter validation

These rules are implemented and covered by the
[native syntax suite](../testing.md#syntax-test-hierarchy).

### Counter dependency validation

**Implementation:** [src/logic.ts](../../src/logic.ts), `parseSelected()`,
`validateCounterDependencies()`, `findCounterComponents()`, and `counterContributionOrigins`;
[src/index.ts](../../src/index.ts), `start()` calls dependency validation after
initializing all instances. The runtime contract for references is in
[counters and live references](reactivity.md#counters-and-live-references).

Circular counter references are forbidden, both directly and through other
counters, including when the contributions belong to different instances. For
example, `selected='{"gold":"gold"}'` is invalid. A chain where `gold`
depends on `bonus` and `bonus` depends on `gold` is also invalid.

Validation happens at two points:

- `parseSelected()` logs and skips a direct self-reference in the `selected`
  attribute or `data-common.selected`, including shared declarations that are unused.
- After every `initializeLogic(instance, instances)` call has completed,
  `validateCounterDependencies(instances)` checks the saved, merged
  `selected` attribute declarations together. Every expanded instance is
  included, regardless of its current selection state. Numeric contributions
  create no dependency; each string contribution makes its counter label
  depend on the referenced counter label. Query comparisons do not create
  counter dependencies.

The combined check uses the values remaining after inheritance and local
overrides. Unused `data-common` references and inherited references replaced
locally are excluded. For example, a source declaring
`{"gold":"bonus","bonus":"gold"}` can be inherited by a child that overrides
`gold` with `2`: that child's effective contributions are
`{"gold":2,"bonus":"gold"}`, which do not form a cycle by themselves.

Determine all cycles before removing any entries. Log and skip **every
reference participating in a cycle**, independently of instance or contribution
processing order. Keep numeric contributions, references outside cycles, and
other logic fields. A reference merely leading into or out of a cycle is
retained. Missing referenced counters remain valid and have the planned zero
value described in [counters](reactivity.md#counters-and-live-references).

For example, one instance declaring `{"gold":"bonus","wood":2}` and another
declaring `{"bonus":"gold","iron":"gold"}` produce two dependency errors.
Their surviving counter contributions are `{"wood":2}` and `{"iron":"gold"}`.
An empty surviving `selected` object remains valid.

Errors identify the original element, attribute, and quoted contribution path,
such as `selected["gold"]`. Inherited contributions retain their original
`data-common.selected` source and path through nested inheritance; a cycle error also
identifies the consuming instance. Rejection removes the contribution from that
consumer's saved local and effective declarations without modifying the
shared source. Error objects are never cached, and later configuration reuse
does not reread attributes or repeat these errors.

Individual attribute reads and `initializeLogic()` calls do not have the
complete set of contributions on their own. Code initializing
instances directly must finish with `validateCounterDependencies(instances)`;
browser startup performs this step automatically. The function returns
nothing and updates only the cached declarations.

### Counter self-comparisons

**Implementation:** [src/queries.ts](../../src/queries.ts), `parseQueryValue()`.
Evaluation is specified under [query expressions](reactivity.md#query-expressions).

A counter comparison must not use the compared counter's own counter label as its string operand.
For example, `{"gold":["lte","gold"]}` is invalid. This restriction applies
to every counter inequality (`lt`, `gt`, `lte`, `gte`, `eq`, and `neq`),
including comparisons nested in Boolean expressions and declarations in
either `data-logic` or `data-common`.

The parser logs an error at the comparison operand's original index `[1]`,
such as `data-logic.selectable[2]["gold"][1]`, and skips only that comparison.
Other comparisons and enclosing Boolean operands continue through
[error recovery](#error-recovery). If the counter-comparison object becomes empty,
it logs its own error and is omitted; an enclosing group that consequently
becomes empty does the same.
