# WIC implementation context: agreed feature behavior

This handoff consolidates the surviving product decisions from the
[Features task](codex://threads/01a0a917-6fce-7033-ab37-ead6a3ba95a8), through the accepted `sumif(...)` proposal.
Its source is the conversation itself, not the documentation produced by that task. Examples below use the final syntax.

These are requirements for the forthcoming implementation, not a claim that the features already exist in the code.
The discussion began with query parsing and click selection implemented, and live query evaluation and counters planned.
Check implementation status separately before deciding which work remains.

## Reading map

- [Public configuration and element roles](#public-configuration-and-element-roles)
- [Saved configuration and initialization](#saved-configuration-and-initialization)
- [Dynamic scopes, IDs, and counter names](#dynamic-scopes-ids-and-counter-names)
- [Target selection](#target-selection)
- [Query expressions](#query-expressions)
- [Query copying](#query-copying)
- [Contributions and conditional amounts](#contributions-and-conditional-amounts)
- [Template and copy merging](#template-and-copy-merging)
- [Cycle rejection](#cycle-rejection)
- [Native attribute assignment with wic-dynamic-id](#native-attribute-assignment-with-wic-dynamic-id)
- [Error recovery and diagnostics](#error-recovery-and-diagnostics)
- [Remaining specification boundaries](#remaining-specification-boundaries)

## Public configuration and element roles

WIC enhances designer-authored HTML and expanded template instances. Runtime selection, locking, hiding, and counter
contributions belong to instances. Templates supply declarations that become effective configuration on their instances.

Configuration uses individual attributes:

| Attribute | Declaration |
| --- | --- |
| `selected` | The instance's counter contributions; presence also opts an instance into click selection |
| `selectable` | Query governing whether the instance can be selected |
| `select` | Selection query |
| `lock` | Lock query |
| `hide` | Hide query |
| `dynamic-scope` | Marks an instance as a scope for descendants' dynamic names |

Query attributes contain plain expression text. `selected` contains plain contribution declarations. Neither format
requires JSON encoding. The normalized DOM representation must use these final formats as well.

Remove `data-logic` and `data-common` as configuration mechanisms. Remove the `inherit` feature as though it had never
been introduced, including its syntax, special handling, reservation, documentation, examples, and dedicated tests.
Template-to-instance configuration remains and follows the merge rules below. `inherit` becomes an ordinary available
counter label.

The `wic-` prefix is reserved for WIC custom-element names. Designer template IDs, which define instance tag names, must
not start with it. Designer-owned examples should use names such as `my-choice`, `my-day`, and `my-week`. This reservation
concerns template names; it is not a blanket prohibition on arbitrary element IDs.

### Reusable definitions: wic-copy

`wic-copy` is a reusable configuration source. It accepts `selected` and all four query attributes, and can itself use
copying in those declarations. An ID is a convenient way to target it; the final targeting contract also allows CSS
selectors.

```html
<wic-copy
	id="shared-rules"
	selected="gold += 2; wood += bonus * 2"
	selectable="gold >= 5"
></wic-copy>
```

It is hidden by default. A designer can override that presentation with CSS, but showing it does not give it instance
behavior. It does not become selected, locked, or hidden as reactive instance state, contribute to counter totals on its
own, or qualify as the target of an instance-state action. Its query attributes are recipes, not queries to execute for
the definition element itself.

Only copies consumed by real instances participate in those instances' runtime behavior. An unused definition must not
introduce counter dependencies into the page's effective instance configuration.

### Click eligibility and attribute presence

Every expanded instance receives a WIC-owned instance marker. A click finds the closest marked instance with a present
`selected` attribute. An ordinary element with `selected` is not an instance, and `wic-copy` is not an eligible instance.
The lookup can continue through such elements to an eligible ancestor instance. A DOM marker is sufficient; this feature
does not require a second instance-tree representation.

Attribute presence and saved configuration are separate:

- A query or `selected` attribute supplied by the instance or its template remains present after parsing and recovery.
- Bare and empty `selected` opt into clicking without requiring a counter contribution.
- Invalid `selected`, a missing copy, or rejection of every contribution still leaves the attribute present. If nothing
  else supplies contributions, the result is a cost-free selectable instance, subject to its other selection rules.
- A valid zero contribution is allowed and has no counter effect.
- Empty query content supplies no query. It is not an implicit Boolean `false` or `true`.

The exact empty serialization is not important; an empty string is sufficient. Do not remove an attribute merely because
its effective saved content is empty.

## Saved configuration and initialization

### Two saved forms

Preserve both of these forms for a configured element:

1. **Reusable configuration:** parsed and cleaned declarations before consumer-dependent substitutions. Retain dynamic
   references and the information needed to resolve copies for another consumer. For an instance, this includes its
   effective template/instance merge.
2. **Resolved configuration:** the effective configuration after copies, dynamic substitutions, and validation for the
   receiving instance. This supplies runtime behavior.

Copies always read the saved reusable form. They do not parse the source's current DOM attribute or borrow the source's
resolved configuration. This applies equally when copying from `wic-copy` and when copying from another instance.

For example, a source may visibly display a contribution to `"monday__my-week1__gold"`, while its saved recipe still
contains `@gold`. A receiving instance in Tuesday's scope binds that recipe to Tuesday's counter.

Syntactic errors can be removed when saving the reusable form. Missing dynamic targets and dependency errors may only be
known in a consumer's context. Remove those from that consumer's resolved form without destroying the reusable recipe
or another consumer's independent configuration.

Remember that an element has been processed even if no expression survives. An empty result must not cause later copies
to reread its normalized DOM or repeat initial parsing indefinitely.

### Lifetime and inspector output

Configuration is saved during initialization. Later source-attribute edits do not update existing copies, and moving an
instance or editing an ID does not implicitly rebind its saved scopes and targets. Automatic discovery of later insertions
is a separate feature. Live values and instance states can change while the saved expressions and target bindings remain
the same.

After saving, rewrite configuration attributes so the inspector shows what WIC retained:

- Instances display their resolved configuration.
- `wic-copy` displays its cleaned reusable configuration, retaining substitutions that depend on a future consumer.
- Serialize valid expression/contribution text with enough parentheses and quoted counter names to preserve meaning.
- Preserve attribute presence when there is nothing to serialize.

The saved representation, not this display text, is authoritative for runtime evaluation and subsequent copying.

### Initialization ordering

The agreed observable ordering is:

1. Complete template expansion and application of template declarations. Establish the final nested DOM and finalize IDs
   from outer scopes inward.
2. Parse reusable configurations and resolve selector targets while configuration attributes still have their
   pre-normalization values. Discover sources throughout the completed DOM, including definitions introduced by expansion.
3. Complete copy processing, dynamic substitutions, merges, and contextual validation; save resolved configurations.
4. Rewrite query and contribution attributes from their saved forms.
5. Apply the previously resolved `wic-dynamic-id` assignments.

Reference sources may occur before or after their consumers in the HTML. Do not make valid forward references depend on
element parsing order. Only elements that survive template expansion can be discovered.

All target lookups observe the same initialization phase: after final IDs exist, before configuration normalization and
helper writes alter attributes that CSS selectors may inspect. Do not interleave one element's normalization with another
element's initial target lookup.

Copy-cycle detection must inspect the resolved reference graph before recursively expanding its copies; see
[cycle rejection](#cycle-rejection). The ordering above describes observable stages, not a requirement to expand cyclic
definitions first.

## Dynamic scopes, IDs, and counter names

### Scope lookup

`dynamic-scope` can be authored on a template and passed to its instances, or authored directly on an instance. Only
instances bearing that attribute establish scope levels.

For both an element's own dynamic ID and its configuration, start at its **parent**, excluding the element itself:

- `@` chooses the closest ancestor instance bearing `dynamic-scope`.
- `@@` chooses the second such ancestor.
- Additional leading `@` characters continue outward one marked instance per character.
- Unmarked instances and ordinary ancestors do not count as scope levels.
- Use the selected scope owner's complete final ID, whether authored or automatically assigned.

A marked instance establishes a scope for descendants; its own configuration uses enclosing scopes. Copied declarations
use the receiving instance's ancestors, not the source element's ancestors.

### Naming transformations

Use `__` for both generated joins:

| Dynamic declaration | Result |
| --- | --- |
| Counter `@label` | `<scope-final-id>__<label>` |
| Element `id="@name"` | `<name>__<scope-final-id>` |
| Entire target `#@name` | The element with ID `<name>__<scope-final-id>` |

The same transformations apply to `@@` and deeper scope references after selecting the requested level. Counter names
put the scope first; element IDs put the authored name first.

Only authored IDs beginning with `@` are scope-substituted. Other authored IDs remain unchanged, including IDs in repeated
template content. An instance without an ID receives an automatic ID consisting of its instance tag name followed by an
incrementing number, such as `my-week1`. An instance that already has an ID does not receive a second automatic identity.

Use the completed containing DOM to determine ancestry, including for content placed through replacements. Resolve an
ancestor's final ID before a descendant needs that ID as its scope. Merely cloning or forwarding an element through a
template is not itself a reason to append a suffix to an unmarked ID.

Dynamic counter references apply wherever counter labels occur: contribution destinations, numeric reference values,
arithmetic expressions, and query comparisons. Plain, unprefixed labels refer to global counters.

### Missing scopes and collisions

If the requested depth does not exist, use an empty scope ID. Do not fall back to another available level and do not omit
the reference solely because the scope is missing. Keep the separator:

```text
@slot       -> __slot
id="@task1" -> task1__
#@task1     -> the ID task1__
```

Duplicate authored IDs, collisions between automatic and authored IDs, cloned replacement IDs, concatenation collisions,
and collisions between generated and global counter names remain the designer's responsibility. The transformations must
be deterministic and documented; this feature does not promise collision repair or automatic uniqueness checking.

### Nested example

```html
<template id="my-task"
	selected="@slot += 1; @@slot += 1"
	selectable="@slot <= 1 & @@slot <= 2"
>
	<h3><place-holder name="task-name"></place-holder></h3>
</template>

<template id="my-day" dynamic-scope>
	<my-task id="@task1" selected="hours += 5">
		<replace-with name="task-name">study</replace-with>
	</my-task>
	<my-task id="@task2" selected="hours += 1">
		<replace-with name="task-name">workout</replace-with>
	</my-task>
</template>

<template id="my-week" dynamic-scope>
	<my-day id="@monday"></my-day>
	<my-day id="@tuesday"></my-day>
	<my-day id="@wednesday"></my-day>
</template>

<my-week></my-week>
<my-week></my-week>
```

For an automatically named week `my-week1`, Monday is `monday__my-week1`, and its first task is
`task1__monday__my-week1`. That task's contributions resolve to:

```text
"monday__my-week1__slot" += 1;
"my-week1__slot" += 1;
hours += 5
```

Daily slot counters differ between days. Weekly slot counters are shared across days in the same week, and differ between
weeks. `hours` is global. The template contributions survive the instance's additional `hours` declaration.

On a task, `@` uses the day and `@@` the week. On the day itself, `@` uses the week. On a top-level week, no enclosing scope
exists. From a task in Monday, `#@task1` finds the first task's ID; `#@@monday` uses the week to reconstruct Monday's ID.

## Target selection

All action targets, contribution-copy sources, and `wic-dynamic-id` selectors follow one targeting contract:

- Search the document, using ordinary browser CSS selector matching.
- Use the first matching element in DOM order.
- Validate that first match against the operation's target requirements. If unsuitable, reject that use; do not search
  later matches for an eligible element.
- Resolve and save the target during initialization. Later class/state/attribute changes do not retarget the action.
- A state action continues reading the changing state of the originally bound instance.

Ordinary CSS selectors pass through unchanged, including classes, attribute selectors, and selector functions. Positional
CSS selectors work according to CSS's structural rules; this does not introduce a general index into an arbitrary result
list.

Dynamic ID substitution is supported only when a reference such as `#@rule` or `#@@rule` occupies the **entire target**.
Substitution inside a larger selector, such as `.panel #@rule`, is unsupported. An ordinary selector can still target a
final, already known ID using normal CSS syntax.

Each target in a contribution-copy source list follows this rule separately. A standalone dynamic target denotes an exact
resolved ID; generated punctuation must not accidentally be interpreted as new selector syntax.

## Query expressions

### Grammar and precedence

Queries contain numbers, counter references, query actions, arithmetic, comparisons, Boolean operations, and parentheses.
They are a restricted WIC expression language, not arbitrary JavaScript.

```html
<my-choice selectable="${selected:#choice1} & (gold >= 5 | wood * 3 / 2 + 2 <= 2)"></my-choice>
```

Precedence, from highest to lowest:

```text
Parenthesized expressions and primary expressions
Unary ! + -
* /
+ -
< <= > >=
== !=
&
|
?:  (for numeric conditional values)
```

Binary multiplication/division and addition/subtraction associate left to right. Conditional `?:` associates to the right.
`&` and `|` mean logical AND and OR. There are no bitwise operations. `!` negates a Boolean expression, including an entire
action or copied query.

Arithmetic operates on numbers; comparisons produce Booleans; Boolean operators operate on Boolean expressions. Conditions
require Booleans and contribution value branches require numbers. Avoid implicit numeric/Boolean coercion. For a numeric
range, write `1 < gold & gold < 5`, not `1 < gold < 5`.

Repeated counter references are permitted, including on both sides of a comparison:

```text
gold + bonus >= gold * 2
```

Reading a counter repeatedly in a query does not by itself create a contribution cycle. Every occurrence reads the same
appropriate value for that counter in the current evaluation context, including a prospective-selection context.

### Counter labels

WIC defines its own label rules rather than adopting JavaScript's identifier restrictions. Unquoted labels must remain
distinguishable from numbers and must not contain whitespace or characters used as expression syntax. Leading `@`
characters indicate dynamic scope selection, not a literal prefix in an ordinary label.

Double quotes identify an entire counter name when it contains syntax characters such as `-`:

```text
"gold-bonus" + 2 >= 5
"monday__my-week1__slot" <= 1
```

These are counter references, not string values. Generated names can still contain hyphens from template names, even though
the generated join is `__`. Store substituted names in counter-reference nodes; do not insert a generated name into raw
arithmetic text and parse it as subtraction. The serializer must quote such names unambiguously.

`copy` remains a protected counter label because it names the special contribution-copy directive. Use the reservation
consistently wherever a counter name could otherwise be declared or referenced.

### Action syntax

Actions use `${action:target}`. State actions are:

| Action | Value |
| --- | --- |
| `${selected:target}` | Target instance's selected state |
| `${locked:target}` | Target instance's locked state |
| `${hidden:target}` | Target instance's hidden state |

Only instances are eligible for these state checks. `wic-copy` and ordinary HTML elements do not qualify. Negation uses the
normal unary operator, for example `!${selected:#choice1}`.

The action scanner must respect quoted text, escapes, and CSS comments while finding its closing brace. A brace inside
`[data-symbol="}"]`, or an escaped brace in a selector, must not terminate the action early. Selector-function parentheses
belong to the target, not the surrounding arithmetic grammar.

### Division and rounding

For each evaluated division, replace a zero divisor, including negative zero, with one. This is a runtime arithmetic rule:

```text
10 / 0 -> 10
0 / 0  -> 0
```

Other divisors retain their actual values, including very small nonzero values. Reevaluate with current counter values;
encountering a zero divisor does not invalidate or permanently remove the expression.

Bare division has no explicit decimal-place rounding. Designers can choose the rounding boundary with:

| Function | Meaning |
| --- | --- |
| `ceil(value, places)` | Round toward positive infinity |
| `floor(value, places)` | Round toward negative infinity |
| `round(value, places)` | Round to nearest, with halfway ties away from zero |

`value` is a numeric expression. `places` is a nonnegative integer number of decimal places and defaults to zero when
omitted. Apply the division-by-zero rule before a surrounding rounding function.

```text
round(1.21, 1)  -> 1.2
round(1.25, 1)  -> 1.3
round(-1.21, 1) -> -1.2
round(-1.25, 1) -> -1.3
```

Rounding can be placed around any desired numeric subexpression. `ceil(a / b, 2) / c` and `ceil(a / b / c, 2)` deliberately
round at different stages.

## Query copying

Query copy actions explicitly name the source attribute:

| Action | Attribute to copy |
| --- | --- |
| `${copylock:target}` | `lock` |
| `${copyhide:target}` | `hide` |
| `${copyselectable:target}` | `selectable` |
| `${copyselect:target}` | `select` |

The source must be `wic-copy` or an instance with the corresponding reusable query. A missing source expression supplies
nothing and the copy occurrence is omitted. The generic query action `copy` does not exist in the final grammar.
The separate contribution directive `copy:` remains.

Insert the copied expression at the exact position of the copy action as a complete expression node. Preserve its grouping:

```text
Source selectable: gold >= 5 | wood >= 3
Receiver query:    ${copyselectable:#requirements} & stone >= 2
Effective query:   (gold >= 5 | wood >= 3) & stone >= 2
```

An explicit copy does not automatically AND the copied expression with surrounding content, evaluate it early, or replace
the receiver's entire query. Template query merging is a separate operation.

The copied expression evaluates in the receiving context. The copy action chooses the source attribute, not the source's
runtime evaluation context. In particular, copying a `lock` expression is not guaranteed to equal checking the source's
`locked` state, and copying `hide` is not guaranteed to equal checking `hidden`.

Explicit non-dynamic references inside the recipe keep referring to their authored targets. Dynamic references rebind
using the receiving instance's ancestors. Negating a copy negates the complete inserted expression. If an invalid or
missing copy is omitted, negation does not turn its absence into a Boolean value.

These copy actions also work inside contribution conditions, where their explicit source attribute avoids ambiguity with
the receiving `selected` attribute.

## Contributions and conditional amounts

### Declaration format and live values

`selected` is a semicolon-separated list. A contribution uses `label += numericExpression`; copying uses `copy:`.

```html
<my-choice selected='
	gold += 2;
	copy:{#base, #extra};
	wood += bonus * 2 + extra
'></my-choice>
```

Whitespace can improve readability. Split entries only at top-level semicolons. Respect quoted counter names, action and
copy braces, function parentheses, and quoted/escaped selector content, including an attribute selector containing `;`.

Numeric literals are fixed amounts; counter references and arithmetic are live expressions. The `+=` notation declares
this instance's current contribution amount. It is not an instruction to repeatedly add the full amount on every update.

For `wood += bonus * 2`, changing `bonus` from 3 to 4 changes the instance's contribution from 6 to 8. The global wood total
changes by 2. While selected, reevaluate affected expressions, replace the prior contribution, and adjust totals by the
difference. Deselecting removes the instance's latest contribution.

Merging selects the effective contribution expression for each label; `+=` does not make duplicate declarations implicitly
accumulate. Valid zero overrides a copied amount. Invalid direct entries do not suppress valid contributions available at
lower precedence. The discussion did not conclusively settle repeated direct entries within a single declaration.

### Contribution copying

A single source uses `copy:#base`. Multiple sources use a grouped list:

```text
copy:{#base, #extra}
```

Each source is an independently resolved target and must be `wic-copy` or an instance. Copy its reusable `selected`
declaration and merge its entries, regardless of whether a source instance is currently selected. A source without that
declaration supplies nothing; omit the copy. Sources can themselves copy other sources.

Later sources in a copy list take precedence over earlier sources within their copy layer. Direct local entries take
precedence over copied entries regardless of their textual position; the complete template/instance priority is defined in
[template and copy merging](#template-and-copy-merging).

Copy-list commas are separators only outside protected CSS structures. For example, commas in `[data-label="a,b"]` or
selector-function arguments are part of one target. A naive string split on every comma or semicolon is insufficient.

### First-matching conditional values

Use `condition ? value : fallback`, with query expressions as conditions and numeric expressions as values:

```html
<my-choice selected='
	wood += ${selected:#choice1} ? bonus * 2 + extra :
		${selected:#choice2} & gold >= 5 ? bonus * 2 :
		1
'></my-choice>
```

The chain associates to the right:

```text
condition1 ? value1 : (condition2 ? value2 : defaultValue)
```

Use the first true condition's value; otherwise use the final fallback. The fallback is mandatory. Evaluate only the
chosen value branch. Conditions and chosen amounts update reactively as their dependencies change.

When validation removes an entire condition or its left value branch is invalid, discard that case and use the right
branch. In a chain this continues to the next condition or the final fallback. Log the rejected content. A malformed final
fallback invalidates the entire contribution.

Recovery requires recognizable conditional boundaries. Missing delimiters or a missing `:` are syntax errors; this rule
does not authorize guessing where branches begin or end.

### Sum of all matching cases: sumif

`sumif(...)` wraps the same conditional-chain notation but sums the values of every true condition:

```html
<my-choice selected='
	wood += sumif(
		${selected:#choice1} ? bonus * 2 + extra :
		${selected:#choice2} & gold >= 5 ? bonus * 2 :
		1
	)
'></my-choice>
```

| Matching cases | Resulting contribution |
| --- | --- |
| First only | `bonus * 2 + extra` |
| Second only | `bonus * 2` |
| Both | `bonus * 4 + extra` |
| Neither | `1` |

All conditions read the same counter/state snapshot. Evaluate and sum only values belonging to true conditions. Replace
the instance's previous contribution once with the resulting sum, rather than applying cases sequentially and allowing
earlier cases to change later conditions.

The final value is the fallback only when no condition matches. It is not an unconditional extra contribution. If matching
cases sum to zero, keep zero; do not use the fallback.

An invalid condition or associated value removes that case. An invalid final fallback invalidates the entire contribution.
Cycle checking includes every surviving case and the fallback, not just currently matching cases.

Outside `sumif`, conditional chains continue using first-match behavior. Numeric conditionals can also compose through
arithmetic, for example `(condition1 ? value1 : 0) + (condition2 ? value2 : 0)`.

### Prospective selection

Before evaluating `selectable`, calculate contributions for the hypothetical selected state in dependency order, then
evaluate the query against the resulting totals. This must account for live arithmetic and conditional amounts, not merely
add amounts computed against the previous actual totals.

For example, if gold currently totals 3 and the candidate declares `gold += 2; wood += gold >= 5 ? 10 : 1`, its prospective
wood contribution is 10 after prospective gold becomes 5. Computing wood as 1 from the old gold total would give the wrong
selection preview.

Every counter reference in the preview uses the same appropriate hypothetical context. During ordinary live updates,
contribution conditions use actual current totals. The exact state-action treatment inside previews remains a boundary
not fully specified in the conversation; see [remaining specification boundaries](#remaining-specification-boundaries).

## Template and copy merging

Merging happens on the expanded instance. It must not mutate a template's declarations or another instance's recipe.
Empty, absent, or wholly invalid declarations supply no entries or expressions; invalid content still produces diagnostics.
An empty instance attribute does not clear valid template configuration.

### Contribution priority

Apply this order from highest to lowest:

1. Valid contributions written directly on the instance.
2. Valid contributions written directly on its template.
3. Instance-declared copies, with later sources overriding earlier sources.
4. Template-declared copies, with later sources overriding earlier sources.

Both template and instance copies participate. An instance's copy does not erase the template's copy list.

For example, a template's direct `gold += 2` beats an instance-declared copy supplying `gold += 9`. An instance's direct
`gold += 4` beats both. A malformed instance entry does not override the valid template value. Direct `gold += 0` does.

Copying an instance uses its merged reusable recipe. Once that recipe is supplied as a copy to another receiver, it belongs
to that receiver's copy layer; the source's direct entries do not become direct entries on the new receiver.

Copying, scope binding, and precedence must be established before validating the effective counter dependencies. Consumer
dependency rejection must not corrupt a source recipe that may be usable in another context.

### Query merging

For each query attribute independently, combine the instance's query and the template's query with logical AND, preserving
both operands' internal grouping:

```text
(instanceQuery) & (templateQuery)
```

Omit missing or invalid expressions using the normal recovery rules. With one surviving expression, use that expression;
with none, save no expression. Preserve the attribute if either declaration supplied it.

The rule is uniform for `selectable`, `select`, `lock`, and `hide`. Consequently, combining two `selectable` restrictions
requires both, while a template `lock=A` and instance `lock=B` lock only when both hold. The same AND consequence applies
to `hide`; do not substitute an OR merge based on the attribute's apparent purpose.

## Cycle rejection

Copy cycles and contribution dependency cycles are separate problems. Both are prohibited structurally, including cycles
in currently inactive or unreachable branches. Do not try every combination of conditions or attempt to prove that a cycle
will converge at runtime.

### Copy cycles

Treat an element plus an attribute as a declaration node. A query copy names the corresponding source-attribute node, so
the graph can cross attributes:

```text
A.lock -> B.hide -> C.selectable -> A.lock
```

The same element can supply a different attribute without creating a cycle unless references eventually lead back to the
starting declaration. Thus `A.lock -> A.hide` alone is not a cycle. Self-references and multi-element cycles are rejected.
The rule also covers recursive contribution copying between `selected` declarations.

Resolve dynamic targets in the receiving context before determining the relevant graph. Different receiving scopes can
produce different targets and cycles. Build the graph from surviving parsed references before expanding them.

Reject every copy reference participating in a cycle, preserving unrelated operands and local contributions. Do not merely
stop at the first repeated reference encountered during recursive parsing; the result must not depend on initialization
order. Diagnostics should make the reference chain understandable.

Cycle checking is an initialization task. Once targets are bound, counter updates do not change the copy-reference graph.
A graph traversal can detect structural cycles in `O(V + E)` work for declarations and references; no Boolean-combination
evaluation is required.

### Contribution dependencies

Validate effective instance contributions after copying, local/template precedence, and dynamic name resolution. Account
for counter references in:

- Arithmetic values.
- Query conditions controlling those values.
- Every possible value branch and final fallback.
- Every `sumif` case, regardless of its current truth value.

Check all instances, including currently unselected instances. Unused `wic-copy` definitions do not themselves contribute
dependencies; instantiated copies do. Reject affected contribution entries while preserving unrelated effective entries
and reusable source declarations.

For example, `wood += wood < 5 ? 10 : 0` has a prohibited self-dependency. A condition reading `wood` while deciding a
contribution to `wood` is still a dependency, even if the numeric value branches are constants. A multi-counter cycle is
also prohibited. Apparent stability or positive amounts do not exempt a cycle: replacing a larger positive contribution
with a smaller positive one can still lower a total and change the condition again.

Repeated reads inside an ordinary query are permitted because reading is not itself a contribution edge.

## Native attribute assignment with wic-dynamic-id

`wic-dynamic-id` assigns a source element's complete final ID to one attribute on an ordinary, non-WIC-controlled receiving
element:

```html
<input class="name-input" id="@name">
<label class="name-label">Name</label>

<wic-dynamic-id
	for=".name-label"
	attribute="for"
	from=".name-input"
></wic-dynamic-id>
```

Inside a scope whose final ID is `card1`, the input's final ID is `name__card1`, and the helper produces
`<label class="name-label" for="name__card1">Name</label>`.

| Attribute | Role |
| --- | --- |
| `for` | Select the receiving ordinary HTML element |
| `attribute` | Name the receiving attribute |
| `from` | Select the element supplying its final ID |

Both selectors follow document-wide, first-match targeting. Each helper therefore changes one receiving element. Dynamic
targets use the helper's own enclosing dynamic-scope ancestry. Choosing `from` does not change the context used to resolve
`for`.

Finish ID changes before resolving these references, and perform assignments in the initialization stage described above.
The operation assigns the exact ID string: it does not append a suffix to the old attribute value, prepend `#`, expand
markers inside that value, or compose a list of IDs.

The destination cannot be `id`. The receiving element must not be WIC-controlled; the helper does not rewrite an instance's
or `wic-copy`'s configuration. Assignment requires valid targets and an available source ID. Apply the general logged
omission approach to invalid uses, without inventing a replacement value or searching past an unsuitable first match.

For helpers assigning the same destination attribute, the agreed initialization proposal uses document order, with the last
assignment winning. Targets are already resolved before these writes.

Because selectors are document-wide, a bare `.name-label` in repeated content can repeatedly select the first label.
Designers must supply selectors or standalone dynamic ID targets that identify the intended receiving/source elements.

## Error recovery and diagnostics

The goal is a usable, unambiguous surviving configuration that designers can inspect. Reject invalid pieces at well-defined
boundaries, log the errors, preserve unrelated valid pieces, and keep declared attributes present.

For query expressions:

- If Boolean operand boundaries remain clear, omit an invalid operand and retain valid operands.
- Invalid arithmetic invalidates its containing comparison; do not delete arbitrary arithmetic tokens to create a
  different equation.
- If broken grouping makes reliable recovery impossible, invalidate that query declaration's configuration.
- Missing, invalid, cyclic, or unsuitable copies are omitted, including when the copy is negated.
- A Boolean group with no surviving operands supplies no expression.
- A group with one surviving operand has that operand's result; if the group is negated, negate that result.
- Omission is not a Boolean value. An empty or invalid query does not become false, true, or an identity element by itself.

For contributions, preserve valid entries independently where declaration boundaries are clear. Invalid direct entries
have no precedence over valid copied or template entries. Conditional recovery and `sumif` case removal follow their
specific rules above; a malformed mandatory fallback invalidates the whole contribution.

Removing operands can change the remaining restriction. In particular, removing an invalid operand from AND may make it
easier to satisfy. That is an accepted consequence of recovery, not a reason to turn invalid expressions into `false`.

Diagnostics must retain enough authored information to debug the error before normalization replaces the original text.
Identify the offending value and location, and the source/consumer relationship or cycle chain when relevant. Consumer-only
errors must not be applied globally to a reusable recipe.

## Remaining specification boundaries

The conversation established the contracts above, but did not settle every implementation-facing detail. Do not silently
promote the following gaps into additional agreed public behavior:

- The complete lexical edge rules for broad counter labels and quoted names, including escapes and ambiguous numeric
  spellings. The commitments are broad WIC labels, distinct numbers, dynamic `@` prefixes, protected syntax, and double
  quotes for names containing characters such as `-`.
- Repeated direct entries for the same label, or repeated `copy:` directives, within one attribute. Multiple sources inside
  a copy list and the four template/instance precedence layers are settled; these additional duplicate forms were only
  recommendations. The winner when different authored labels collapse to the same dynamic counter name was also not
  explicitly settled. Naming collisions remain the designer's responsibility.
- Numeric overflow and other non-finite results beyond division by zero. Zero-divisor substitution is settled; an overflow
  policy and any precision limits for decimal rounding were not chosen.
- The exact treatment of instance-state actions during a prospective-selection calculation. Hypothetical counter totals
  and contribution dependency ordering are settled; which state reads reflect the hypothetical selection needs precision.
- General live feedback involving state queries, such as two instances depending on each other's hidden state. Structural
  copy and contribution cycle rejection are settled; a complete state-feedback policy was not developed.
- Fine-grained diagnostics for copying a deliberately empty attribute versus an absent source attribute. Both supply no
  expression/contributions, and neither should be confused with a Boolean value.

Other ordinary implementation choices can follow the existing project design.
