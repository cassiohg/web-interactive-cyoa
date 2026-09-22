# Agreed new features and configuration language

This document records the agreed target design from the feature discussion. It
is a specification for future work, not a statement that the features are
implemented. Creating this document does not implement or verify them.

For the subjects covered here, this document supersedes conflicting target
behavior in the older [design files](design.md#feature-status). Those files
still describe the existing implementation and unrelated requirements.
Unsettled behavior is collected under [Open decisions](#open-decisions);
do not silently turn those questions into implementation requirements.

The objective remains declarative HTML that designers can inspect and debug.
WIC enhances the expanded DOM; Solid supplies internal reactivity. Designers
do not write JavaScript to use the language described here.

## Reading map and status

Read the section owning a task, then follow its dependency links as needed.
The sections below are the authoritative definitions of the new behavior;
examples illustrate those definitions rather than introducing extra rules.

| Subject | Target specification | Current implementation gap |
| --- | --- | --- |
| Configuration attributes and template merging | [Attributes and merging](#attributes-and-merging) | Standalone query attributes and the new template merge rules are not implemented. |
| Query language and arithmetic | [Expression language](#expression-language) | The parser currently validates the older JSON format; it does not evaluate queries. |
| Contributions, conditional values, and `sumif` | [Contributions](#contributions) | The text grammar, arithmetic expressions, conditionals, and their live evaluation are not implemented. |
| Reusable configurations | [Copying](#copying) | `wic-copy` and the explicit copy actions are not implemented. |
| Dynamic identifiers and counters | [Dynamic scopes and IDs](#dynamic-scopes-and-ids) | Scope binding and automatic instance IDs are not implemented. |
| Shared target lookup | [Target selectors](#target-selectors) | The current action lookup has narrower target rules. |
| Ordinary DOM attribute assignment | [`wic-dynamic-id`](#wic-dynamic-id) | The helper is not implemented. |
| Configuration lifecycle and inspection | [Initialization and saved configuration](#initialization-and-saved-configuration) | A configuration cache exists; the two saved forms and DOM normalization do not. |
| Invalid declarations and cycles | [Errors](#errors-and-omissions), [cycles](#cycle-rejection) | Existing validation covers older syntax and simple contribution references, not the new expression/copy graphs. |
| Live states and counters | [Runtime evaluation](#runtime-evaluation) | Basic click class toggling exists; declarative state and counter evaluation remain planned. |

The [implementation pointers](#implementation-pointers) identify the existing
code to inspect. They do not prescribe a new module layout.

## Attributes and merging

### Public elements and attributes

Instances and `wic-copy` sources accept these configuration attributes:

| Attribute | Meaning on an instance |
| --- | --- |
| `selected` | Enables click selection by its presence and declares counter contributions. |
| `selectable` | Query controlling whether the instance may remain or become selected. |
| `lock` | Query controlling the instance's locked state. |
| `hide` | Query controlling the instance's hidden state. |
| `select` | Query controlling forced selection. |

Queries and contributions use the plain text languages defined below. JSON
objects and arrays are no longer the configuration format. The earlier
JSON-based proposals and their `JSON.stringify()` normalization are superseded
by this text language and its [normalization rules](#dom-normalization).

Remove `data-logic`, `data-common`, and the `inherit` action/directive from the
project. Do not retain an inheritance compatibility feature. Update source,
documentation, examples, and existing verification material when implementing
this replacement. The reusable source element is `wic-copy`; the earlier
proposed `wic-query` and `wic-selected` elements are not part of the design.

Template names beginning with `wic-` are reserved for WIC's own elements and
must not be accepted as designer template names. Refactor designer template
IDs and instance tags in existing examples from `wic-*` to `my-*`.

### Attribute presence

Keep every configuration attribute that was authored on the instance or
supplied by its template present in the expanded DOM. This includes attributes
whose contents are empty, malformed, or entirely omitted during validation.
An empty string is a sufficient normalized representation of no configuration.

Presence and effective configuration are separate facts:

- A present `selected` attribute permits click selection even when it supplies
  no contributions. A bare `selected` or `selected=""` can therefore declare a
  cost-free choice when no template contribution is merged into it.
- A present but empty query attribute supplies no expression. It does not
  supply a Boolean `false` value.
- If no contribution survives, save no effective contribution entries. If no
  query survives, save no effective expression for that attribute.
- An absent `selected` attribute does not opt an instance into click selection.
  Query attributes alone do not opt it in.
- `selected` is a configuration attribute; the `selected` class represents
  the current selection state. The two must not be conflated.

Click lookup finds the closest eligible expanded WIC instance with a present
`selected` attribute. Ordinary elements and `wic-copy` are not eligible, even
if they have such an attribute. Keep lookup based on DOM attributes/tag names;
an instance marker may support this without introducing an instance-tree
search system. The marker's exact spelling is an implementation detail.

### Template and instance merging

Configuration attributes are merged into the instance. Do not alter the
template's declarations when producing that instance's configuration.
Preserve template/instance provenance until the merge rules have been applied.

For a query attribute, combine surviving instance and template expressions
with AND, preserving each expression's grouping:

```text
(instance expression) & (template expression)
```

If only one expression survives, use that expression. If neither survives,
there is no saved expression, but the attribute remains present if supplied.

For `selected`, merge valid entries using the precedence in
[Contribution copy precedence](#contribution-copy-precedence). Valid direct
instance entries override matching valid direct template entries.

An empty, absent, or wholly invalid declaration supplies no entries or
expression to the merge. In particular, an explicitly empty instance
attribute does not suppress a valid template declaration. This replaces the
earlier default-suppression proposal. Invalid contents still produce their
normal diagnostics.

For example, template `selected='gold += 2; wood += 1'` and instance
`selected='gold += 5'` produce `gold += 5; wood += 1`. An empty instance
declaration leaves both template contributions available.

These special merge rules apply to configuration attributes. Other template
attributes continue to follow [template expansion](design/templates.md),
including additive classes and not copying the template's own `id` to an
instance.

## Expression language

### Values and operators

A query is a plain text Boolean expression, for example:

```html
<my-choice selectable='${selected:#choice1} & (gold >= 5 | wood * 3 / 2 + 2 <= 2)'></my-choice>
```

Numeric expressions contain number literals, counter references, arithmetic,
parentheses, and the numeric constructs described in this document.
Comparisons produce Booleans. State and query-copy actions occupy Boolean
expression positions. Logical operators operate on Booleans; arithmetic
operates on numbers. Do not add implicit number/Boolean coercion.

Single `&` and `|` mean logical AND and OR. They are intentionally not
JavaScript's bitwise operators. The language is not JavaScript and does not
execute arbitrary JavaScript.

Precedence, from strongest to weakest:

| Level | Syntax | Meaning |
| --- | --- | --- |
| 1 | Parentheses, counter/literal values, actions, numeric calls | Grouping and primary expressions |
| 2 | Unary `!`, unary `+`, unary `-` | Logical negation or numeric sign |
| 3 | `*`, `/` | Multiplication and division |
| 4 | `+`, `-` | Addition and subtraction |
| 5 | `<`, `<=`, `>`, `>=` | Numeric ordering comparisons |
| 6 | `==`, `!=` | Equality and inequality |
| 7 | `&` | Logical AND |
| 8 | `|` | Logical OR |
| 9 | `condition ? value : fallback` | Conditional contribution value |

Arithmetic operators at the same level associate left to right. Conditional
chains associate right to left. Parentheses override the default grouping.
Equality does not introduce JavaScript-style coercion. Chained ordering such
as `1 < gold < 5` is invalid; write `1 < gold & gold < 5`.

The old restriction against comparing a counter with itself is removed.
Expressions may read the same counter repeatedly, for example
`gold * 2 >= gold + 3`. This is distinct from a contribution depending on the
counter it changes; see [cycle rejection](#cycle-rejection).

### Counter labels

Counter labels follow WIC's own lexical rules, not JavaScript's identifier
grammar. A bare label must be distinguishable from a numeric literal and must
not contain whitespace or characters used as language operators/delimiters.
Leading `@` characters are reserved for [dynamic scope](#dynamic-scopes-and-ids).

Put the entire label in double quotes when it contains a hyphen or other
characters that would otherwise be interpreted as syntax:

```html
<my-choice selected='"bonus-gold" += 2' selectable='"bonus-gold" >= 5'></my-choice>
```

A double-quoted label is a counter reference, not a JavaScript string value.
For example, `gold-bonus` is subtraction; `"gold-bonus"` names one counter.
Use ordinary HTML quoting/escaping around attribute contents.

The `copy` label is reserved for contribution copying and cannot also name a
counter. Dynamic names are parsed as counter references before binding; a
generated name containing `-` must remain a single counter reference rather
than being reparsed as subtraction. The normalized text quotes it as needed.

Exact lexical edge cases not settled in the discussion are listed under
[Open decisions](#open-decisions).

### Query actions

Actions use `${action:target}`, with braces rather than parentheses:

| Action | Eligible target | Result or substitution |
| --- | --- | --- |
| `${selected:target}` | Expanded instance | Its current selected state. |
| `${locked:target}` | Expanded instance | Its current locked state. |
| `${hidden:target}` | Expanded instance | Its current hidden state. |
| `${copylock:target}` | Instance or `wic-copy` | Copy its `lock` query recipe. |
| `${copyhide:target}` | Instance or `wic-copy` | Copy its `hide` query recipe. |
| `${copyselectable:target}` | Instance or `wic-copy` | Copy its `selectable` query recipe. |
| `${copyselect:target}` | Instance or `wic-copy` | Copy its `select` query recipe. |

The generic query action `copy` no longer exists. Contribution `copy:` remains
a separate directive. Explicit query-copy action names identify the source
attribute, regardless of the destination query attribute or condition.

Negate any action using normal expression negation, for example
`!${locked:#door}` or `!${copyhide:#rule}`. State actions only apply to
instances, since only instances can be selected, locked, or hidden.

Targets follow [Target selectors](#target-selectors). The action scanner must
respect selector quotes, escapes, and comments when locating its closing
brace; a quoted or escaped `}` inside a selector must not end the action.
Using braces avoids conflicts with selector parentheses, but does not justify
splitting at every literal brace without considering selector syntax.

### Division and rounding

When the divisor evaluates to zero, including negative zero, divide by one
instead. Thus `a / 0` returns `a`, and `0 / 0` returns zero. Apply this rule
before any surrounding rounding function.

Bare division does not request decimal rounding. Designers can round any
numeric expression, including a division, with:

| Construct | Behavior |
| --- | --- |
| `ceil(value, places)` | Round toward positive infinity. |
| `floor(value, places)` | Round toward negative infinity. |
| `round(value, places)` | Round to the nearest value; halfway ties round away from zero. |

`places` is a nonnegative integer and defaults to zero when omitted. Zero
means integer precision, one means tenths, and two means hundredths. This is
numeric rounding, not a requirement to display trailing zeroes.

For example, `round(1.21, 1)` is `1.2`, `round(1.25, 1)` is `1.3`, and
`round(-1.25, 1)` is `-1.3`. `ceil(-1.21, 1)` is `-1.2`, while
`floor(-1.21, 1)` is `-1.3`. A contribution can use
`gold += round(bonus / 3, 2)`.

Precision limits, decimal representation details, and non-finite results
other than zero division still need decisions; see [Open decisions](#open-decisions).

## Contributions

### Declaration syntax

The `selected` attribute is a semicolon-separated list of entries:

```html
<my-choice selected='gold += 2; copy:#@choice1; wood += bonus * 2 + extra'></my-choice>
```

A contribution entry is `label += numeric expression`. A copy entry uses
`copy:` instead. Spaces can be used for readability. Separate entries at
top-level semicolons only; separators inside quoted labels, selectors,
actions, or nested expressions are not entry boundaries.

Arithmetic and conditional expressions supply the behavior previously
described as separate planned `set`, `add`, `mul`, and `div` contribution
transformations. Do not introduce a second JSON transformation format beside
this expression language.

`+=` declares this instance's contribution. It is not an imperative command
that adds the expression again every time it is reevaluated. It also does not
change merge precedence: repeated declarations for the same label resolve to
one effective contribution, with the last valid direct declaration in the
same layer taking precedence. Multiple copies follow the ordered merge rules
under [Copying](#copying).

Contribution expressions are live. If a selected instance declares
`wood += bonus * 2` and `bonus` changes from three to five, replace that
instance's wood contribution of six with ten. The wood total increases by
four, not by ten. Deselecting removes the latest amount. A referenced counter
with no contributions reads as zero.

### First matching condition

A conditional value uses the normal conditional-chain form:

```html
<my-choice selected='
	wood += ${selected:#choice1} ? bonus * 2 + extra :
		${selected:#choice2} & gold >= 5 ? bonus * 2 : 1
'></my-choice>
```

The conditions are full queries. Values and the final default are numeric
expressions. The example means `C1 ? V1 : (C2 ? V2 : D)`:

- Use the first case whose condition is true.
- Evaluate its chosen numeric value, rather than unused value branches.
- Use the final default when no condition matches.
- A final default is required.

When validation removes an entire condition or invalidates that case's value,
skip the case and continue with its right-hand fallback. If the final default
is malformed, omit the entire contribution, even if an earlier case could
match. Partial condition recovery follows [Errors and omissions](#errors-and-omissions).

### Sum of matching conditions

`sumif(...)` wraps a conditional chain when every matching case should add to
the result:

```html
<my-choice selected='
	wood += sumif(
		${selected:#choice1} ? bonus * 2 + extra :
		${selected:#choice2} & gold >= 5 ? bonus * 2 :
		1
	)
'></my-choice>
```

This is a language construct that operates on the chain's individual cases.
It is not an ordinary eager function receiving the single result of an
already-evaluated conditional expression.

- Evaluate every surviving condition against the same counter/state snapshot.
- Evaluate and sum the values of all cases whose conditions are true.
- Use the terminal default only when no condition matches.
- If matching values sum to zero, including by cancellation, keep zero; do
  not use the default.
- Update the instance's contribution once with the completed sum.
- Skip a case with an invalid condition or value. An invalid final default
  invalidates the entire contribution.

For the example, if `bonus` is three and `extra` is two, the two case values
are eight and six. Both matching produces fourteen; only the first matching
produces eight; neither matching produces one.

Outside `sumif`, the same conditional-chain syntax retains first-match
behavior. Structural dependency validation includes every case and the
default for both forms, even when a case is currently unused.

## Copying

### Reusable sources

`wic-copy` holds reusable query and contribution recipes:

```html
<wic-copy id="shared-cost" selected='gold += 2; wood += bonus * 2'></wic-copy>
<wic-copy id="access-rule" selectable='gold >= 5 | ${selected:#pass}'></wic-copy>

<my-choice selected='copy:#shared-cost; gold += 3'
	selectable='${copyselectable:#access-rule}'></my-choice>
```

It accepts an `id`, all four query attributes, and `selected`. It is hidden
by default and has no interactive state or counter contributions of its own.
A designer can override its display with CSS; that does not turn it into an
instance. It may contain copies in its own attributes.

A copy source can also be an expanded instance. Read saved configuration,
never the source's rewritten DOM attribute or its current numeric contribution.
Always copy the [recipe before substitutions](#saved-forms), then resolve it
in the receiving instance's context. The receiving instance is the instance
whose final configuration is being built, including through nested copies.

This means `@` counter names and dynamic targets in a reusable source bind to
the receiver's scopes, rather than the source's scopes. Copying an already
initialized instance must still reuse its recipe, not its concrete resolved
counter names. Source declarations are not mutated by a recipient's errors
or substitutions.

### Query copies

A copied query occupies the exact position of its copy action and keeps its
grouping. For example, if a source's `hide` recipe is `gold >= 5 | wood >= 3`,
then `stone >= 2 & ${copyhide:#source}` behaves as
`stone >= 2 & (gold >= 5 | wood >= 3)`.

There is no extra AND operation merely because an expression is copied.
The separate [template merge](#template-and-instance-merging) does introduce
AND between instance and template queries.

The copied expression uses the destination's evaluation context. Copying a
source's `lock` or `hide` query is not guaranteed to equal checking that
source's locked or hidden state. `${locked:#source}` and
`${copylock:#source}` have different meanings.

A missing source, an ineligible source, or a source with no surviving requested
query is omitted. A negated missing copy is also omitted; it does not become
`true`. Copy cycles are forbidden.

### Contribution copy syntax

A single copy source uses `copy:target`. Multiple sources use a braced list:

```html
<my-choice selected='copy:{#choice1, #choice2}; gold += 3'></my-choice>
```

Each listed target independently supplies its `selected` recipe. Resolve and
merge sources in declaration order; later sources override earlier sources
for the same counter label. Repeated copy directives append sources in order.

Top-level commas inside the copy list separate sources. Commas inside CSS
functions, quoted attribute selectors, or escaped selector content do not.
An ordinary CSS selector list used as one target still returns just its first
matching element; use the explicit copy-source list to request multiple
independent sources. For example, `copy:{#a, #b}` requests both sources, while
a single selector target `:is(#a, #b)` selects only one.

A missing `selected` attribute or one with no surviving contributions supplies
no pairs. Keep contributions from the other sources and local declarations.
The `copy` directive itself does not become a counter contribution.

### Contribution copy precedence

Precedence, strongest to weakest, is:

1. Valid direct instance contributions.
2. Valid direct template contributions.
3. Instance-declared copy sources, with later sources winning.
4. Template-declared copy sources, with later sources winning.

Both template and instance copy lists participate. An instance copy directive
does not erase the template's copy list. Direct template entries still win
over instance copies. Only valid local entries take precedence; a malformed
local entry cannot hide a valid copied value.

For example, with these source recipes:

```html
<wic-copy id="base-cost" selected='gold += 1; wood += 2'></wic-copy>
<wic-copy id="special-cost" selected='gold += 3; stone += 4'></wic-copy>
```

Template `copy:#base-cost; gold += 5` and instance
`copy:#special-cost; wood += 7` produce `gold += 5; wood += 7; stone += 4`.
Removing the direct template `gold` entry lets the instance copy supply
`gold += 3`.

Apply a source recipe's own template/instance precedence before treating its
result as one copied source for the receiver, while still binding dynamic
names in the receiver's context.

## Dynamic scopes and IDs

### Scope lookup

`dynamic-scope` replaces the earlier proposed name `counter-scope`. A template
can supply the marker to its instances, or a designer can put it on an
instance directly. A scope owner is an expanded instance bearing this marker.

For both IDs and configuration, scope lookup begins at the receiving element's
parent. The element itself never counts as its own scope, even when it has
`dynamic-scope`.

- `@name` uses the nearest ancestor instance marked `dynamic-scope`.
- `@@name` uses the second such ancestor.
- More leading `@` characters select further marked ancestors.
- Count marked instances, not ordinary DOM parent steps; unmarked wrappers
  do not consume a scope level.
- Use the scope owner's final ID after its own substitutions.

An instance marked `dynamic-scope` establishes a scope for descendants, not
for its own ID or configuration. Copies retain the receiver's ancestor lookup
through the entire copy chain.

If the requested scope does not exist, use an empty scope-ID component and
still insert the separator. Do not clamp to an existing outer scope, use the
instance itself, or invent a fallback scope. The designer is responsible for
the resulting mistaken names.

### Generated names

Use `__` as the separator, replacing the previously discussed `--`.

| Dynamic declaration | Result |
| --- | --- |
| Element `id="@name"` | `name__scopeFinalID` |
| Standalone ID target `#@name` | Target ID `name__scopeFinalID` |
| Counter label `@name` | `scopeFinalID__name` |

The same ordering applies to `@@` and further scope levels. Without a
matching scope, these examples become `name__`, target `name__`, and `__name`.

Only authored IDs beginning with `@` are dynamically substituted. Plain IDs
remain unchanged; they are no longer automatically suffixed merely because
they occur in a template. Dynamic IDs on ordinary elements use the same
ancestor instance scopes.

An instance with no ID receives an automatic ID composed of its tag name and
an incrementing number, such as `my-week1`. The sequence is shared across
instances, not maintained separately for each template. An instance with an
authored ID does not receive a second automatic ID.

Finalize ancestor IDs before descendant dynamic IDs. Nested scopes naturally
produce multiple separators, such as `task1__monday__my-week1`.

Duplicate IDs, collisions with automatic IDs, ambiguous concatenations, and
replacements cloning the same plain ID into multiple places are designer
errors. WIC does not promise collision avoidance or silently rename plain
IDs. The separator reduces accidental ambiguity but does not guarantee
uniqueness.

The finalized ID may contain characters such as the hyphen in `my-week1`.
When that ID becomes part of a counter name, quote the whole counter name in
normalized expression text. Do not sanitize the ID into a different name.

## Target selectors

The shared target behavior applies to query actions, contribution copy
sources, and the `for`/`from` targets of `wic-dynamic-id`:

1. Ordinary target values are CSS selectors searched from the document.
2. Select the first match in document order, then check whether it is eligible
   for the requested operation.
3. Do not continue to a later match when the first match is ineligible.
4. Bind the target during initialization. State/class changes do not cause the
   selector to select a different element later.
5. Invalid selectors, missing required targets, and ineligible targets are
   diagnosed and omitted according to the operation's recovery rules.

CSS selectors let designers narrow a target using classes, tags, attributes,
and structural selectors. This is not an API for indexing an arbitrary global
result list: `:nth-child()` and similar selectors retain their CSS meanings.

Dynamic selector support takes a deliberately limited form. When the entire
target is a standalone dynamic ID reference such as `#@choice` or
`#@@choice`, resolve it using [dynamic scopes](#dynamic-scopes-and-ids).
Do not substitute dynamic fragments inside arbitrary CSS selectors such as
`.panel #@choice` or `[for="#@choice"]`.

The final ID lookup must preserve the generated ID literally, whether using
an ID lookup or a correctly escaped CSS selector. Designers do not have to
turn a substituted ID's punctuation into expression operators or CSS syntax.

Targets are bound against the expanded DOM with finalized IDs, before
configuration normalization or helper assignments can alter attributes used
by selectors. Saved recipes retain authored targets so another receiver can
bind a copied recipe in its own context.

## `wic-dynamic-id`

This helper assigns an element's complete final ID to an attribute on an
ordinary element. For example, within a scoped instance:

```html
<input id="@answer">
<label class="answer-label">Answer</label>
<wic-dynamic-id for=".answer-label" attribute="for" from="#@answer"></wic-dynamic-id>
```

The helper has three attributes:

| Attribute | Meaning |
| --- | --- |
| `for` | Selector for the destination element whose attribute will be assigned. |
| `attribute` | Name of the destination attribute. |
| `from` | Selector for the source element whose final `id` supplies the value. |

The source may be any element with a final ID. The destination is an ordinary
element outside WIC's configuration/state control; this helper is intended
for elements such as labels and inputs, not for rewriting instance recipes.
The `id` attribute is forbidden as a destination, including case variants.

Copy the whole source ID verbatim. The helper does not automatically prepend
`#`, append text, or merge space-separated tokens. For example, assigning to
`for` works directly; a fragment URL needs a separate design if it requires a
leading `#`.

Both targets use [Target selectors](#target-selectors), including first-match
lookup and standalone dynamic IDs. Resolve dynamic targets from the helper's
ancestor scopes. A broad selector such as `.answer-label` searches the entire
document, so repeated template content needs an appropriately specific target.

All instance and dynamic IDs must be finalized before reading source IDs.
Bind helper sources and destinations before any helper writes occur, and
before configuration normalization can change selector matches. Apply the
bound assignments afterward, in document order. If multiple helpers assign
the same destination attribute, the last assignment wins.

Missing sources/destinations, a source without an ID, and forbidden or invalid
destination attributes are diagnosed and skipped. The helper has no selectable,
locked, or hidden instance state of its own.

## Initialization and saved configuration

### Saved forms

Keep two forms of configuration:

1. **Reusable recipe:** Parsed declarations with syntax errors removed, before
   dynamic substitutions and copy expansion. Retain dynamic names, copy
   directives, source locations, and the template/instance layers needed for
   precedence. A recipe must not depend on the first receiver that uses it.
2. **Resolved configuration:** The receiving instance's merged configuration
   after copies, substitutions, target binding, and validation. Runtime
   evaluation reads this saved form rather than reparsing DOM attributes.

Context-dependent omissions affect the receiver's resolved configuration,
not the reusable source recipe. A missing dynamic target in one receiver must
not erase a recipe that could work in another receiver.

Retain enough provenance to identify the original element, declaration layer,
attribute, and source position when logging an error from copied content.
Diagnostics also identify the receiver when its context caused the error.
DOM rewriting must not make the original invalid text impossible to identify
in those diagnostics.

### Phase ordering

The required ordering is:

1. Discover templates and expand instances and replacements. Preserve raw
   template/instance configuration layers for their special merging rules;
   transfer ordinary defaults and scope markers.
2. Assign missing instance IDs and resolve dynamic IDs from outer ancestors
   inward, leaving all IDs final before target lookup.
3. Parse and save reusable recipes. Bind configuration targets as needed for
   each receiver and bind helper sources/destinations against this expanded,
   pre-normalization DOM.
4. Resolve copies and dynamic counter names, apply valid contribution
   precedence, reject cycles, apply omission rules, and save resolved
   configurations. Copy resolution must not depend on instance traversal order.
5. Normalize configuration attributes for inspection while preserving their
   presence.
6. Apply the already-bound `wic-dynamic-id` assignments.
7. Initialize live state and contributions from saved configurations and
   connect runtime interaction.

These are ordering constraints, not a requirement for one function or full
DOM traversal per numbered step. For example, copy graph discovery and target
binding may cooperate before copy expansion.

### DOM normalization

After saving configuration, rewrite instance query and contribution values
as normalized text representing the surviving resolved configuration.
Preserve grouping and quote counter names when required by the grammar.
Keep an originally supplied attribute present even when normalization leaves
an empty string.

The normalized text shows expressions, not their current evaluated numbers or
Boolean results. A live `gold += bonus * 2` must not become a fixed
`gold += 6` merely because `bonus` currently equals three.

For `wic-copy`, expose the cleaned reusable recipe rather than a particular
receiver's substitutions. Its dynamic labels remain unresolved because it
does not have one universal receiving context. Template declarations are not
rewritten as a side effect of creating an instance.

Copies and runtime behavior always read saved data. Later DOM edits do not
implicitly replace the saved configuration. Existing plans for reset reuse
the saved configuration as well; this feature discussion does not introduce
an attribute-observer or reparse-on-click behavior.

## Errors and omissions

Log syntax and resolution errors while keeping independently valid content.
Do not silently substitute Boolean values for missing expressions.

- Empty configuration is allowed without an error merely for being empty.
- Invalid selected entries are skipped independently when entry boundaries
  remain identifiable.
- Invalid Boolean operands are omitted while valid siblings keep their order
  and grouping. A group with no surviving operands disappears.
- A group reduced to one operand has that operand's result. Negating that
  group negates the surviving operand normally.
- If the entire query disappears, the saved query is absent. If all selected
  entries disappear, no contributions are saved. In both cases the DOM
  attribute still remains when it was supplied.
- Missing copies are omitted; they do not become zero, `false`, or `true`.
- A malformed term in arithmetic invalidates the containing numeric value or
  comparison. Do not delete the term and accidentally change the arithmetic.
- For conditional values, an absent condition or malformed matching-value
  branch uses the right-hand fallback. An invalid terminal default removes
  the entire contribution. `sumif` skips invalid cases by the same principle.
- Recover only at identifiable language boundaries. Unbalanced grouping or
  unrecoverable structure may invalidate the containing expression or whole
  attribute rather than guessing the designer's intended parse.

For example, a query `gold >= 5 | ${copyhide:#missing}` retains `gold >= 5`.
A query consisting only of `!${copyhide:#missing}` becomes absent. A
contribution whose condition disappears from `condition ? 8 : 1` becomes a
contribution of one, provided the fallback is valid.

These are expression-language recovery rules. The old JSON-specific rule
that malformed JSON invalidates a whole decoded attribute is not a reason to
keep a JSON parser or JSON compatibility path in the new language.

## Cycle rejection

Reject structural copy and contribution cycles. Do not try to prove whether
a cycle would stabilize, whether a condition will ever be true, or whether a
particular set of positive increments would keep a condition true.

Inspect all surviving branches, including currently false conditions,
unselected instances, later conditional cases, and defaults. Runtime branch
selection does not exempt a dependency from validation. This requires graph
analysis, not evaluating every combination of Boolean outcomes.

### Copy dependencies

A copy dependency identifies a source element and attribute. Query copies can
cross attributes because their action names name the source attribute:

```html
<wic-copy id="a" lock='${copyhide:#b}'></wic-copy>
<wic-copy id="b" hide='${copylock:#a}'></wic-copy>
```

This is a cycle even though it crosses `lock` and `hide`. Selected copy chains
are checked too. Resolve dynamic copy targets in the receiver's context;
the same reusable recipe can have different dependencies in different scopes.
Cycle detection must therefore retain that context rather than assuming one
globally resolved graph for all uses of a source recipe.

Find cycles before recursively inlining copies. Reject all copy references
participating in a cycle, without choosing whichever edge happens to be
visited first. Keep unrelated expressions and contributions using the normal
omission rules.

### Contribution dependencies

A contribution to counter `A` depends on every counter read in its value and
its conditions. Collect reads from arithmetic, all conditional or `sumif`
cases, defaults, and nested numeric calls.

For example, `wood += wood >= gold * 2 ? bonus : 1` creates a dependency from
wood to itself through the condition and is rejected as cyclic. The sign of
the resulting contribution does not change that decision. Contributions
`gold += bonus` and `bonus += gold` form an indirect cycle, even when declared
on different instances.

Build the contribution graph from effective instance contributions after
copying, dynamic binding, and precedence. Overridden entries and unused
`wic-copy` recipes do not add numeric contribution edges merely by existing.
Include every instance regardless of its current selected state.

Find all cyclic dependencies before removing them, so results do not depend
on processing order. Cyclic references invalidate their affected expressions
under the error-recovery rules; a simple numeric contribution containing an
invalid cyclic term cannot survive as a different arithmetic expression.
Keep contributions and dependencies that do not participate in cycles.
Validity-only precedence still applies after contextual validation: an
invalid entry must not become a permanent override of valid lower-priority
entries. Any surviving replacement must also satisfy cycle validation.

Reading a counter in a standalone query does not itself write to that counter
or create a numeric contribution cycle. State feedback is a separate issue;
see [Open decisions](#open-decisions).

### Validation cost and timing

Once a dependency graph has been built, strongly connected component or
equivalent graph analysis can identify cycles in `O(V + E)` time for that
graph. Selector lookup, contextual recipe instantiation, and expansion costs
are separate; this is not a claim that all initialization has that bound.

Do this structural validation when building configuration, rather than
rerunning it for every counter-value change. No cyclic fixed-point solver is
part of this design.

## Runtime evaluation

New arithmetic contributions retain the planned live-counter behavior:
selected instances contribute their latest evaluated amounts, deselection
removes those amounts, and dependent expressions respond to counter/state
changes. Contribution reevaluation replaces the previous amount and applies
the difference once.

Evaluate contribution conditions using current totals during ordinary live
evaluation. For `selectable`, evaluate the hypothetical selected configuration
in dependency order, including the candidate contributions, before checking
the query. The candidate calculation does not mutate live state and counts
the instance's contribution once:

```text
prospective total = current total - current contribution + candidate contribution
```

The current contribution is zero when the instance is unselected. A candidate
contribution is evaluated from its formula in the prospective context; it is
not necessarily the last cached numeric amount.

Existing planned [selection and state behavior](design/reactivity.md#selection-and-state)
still applies unless superseded here: locked/hidden instances are deselected,
an invalidated `selectable` state deselects an instance, and `select` can force
selection. The existing planned counter context for `lock`, `hide`, and
`select` is current total plus the evaluated instance contribution. This
discussion did not replace that rule with source-state checks or redefine it
as the `selectable` preview rule.

The precise interaction of prospective state actions, live contribution
conditions, and state conflicts is not fully specified; see the open items
below before implementing that part of the evaluator.

## Worked example: nested scopes

This uses the final expression syntax and explicit dynamic IDs. Ordinary
HTML custom elements use closing tags rather than XML-style self-closing
instance tags.

```html
<template id="my-task"
	selected='@slot += 1; @@slot += 1'
	selectable='@slot <= 1 & @@slot <= 2'>
	<h3><place-holder name="task-name"></place-holder></h3>
</template>

<template id="my-day" dynamic-scope>
	<my-task id="@task1" selected='hours += 5'>
		<replace-with name="task-name">study</replace-with>
	</my-task>
	<my-task id="@task2" selected='hours += 1'>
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

Assuming the two root instances receive `my-week1` and `my-week2`, selected
examples of final names are:

| Element | Final ID | Nearest scope for its own configuration |
| --- | --- | --- |
| First week | `my-week1` | None: it does not include itself. |
| Monday in first week | `monday__my-week1` | First week. |
| Study task on that Monday | `task1__monday__my-week1` | That Monday. |
| Study task on second week's Monday | `task1__monday__my-week2` | Second week's Monday. |

The first study task has the following effective configuration:

```html
<my-task id="task1__monday__my-week1"
	selected='"monday__my-week1__slot" += 1; "my-week1__slot" += 1; hours += 5'
	selectable='"monday__my-week1__slot" <= 1 & "my-week1__slot" <= 2'>
	<h3>study</h3>
</my-task>
```

`@slot` is shared by tasks in one day, `@@slot` is shared by tasks in one
week, and the plain `hours` counter is shared globally. Each week has its own
day/week slot counters. The day instance's own `@` declarations would use the
week scope, because scope lookup always excludes the element itself.

## Implementation pointers

These are current code entry points to inspect when implementation is
requested, not claims that the new features already exist there:

| File and symbols | Relevant work |
| --- | --- |
| [src/templates.ts](../src/templates.ts): `expandTemplates()`, `expandInstance()`, `applyTemplateAttributes()` | Reserved names, preserving declaration layers, configuration merging, scope markers, and final IDs. |
| [src/queries.ts](../src/queries.ts): `QueryExpression`, `parseQueryValue()` | Replace JSON shapes with the text grammar, arithmetic, typed conditions, actions, and recovery. |
| [src/logic.ts](../src/logic.ts): `initializeLogic()`, `initialConfigurations`, `resolveSelected()`, `resolveQueryAction()` | Standalone attributes, reusable/resolved saved forms, copy resolution, contributions, normalization, and provenance. |
| [src/logic.ts](../src/logic.ts): `validateCounterDependencies()`, `findCounterComponents()` | Extend structural validation to expression reads and add contextual copy-cycle rejection. |
| [src/index.ts](../src/index.ts): `start()` | Enforce expansion, ID resolution, binding, configuration, helper, and runtime ordering. |
| [src/selection.ts](../src/selection.ts): `handleSelectionClick()` | Restrict click lookup to eligible instances while preserving presence-based opt-in. |

The existing code has no arithmetic/query evaluator or `wic-dynamic-id`
implementation. [Architecture](design/architecture.md) and
[reactivity](design/reactivity.md) describe the unchanged runtime ownership,
reset plans, and deferred discovery of dynamically inserted instances.
Verification procedures remain in [testing.md](testing.md).

## Open decisions

These details were not fully settled. Preserve the agreed rules above while
clarifying the relevant item before implementing behavior that depends on it.

1. **Exact lexical boundaries.** Finalize numeric literal forms, quoted-label
   escaping, the complete bare-label character rule, and any reserved-name
   interaction between counter labels and numeric constructs. Do not assume
   the language inherits every JavaScript literal or identifier feature.
2. **Numeric limits.** Decide the supported decimal-place range, whether the
   precision argument can itself be an expression, and the decimal rounding
   strategy. Decide how overflow and other non-finite arithmetic results are
   handled; only zero division has an agreed special result.
3. **Prospective evaluation and state feedback.** Specify what state actions
   see during a `selectable` preview, how dependent contributions participate
   in that preview, and how dependencies through selection/lock/hide state
   are represented for cycle rejection. Rejecting counter/copy cycles alone
   does not define every state-feedback case. State-conflict priority also
   needs to be explicit when forced selection conflicts with constraints.
4. **Lifecycle beyond initial configuration.** Dynamic insertion, removal,
   moving instances between scopes, and explicit reparsing need a separate
   lifecycle design. This document specifies initialization and live value
   changes, not automatic rebinding after arbitrary DOM edits. Existing reset
   trigger/snapshot questions remain open in the reactivity specification.

These open items do not reopen the settled decisions about empty attributes,
template merging, parent-only scope lookup, first-match selectors, missing
scopes, designer responsibility for ID collisions, or structural cycle
prohibition.
