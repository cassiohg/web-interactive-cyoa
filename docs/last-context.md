# Implementation context from the Features discussion

Source: [Features](codex://threads/01a0a917-6fce-7033-ab37-ead6a3ba95a8), discussed September 16–20, 2026.

This document consolidates the project's agreed behavior from the conversation, including the final cycle and
`sumif` decisions. It is based on messages, not on files produced by that task. Later user decisions supersede
earlier proposals. Examples below use the final notation rather than the conversation's intermediate JSON syntax.

This is a specification handoff, not an implementation report. The conversation began as design discussion;
requests at its end concerned documentation. Do not infer that any feature below has been implemented or verified.
Inspect the implementation and its status documentation when implementation is requested. Unsettled details are
listed at the end rather than silently converted into requirements.

## Reading map

- [Configuration and elements](#configuration-and-elements): public attributes, definitions, and instance eligibility.
- [Expressions](#expressions): query grammar, labels, arithmetic, and recovery.
- [Contributions](#contributions): live amounts, conditionals, rounding, and `sumif`.
- [Copying and merging](#copying-and-merging): reusable recipes, explicit source attributes, and precedence.
- [Scopes and IDs](#scopes-and-ids): parent-only lookup, nested scopes, and final naming.
- [Selectors and the ID helper](#selectors-and-the-id-helper): target binding and native HTML references.
- [Initialization and saved configuration](#initialization-and-saved-configuration): ordering and DOM normalization.
- [Dependency cycles and evaluation](#dependency-cycles-and-evaluation): rejected cycles and selection previews.
- [Superseded proposals](#superseded-proposals): rules that must not accidentally return during implementation.
- [Remaining boundaries](#remaining-boundaries): decisions the discussion did not fully specify.

## Configuration and elements

### Direct attributes and removed inheritance

Remove `data-logic` and `data-common` as configuration containers. Their configuration moves to direct attributes:

| Attribute | Configuration |
|---|---|
| `selectable` | Boolean query governing selection eligibility |
| `select` | Boolean query for the existing select behavior |
| `lock` | Boolean query governing locking |
| `hide` | Boolean query governing hiding |
| `selected` | Counter contributions and the presence-based opt-in for clicking |

Remove `inherit` as if it had never existed. This includes the query action and contribution directive and their
supporting types, diagnostics, documentation, examples, and dedicated tests when those areas are updated.
Template-to-instance configuration transfer remains; it is a different feature. There is no reason to preserve
the special reservation of `inherit` after removing its feature.

`copy` is reserved as the contribution-copy directive rather than an ordinary counter label. Preserve that
distinction in counter references as well as contribution declarations.

### WIC-owned elements and template names

Reserve the `wic-` template-name prefix for WIC's own elements. Designer template IDs must not start with it.
Examples using designer templates such as `wic-choice` should use names such as `my-choice` instead.
The reservation concerns template names, not every ordinary HTML ID.

`wic-copy` replaces both originally proposed elements, `wic-query` and `wic-selected`.

- It can carry `selected` and any of the four query attributes.
- It is a reusable declaration source, hidden by default.
- It has no instance interactivity, selection, locking, hiding state, or counter contributions of its own.
- CSS making it visible does not turn it into an interactive instance.
- Its declarations may themselves copy other declarations.
- Definitions introduced through template expansion must be discoverable after expansion.

Only expanded WIC instances are selectable, lockable, and hideable. State actions `selected`, `locked`, and
`hidden` must target instances, not ordinary elements or `wic-copy` definitions.

### Attribute presence and clicking

Give every expanded instance a WIC-owned marker. The discussion used `data-wic-instance` as an example;
the essential contract is that all instances are distinguishable from ordinary elements and helper elements.

Click lookup finds the closest ancestor-or-self that is both a marked instance and has `selected` in the DOM.
An ordinary element with `selected` does not intercept this search; continue toward an eligible ancestor.
`wic-copy` does not qualify. The DOM tree is sufficient for this lookup; no separate instance tree is required.

Attribute presence and parsed contents have separate meanings:

- A present `selected` enables the instance to participate in click selection, even when no contribution survives.
- Empty, malformed, missing-copy-only, or fully rejected contributions can therefore leave a cost-free choice.
- A valid zero contribution is retained as a valid value and can override a copied nonzero amount.
- Query and contribution attributes supplied by the designer or template remain present after normalization,
  including when their entire saved configuration disappears.
- Absence of a saved query is omission, not an implicit `true` or `false` expression.

Bare attributes and empty strings supply no expressions or contributions. Earlier examples also used JSON `{}`
for this semantic distinction; the final format is plain text and does not itself establish JSON compatibility.
A real comparison against zero remains a real query, not a special empty configuration.

## Expressions

### Final query notation

Query attributes contain raw WIC expression text, not JSON strings, objects, or Boolean arrays:

```html
<my-choice selectable='${selected:#choice1} & (gold >= 5 | wood * 3 / 2 + 2 <= 2)'></my-choice>
```

WIC is a restricted expression language. The resemblance to JavaScript does not grant arbitrary JavaScript
execution or all JavaScript operators and coercions.

Precedence, highest first:

1. Parenthesized expressions and numeric function calls.
2. Unary `!`, `+`, `-`.
3. `*`, `/`.
4. Binary `+`, `-`.
5. `<`, `<=`, `>`, `>=`.
6. `==`, `!=`.
7. `&`.
8. `|`.
9. Conditional `?:` in numeric contribution expressions.

Multiplication/division and addition/subtraction associate left to right. Conditional chains associate right to
left. Single `&` and `|` are logical operators; there are no bitwise operations.

Numbers and Booleans remain distinct: arithmetic consumes numbers, comparisons produce Booleans, and Boolean
operators combine Boolean expressions. For a range, write `1 < gold & gold < 5`, not `1 < gold < 5`.

### Actions

An action uses `${action:target}`. Examples:

```text
${selected:#choice1}
!${locked:.choice}
${hidden:#@panel}
${copyselectable:#requirements}
```

Negation applies to any Boolean action. Negating a query copy negates the whole inserted expression. An invalid
or missing copy remains omitted even when negated; it does not turn into a Boolean constant.

Action scanning must respect selector quotes, escapes, and CSS comments. A `}` inside quoted selector text or an
escaped identifier must not prematurely close the action. Selector functions such as `:nth-child(2)` remain usable.

### Counter labels

Counter labels are project-defined names, not JavaScript variable identifiers. Unquoted names must be
distinguishable from numeric literals and cannot contain whitespace or characters used by the expression syntax.
Leading `@` symbols have the scope meaning described below, not a literal ordinary-label meaning.

Double quotes identify a whole counter label when it contains a hyphen:

```text
"bonus-points" + gold >= 5
"monday__my-week1__slot" <= 1
```

Quoted counter references represent counter identities, not string operands for arithmetic. The rule is needed
even after adopting `__`, since automatic IDs can still contain template-name hyphens.

Parse counter references into structured nodes. Dynamic substitution updates the identity stored in the node;
do not inject a generated name into expression text and parse it as arithmetic. Serialization must quote names
that would otherwise be ambiguous.

Queries may reference a counter repeatedly, including on both sides of a comparison:

```text
gold + bonus >= gold * 2
```

Repeated reads do not constitute a contribution cycle. Every occurrence reads the counter value belonging to
the same evaluation context.

### Arithmetic and rounding

An evaluated divisor of zero, including negative zero, is replaced with one during each evaluation:

```text
10 / 0 → 10
0 / 0 → 0
```

Nonzero divisors retain their actual value, including very small values. A changing divisor remains reactive.
Bare division adds no explicit decimal rounding.

Numeric functions:

| Function | Meaning |
|---|---|
| `ceil(value, places)` | Round toward positive infinity |
| `floor(value, places)` | Round toward negative infinity |
| `round(value, places)` | Round to nearest; halfway ties go away from zero |

`places` defaults to zero. The accepted function proposal uses nonnegative integer decimal places.
Functions round their numeric argument at the location where they occur, including after the zero-divisor rule:

```text
round(1.21, 1)  → 1.2
round(1.25, 1)  → 1.3
round(-1.21, 1) → -1.2
round(-1.25, 1) → -1.3
ceil(a / b, 2) / c
ceil(a / b / c, 2)
```

The last two expressions intentionally round at different stages. `round` does not mean always rounding away
from zero whenever any discarded digit is nonzero.

### Query error recovery

Preserve valid Boolean operands where their boundaries remain recognizable. An invalid arithmetic expression
invalidates its containing comparison; do not remove arbitrary arithmetic tokens and manufacture a new equation.
Broken grouping that prevents reliable recovery invalidates that query attribute's configuration.

Invalid or missing targets and copies are omitted. A Boolean group with no surviving operands disappears.
With one surviving operand, a group yields that operand; negation still negates the surviving result.
If the entire expression disappears, save no expression while preserving the DOM attribute's presence.

Diagnostics must explain removed material. Since normalization rewrites attributes, capture original offending
values and their location before rewriting. Consumer-dependent errors must not damage reusable source recipes.

## Contributions

### Declaration syntax and live amounts

`selected` is also plain text. Separate entries with semicolons. Use `+=` between a counter label and its numeric
expression; use `copy:` for contribution copying:

```html
<my-choice selected='gold += 2; copy:{#base, #extra}; wood += bonus * 2 + extra'></my-choice>
```

Whitespace is available for readability. Entry splitting must respect quoted text, action boundaries, copy groups,
and function parentheses; a semicolon in a selector string must not split the declaration.

`+=` declares this instance's current contribution amount. It does not repeatedly add the entire amount on every
reactive update. If `wood += bonus * 2` changes from 6 to 8, replace the old contribution and add only the difference
of 2 to the total. Deselecting removes the instance's latest effective amount.

Contributions may be constants, live counter references, arithmetic expressions, or conditional numeric expressions.
An unselected instance does not contribute to totals, but its effective declarations still participate in dependency
validation and can be copied. Copying an instance does not depend on whether it is currently selected.

One effective expression is chosen per counter label according to merge precedence. Duplicate `+=` entries do not
implicitly accumulate. Within one local declaration, the last valid entry for a label wins. Repeated `copy:` groups
append sources in their written order. Invalid pairs are logged and omitted individually where boundaries are clear.

### First-match conditional values

```text
wood += ${selected:#choice1} ? bonus * 2 + extra : ${selected:#choice2} ? bonus * 2 : 1
```

This means `condition1 ? value1 : (condition2 ? value2 : default)`:

- The first true condition supplies the numeric value.
- Only the chosen value branch is evaluated.
- Conditions are Boolean queries; values are numeric expressions.
- A final default is mandatory.
- Query-copy actions may be used within conditions.

Recovery follows the user's explicit correction: if validation removes an entire condition or its left value
branch is invalid, use the right branch instead. For a chain, continue to the next condition or the final default.
A malformed final default invalidates the whole contribution. Removed pieces still produce diagnostics.
This requires recognizable conditional boundaries; an unclosed delimiter or missing `:` cannot be assumed to
have an unambiguous recoverable branch.

### All-matching conditional values: `sumif`

The final addition to the discussion was `sumif(...)`, explicitly accepted by the user:

```html
<my-choice selected='
	wood += sumif(
		${selected:#choice1} ? bonus * 2 + extra :
		${selected:#choice2} & gold >= 5 ? bonus * 2 :
		1
	)
'></my-choice>
```

Inside `sumif`, check every condition and add the numeric values of all true cases:

| Matches | Contribution in this example |
|---|---|
| First only | `bonus * 2 + extra` |
| Second only | `bonus * 2` |
| Both | `bonus * 4 + extra` |
| Neither | `1` |

The final value is the fallback only when no condition matches. It is not added to matching contributions.
Matching contributions that sum to zero yield zero, not the fallback.

- All conditions read the same counter/state snapshot.
- Evaluate and sum only the values belonging to true conditions.
- Replace the instance's previous contribution once with the resulting sum.
- An invalid condition or its associated value removes that case.
- An invalid final fallback invalidates the whole contribution.
- Dependency validation includes every case and the fallback, even inactive cases.

Outside `sumif`, ordinary conditional chains continue using first-match behavior. The discussion also identified
`(condition1 ? value1 : 0) + (condition2 ? value2 : 0)` as an alternative for simple zero-fallback sums.

## Copying and merging

### Explicit query-source attributes

The generic query action `copy` is removed. These actions select the source attribute explicitly:

| Action | Attribute copied from the target |
|---|---|
| `${copylock:target}` | `lock` |
| `${copyhide:target}` | `hide` |
| `${copyselectable:target}` | `selectable` |
| `${copyselect:target}` | `select` |

Targets may be `wic-copy` definitions or expanded instances. A target without the requested attribute supplies
nothing; omit that copy. Ordinary elements do not become valid configuration sources merely by carrying attributes.

Insert the copied expression at the exact position of the action, preserving its entire Boolean structure:
copying `gold >= 5 | wood >= 3` into an `& stone >= 2` expression must behave as
`(gold >= 5 | wood >= 3) & stone >= 2`.

The action chooses the source attribute, but the copied expression evaluates in the receiving context.
Copying `lock` or `hide` is not guaranteed to equal reading the source's locked or hidden state.
Explicit state references inside a recipe still refer to their declared target, subject to any dynamic target
substitution in the receiver's scope.

### Contribution copying and precedence

The contribution directive remains `copy:`:

```text
copy:#base
copy:{#base, #extra}
```

Each target supplies its reusable `selected` declaration. Multiple targets merge in order, with later sources
winning over earlier sources for the same label. Local valid entries win over copies regardless of textual position.

Template and instance declarations both participate. Effective precedence from highest to lowest is:

1. Valid contributions written directly on the instance.
2. Valid contributions written directly on the template.
3. Instance-declared copies, later sources over earlier sources.
4. Template-declared copies, later sources over earlier sources.

For example, a template's local `gold += 2` beats an instance copy supplying `gold += 9`; an instance's local
`gold += 4` beats both. Invalid local entries do not erase valid lower-precedence entries. Local zero is valid.
Both template and instance copy lists participate; one does not replace the other wholesale.

Merge into the instance without modifying the template. Save the merged reusable recipe before dynamic
substitutions so that copying from the instance remains reusable.

Empty, absent, or rejected configuration contributes no entries to a merge. In particular, an empty instance
attribute no longer clears a valid template configuration. This supersedes earlier explicit-empty override rules.

### Template query merging

For each query attribute, combine valid instance and template expressions with logical AND, keeping them as
complete operands:

```text
(instanceQuery) & (templateQuery)
```

Omit absent or invalid expressions by the ordinary recovery rules. If neither survives, save no expression but
retain attribute presence if either declaration supplied it.

This applies uniformly to query attributes. It makes `selectable` more restrictive; combining template and
instance `lock` or `hide` means both conditions must hold before that combined query is true.

## Scopes and IDs

### Scope selection

The final attribute name is `dynamic-scope`, replacing the earlier name `counter-scope`. A designer may put it
on a template for transfer to instances or directly on an instance.

Use one rule for IDs, counter references, and dynamic action targets:

- Start at the element's parent; never include the element itself.
- Count only ancestor WIC instances carrying `dynamic-scope`.
- `@` selects the nearest such ancestor; `@@` selects the second; more `@` symbols continue outward.
- Unmarked instances and ordinary wrapping elements do not consume scope levels.
- A marked instance creates a scope for descendants, not for its own configuration or ID.
- Use the scope owner's final ID, whether authored or automatically assigned.

After expansion, final DOM ancestry determines lookup. Copied recipes use the receiving instance's ancestors,
not the source element's location. This applies equally to copies from `wic-copy` and from another instance.
Unprefixed counter labels remain global.

### Final generated names

Use `__` for both generated joins:

| Authored item | Resolved form using scope ID `S` |
|---|---|
| Counter `@label` | `S__label` |
| Element `id="@name"` | `name__S` |
| Dynamic target `#@name` | The element with ID `name__S` |

The counter puts scope first; the ID puts the authored base name first. Select the requested scope depth before
joining. Ordinary authored IDs without leading `@` remain unchanged. Do not automatically suffix every ID merely
because it appears in a template.

An instance without an ID receives an automatic ID formed from its tag name plus an incrementing number, such as
`my-week1`. An instance with an authored ID does not receive a separate automatic identity.
Finish outer IDs before using them to resolve nested IDs.

If the requested scope level does not exist, use an empty scope ID, retaining the separator:

```text
@slot    → __slot
id=@task → task__
```

Do not fall back to a different available scope level. The designer must fix unintended missing scopes.

ID and counter-name collisions are the designer's responsibility. Do not introduce collision repair or automatic
renaming as an additional feature. This includes authored/generated ID collisions, repeated IDs in repeated
templates or replacements, concatenation collisions, and scoped labels colliding with global labels.

### Nested example

With marked week and day instances and unmarked tasks, the final names include:

```text
week without authored ID       → my-week1
day id="@monday"                → monday__my-week1
task id="@task1"                → task1__monday__my-week1
task contribution @slot        → "monday__my-week1__slot"
task contribution @@slot       → "my-week1__slot"
task contribution hours        → hours
```

A task template can contribute `@slot += 1; @@slot += 1` and require `@slot <= 1 & @@slot <= 2`.
Task instances add `hours += 5` or `hours += 1`. Template merging preserves both slot contributions and hours.
Each day has a separate daily slot counter; each week shares a weekly slot counter among its tasks; `hours`
remains global. On the day's own configuration, `@` refers to the week. On a top-level week, it has no scope.

## Selectors and the ID helper

### General target resolution

All action targets, contribution-copy targets, and `wic-dynamic-id`'s `for` and `from` accept ordinary CSS selectors.
Search document-wide and use the first matching element in DOM order. Validate that first match against the
operation's target requirements. Do not skip an unsuitable first match to seek a later suitable one.

Bind targets during initialization and save them. Later class, state, attribute, or DOM changes do not automatically
retarget saved declarations. State actions read changing state from the same bound instance.

Support dynamic target substitution only when it occupies the whole target, such as `#@rules` or `#@@rules`.
Pass ordinary selectors through to the browser. Do not substitute dynamic IDs inside larger selectors such as
`.panel #@rules`. The same rule applies separately to each target in a contribution-copy list.

Copy-list splitting must understand CSS nesting, quotes, and escapes. Commas inside `[data-label="a,b"]` or
selector functions do not separate copy sources. Each actual copy-list entry resolves its own first match.
CSS positional selectors operate according to CSS rules, not as a general index into an arbitrary result list.

### `wic-dynamic-id`

This helper supports native HTML relationships after dynamic IDs have been finalized:

```html
<wic-dynamic-id for=".name-label" attribute="for" from="#@name"></wic-dynamic-id>
```

Its operation is:

1. Resolve `for` to one ordinary, non-WIC-controlled destination element.
2. Resolve `from` to the source element after final IDs exist.
3. Read the source's complete final ID.
4. Assign that exact string to the destination attribute named by `attribute`.

It copies the whole ID; it does not append a suffix or expand markers in the destination's existing value.
The source need not be an instance if an ordinary source element has the needed ID. Dynamic references in the
selectors use the helper's normal ancestor scope; `from` does not redefine how `for` is resolved.

The destination must be outside WIC's controlled instance/configuration system. The helper cannot write `id`.
Resolve helper targets before normalization and execute saved assignments afterward. If several helpers write
the same destination attribute, process them in document order so the last assignment wins.

Invalid selectors, unsuitable first matches, missing sources, and sources without usable IDs are log-and-skip
failures. A whole-ID write directly supports `for`; adding `#` for fragment links or composing multiple ID
references would be additional capabilities, not part of the agreed helper.

## Initialization and saved configuration

The accepted ordering is:

1. Finish template expansion and template/instance configuration merging. Finalize IDs from outer scopes inward.
2. Parse reusable declarations and resolve targets while configuration attributes still have their authored text,
   before normalized configuration or helper writes change selector matching.
3. Complete receiver-specific substitutions, copy resolution, and validation; save resolved configurations.
4. Rewrite query and contribution attributes with their normalized configuration.
5. Apply the previously resolved `wic-dynamic-id` assignments.

Copy discovery must work regardless of source order, including forward references and sources created by expansion.
Parse/save once, including recording that an element with no surviving configuration has already been processed.
An empty cache record is enough; avoid reparsing its DOM or repeating errors for every copy.

Maintain two representations:

| Representation | Purpose |
|---|---|
| Cleaned reusable recipe before dynamic substitution | Source for all copies, retaining dynamic labels and targets |
| Resolved and validated configuration for a receiver | Runtime behavior and the instance's normalized DOM display |

Consumer-specific invalidity must not mutate the source recipe or another consumer's configuration. A recipe
invalid in one scope can be valid in another. Copies must not read back the source instance's rewritten DOM.

Instances display their resolved configuration. `wic-copy` displays its cleaned reusable configuration with
unresolved dynamic references, since there is no one resolved scope for all consumers.

Rewrite in normalized plain expression/contribution text under the final syntax. The earlier instruction to
use `JSON.stringify()` belonged to the superseded JSON format. Keep attributes present when empty; an empty
string is sufficient. Runtime behavior uses saved configuration, not subsequent reads of displayed attribute text.

Normalization must not change which elements later declarations select during the same initialization. The
ordering above captures targets before writes for that reason. Automatically discovering later insertions,
reparsing edits, rebinding moved instances, or live retargeting was not added by this discussion.

## Dependency cycles and evaluation

### Copy cycles

Reject all structural copy cycles, including self-copies and cycles passing through different query attributes.
The user's final instruction was to reject all cycles for now to keep the design simple. Do not make exceptions
for branches that currently evaluate false or appear unreachable.

Identify and reject every copy reference participating in a cycle, preserving unrelated operands and local
contributions. Results must be independent of initialization/traversal order. Diagnostics should identify the
reference chain. An omitted cyclical reference is not a Boolean false value.

For queries, distinguish nodes by element and attribute:

```text
A.lock → B.hide → A.lock       cycle
A.lock → A.hide               not a cycle unless a path returns to A.lock
```

Resolve dynamic targets for the receiving scope and inspect references in parsed expressions before recursively
expanding copies. Different receivers can yield different resolved graphs. This is structural graph traversal,
not enumeration of arithmetic values or Boolean combinations; after graph construction it can be linear in
nodes plus edges. It runs during initialization, not on every counter change.

Contribution-copy cycles and live counter-dependency cycles are separate checks; avoiding one does not avoid
the other.

### Contribution dependency cycles

Keep the contribution-cycle prohibition. Do not replace it with convergence prediction, fixed-point iteration,
iteration limits, or exceptions for positive contributions.

Check the effective contribution declarations after copying, valid overrides, and dynamic identity resolution.
Inspect conditions, arithmetic, every possible value branch, and defaults, including inactive branches and
all `sumif` cases. Validate across instances regardless of selection state. Unused `wic-copy` definitions do
not contribute edges to the page's live counter graph until consumed by an instance.

A contribution to `wood` whose amount depends on `wood` is a feedback cycle even if the dependency appears
only in a condition. Reading `wood` twice in an ordinary query is not the same thing.
Positive replacement contributions can still oscillate by replacing a larger amount with a smaller one.
Some cyclic expressions can stabilize, but the agreed rule rejects cycles without trying to prove convergence.

### Hypothetical selection and live updates

Before evaluating `selectable`, calculate the hypothetical selected state's contributions in dependency order,
then evaluate the query against the resulting totals. Apply the evaluation context consistently to every counter
reference on either side of a comparison.

For example, if current gold is 3 and a choice declares `gold += 2; wood += gold >= 5 ? 10 : 1`, its hypothetical
wood contribution is 10. A preview based on the old gold total would incorrectly predict 1.

Ordinary live contribution conditions read actual totals. Counter changes recompute effective amounts and replace
old contributions by their differences. `sumif` evaluates its cases against one consistent snapshot and applies
its final amount once.

## Superseded proposals

Do not restore these earlier ideas:

| Earlier idea | Final decision |
|---|---|
| `wic-query` and `wic-selected` | One noninteractive `wic-copy` |
| JSON query objects/Boolean arrays or a hybrid grammar | Plain expression text |
| JSON contribution objects or space-separated pairs | Semicolon-separated `label += expression` entries |
| Commas separating contribution entries | Semicolons; commas remain inside grouped copy target lists |
| `$(action:target)` | `${action:target}` |
| Generic query `copy`, copying the receiving attribute | Explicit `copylock`, `copyhide`, `copyselectable`, `copyselect` |
| Removing invalid or empty DOM attributes | Preserve presence; normalize contents |
| Never rewriting configuration attributes | Rewrite normalized contents after saving and target binding |
| Empty instance values suppress template configuration | Empty values add nothing to the merge |
| Instance copy directive replaces template copy directive | Both lists participate with defined precedence |
| Copy `lock`/`hide` equals reading source state | Copy evaluates in receiver context |
| Scope includes the receiving element itself | Search strictly from its parent |
| `counter-scope` | `dynamic-scope` |
| Always suffix IDs introduced by templates | Only authored IDs beginning with `@` are dynamically suffixed |
| `--` ID joins and `-` counter joins | `__` for both joins |
| Substitute `@` anywhere inside CSS selectors | Only standalone dynamic target forms |
| `wic-dynamic-id` expands/suffixes existing destination text | Copy source's entire final ID verbatim |
| Invalid condition/left value rejects the contribution | Continue to the right branch; invalid default rejects all |
| Permit contribution cycles if they appear to converge | Reject cycles for now |
| All conditionals stop at first match | Ordinary chains do; accepted `sumif` sums every matching case |

## Remaining boundaries

The discussion did not fully specify the following. Clarify public behavior when implementation depends on it;
do not treat an unaccepted recommendation as an agreed contract.

- Arithmetic overflow and other non-finite results beyond zero division; numeric limits and precision guarantees.
- The exhaustive lexical grammar for broad/quoted labels, escapes, numeric-looking names, and the interaction of
  quoted labels with `@` scope prefixes. Hyphenated whole labels in double quotes are explicitly agreed.
- Rounding precision limits and validation details beyond the accepted nonnegative-integer `places` proposal.
- Exact serialized whitespace and canonical empty spellings. Semantic structure and attribute presence must survive.
- Whether legacy JSON spellings, especially `{}`, are accepted by the new parser. Historical empty-object examples
  settle omission/presence semantics, not a backward-compatibility mode.
- Full nesting rules for `sumif` beyond its accepted all-matching conditional-chain form.
- State-action behavior in hypothetical selection snapshots. The preview must use hypothetical counter totals,
  but the conversation flagged and did not finish specifying how actions observe hypothetical state.
- Reactive cycles involving instance states such as mutually dependent hide/lock/select behavior. The final
  cycle rejection decision resolves the copy/contribution discussion; a complete live state evaluator policy
  was not defined by those examples.
- Exact diagnostic distinctions between intentionally empty sources and genuinely absent attributes. Both supply
  no copied configuration; bad syntax and invalid targets must remain diagnosable.
- Fine details of invalid/reserved template-name handling and any existing reservations for `place-holder` and
  `replace-with`. Rejecting `wic-` designer names and refactoring examples are agreed; broader new naming rules are not.

Keep this distinction between agreed behavior and open details when turning the specification into implementation
work. This handoff does not authorize additional features, documentation restructuring, or verification stages.
