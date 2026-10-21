# WIC: consolidated behavior and implementation specification

This document combines the definitions in `objectives.md` and `technical.md`. It is self-contained: a new implementation session does not need to read either source document. It defines required and permitted behavior, including behavior necessarily implied by these definitions. Other behavior is unsupported. All requirements must be able to coexist.

The rules below are the implementation contract. Examples illustrate those rules; they are not complete implementations. Repository tooling and generated-file conventions remain in the [development guide](development.md#tooling-and-code-conventions).

## 1. Purpose, runtime, and vocabulary

**Web Interactive CYOA (WIC)** adds interactivity to designer-authored choose-your-own-adventure web pages. Image-based CYOAs can make complex choice interactions and remembered selections difficult to track. WIC lets players click choices to select or deselect them, tracks their interactions, and preserves the designer's freedom over the entire visual layout.

Designers need HTML, CSS, and WIC configuration, but no JavaScript or package manager. WIC reads recognized configuration from their page and applies the corresponding behavior and DOM effects; it does not impose a page layout.

| Runtime concern | Contract |
| --- | --- |
| Project tooling | npm project, built with Vite. |
| Library entry | `src/index.ts`. |
| Distribution | `dist/wic.min.js`: a minified IIFE that bundles Solid 2 and is included in an HTML page. Nothing is exported. |
| Reactivity | Solid 2 signals, memos, and effects. Reading signals during expression evaluation establishes the dependencies that trigger reevaluation. |
| Expression engine | `jse-eval`, with the syntax restrictions in section 5. |
| Exercise page | Vite serves the [exercise page](../playground/index.html) and builds the library. This page is designer markup for exercising WIC, not consumer application code. |

| Term | Meaning |
| --- | --- |
| Template | An HTML `<template id="…">` whose content can be reused. Its ID names the element tag used to invoke it. |
| Instance | An element invoking a template. Choices are expected to be instances; instances can also contain sections or nested instances. |
| Expansion | Replacing an instance's content with a clone of its template content, applying replacements, then expanding nested instances. |
| State | An instance's current `selected`, `selectable`, `locked`, `forceSelected`, `frozen`, or `hidden` boolean value. |
| Counter / label | A numeric sum of active contributions / the counter's identifying name. |
| Contribution | One instance's numeric expression for one counter; it affects the total only while that instance is selected. |
| Exclusion group | A named group whose participating instances attempt to deselect their peers when becoming selected. |
| Colors | Conditional CSS classes. The name does not restrict them to visual colors. |
| Dynamic parameter | A name containing an `@` prefix that is rewritten using an ancestor scope's ID. |
| Configuration store | A WIC element holding typed configuration attributes for copying, without applying their behaviors to itself. |
| Summary mirror | A live DOM copy of an instance, without instance or WIC-element behavior. |

## 2. Lifecycle and configuration ownership

### 2.1 Initialization order

After page load, run these phases in order:

1. Discover templates and instances; expand templates, including nested instances.
2. Replace dynamic parameters and assign required scope IDs.
3. Parse and validate configuration; save accepted configuration and IDs; remove processed configuration from the DOM unless `keep-configurations` is enabled.
4. Set up reactivity for states, contributions, exclusion groups, and colors. Calculate and apply initial `locked`, `forceSelected`, `selectable`, and `selected` states, their effects, and colors until the game settles **before evaluating any instance's `freeze` expression**. Then enable freeze evaluation and let its state changes and DOM effects settle too.
5. Once all instance states have settled and their DOM effects are applied, initialize WIC-provided elements that use CSS selectors and evaluate those selectors.
6. Enable user click capture.

Ordinary instance discovery happens only during initialization after page load. Arbitrary instances added later are not automatically discovered. `wic-cloner` explicitly initializes the instances it creates through the same expansion-and-initialization phases; its additional rules are in section 8.3. Summary mirroring observes DOM changes for its own purpose, not for general instance discovery.

### 2.2 Saved configuration

Save every WIC-defined configuration attribute and each element's ID. Save parsed expression trees so they can be reused and copied. Once saved, configuration is independent of the live HTML: runtime changes to those attributes or IDs do not change WIC's saved values, and WIC reads its saved values whenever it needs configuration.

Configuration is fixed; evaluated results remain reactive. For example, an expression's counter dependencies and a dynamic expression-copy target can change without reparsing HTML.

Normally, remove processed WIC configuration attributes after parsing, validation, and saving. Configuration-store wrappers are also removed, promoting their children. `wic-debug keep-configurations` changes this DOM cleanup and exposes final accepted configuration, but does not enable runtime configuration edits. Removed instances retain saved configuration for later copy calls even though their active behaviors are disposed.

### 2.3 References and automatic IDs

Element references use IDs **without `#`**, unless an attribute explicitly accepts a CSS selector. In particular, cloner `location` and summary `selector` accept selectors; cloner `template`, remover `for`, state calls, and copy targets use IDs.

When WIC assigns a missing ID, use `<element-tag-name><incrementing-number>`, advancing until the result does not already exist. For a template instance this is `<template-id><instance-number>`, such as `my-day1`. Assign missing IDs to instances, scope elements, and summaries as required by their behavior. IDs support diagnostics and scope prefixes.

Automatic IDs must avoid existing IDs. Designer-authored duplicate IDs and collisions caused by the designer's dynamic names remain the designer's responsibility.

### 2.4 Click routing

A click has exactly one recipient: the closest element to the clicked target that is eligible to receive a WIC click. Eligibility does not mean permission to change state. A frozen or locked recipient can receive the click without changing anything; the click does not fall through to an outer recipient.

Presence of either `selected` or `selectable` opts an instance into click eligibility. Actual toggling still obeys state precedence and effective selectability. WIC action elements handle clicks as defined in section 8.

## 3. Templates and per-instance content

### 3.1 Declaration, discovery, and defaults

- Define templates with `<template id="template-name">`; instances use `<template-name>`. Reserve the `wic-` prefix for WIC-provided elements.
- Discover `template[id]` declarations throughout the document and match their IDs to browser-normalized instance tag names. Declaration order does not matter, including nested templates declared after their instances.
- Copy every template attribute except `id` to the instance only if that attribute is absent on the instance. An existing instance attribute wins, including an empty one. Templates supply default behavior, contributions, groups, colors, and copy calls; this configuration takes effect on the instances, not on the template declaration itself.
- Clone template content into the instance and expand nested instances recursively.
- Template recursion is prohibited. Identify cycles in template definitions, log an error, and leave instances of every template participating in a cycle unexpanded.

### 3.2 Placeholders and replacements

The template marks replaceable content with `<place-holder for="name">default content</place-holder>`. The instance supplies `<replace-with for="name">replacement content</replace-with>`.

| Rule | Result |
| --- | --- |
| Source scope | Only direct `replace-with` children of the current instance supply its replacements. |
| Missing `for` | Ignore that `replace-with` or `place-holder`. |
| Duplicate sources for a name | The last direct `replace-with` in DOM order wins. |
| Matching source | Replace each matching placeholder with a separate deep clone of the source's content. |
| No matching source | Remove the placeholder wrapper and promote its own children as default content. |
| Repeated placeholders | They share a supplied replacement but can have different defaults. |
| Expansion order | Resolve the current template's placeholders before expanding nested instances. |

Every placeholder already in the cloned template scope belongs to that template, even when it is inside a replacement intended for a nested instance. Preserve the surrounding replacement so the nested instance can consume it. This forwards content through any nesting depth without an extra scope attribute:

```html
<template id="my-day">
  <my-choice>
    <replace-with for="title">
      <place-holder for="first-title">Rope</place-holder>
    </replace-with>
  </my-choice>
</template>
<template id="my-choice">
  <h2><place-holder for="title">Untitled choice</place-holder></h2>
</template>
<my-day>
  <replace-with for="first-title">Tent</replace-with>
</my-day>
```

The parent first resolves `first-title` to `Tent`. Its surviving `replace-with for="title"` then supplies the nested choice's title.

## 4. Dynamic parameters and scopes

Dynamic substitution runs **after expansion and before configuration parsing**, including expression, contribution, and exclusion-group parsing.

1. A `scope` attribute establishes a scope on any element. Its value is ignored; warn if a value is supplied. `scope` is WIC-protected and cannot hold a copied configuration.
2. Give a scope element an automatic ID if it has none. Resolve outer scope IDs before using them to resolve descendants.
3. In WIC configuration values and IDs on WIC elements and instances, replace each sequence of `n` consecutive `@` characters using the `n`th ancestor with `scope`. Start at the parent; **the element itself never counts as its own scope**.
4. The replacement prefix is that ancestor's resolved ID with every `-` changed to `_`, followed by `__`. Append the parameter's remaining name unchanged.
5. If there are too few scope ancestors, log an error and use an empty scope ID for the replacement.

For example, under `<my-month id="month1" scope>`, a nested `<my-week id="@week1" scope>` becomes `month1__week1`. Inside that week:

| Input parameter | Resolved name |
| --- | --- |
| `@day1` | `month1__week1__day1` |
| `@hours` | `month1__week1__hours` |
| `@@day1` | `month1__day1` |
| `@@hours` | `month1__hours` |

The same rule applies to IDs, counter labels, group labels, and references within configuration, so uses of the same parameter in the same scope receive the same prefix. Nested scopes allow an inner instance to refer to an outer scope using additional `@` characters.

For a non-WIC element, `wic-dynamic="attribute-a;attribute-b"` lists attributes whose values should receive substitution. Replace every consecutive `@` sequence in each listed value using the same rules.

This is name rewriting, not a separate local namespace. Uniqueness depends on the designer choosing scope IDs and names that do not collide after replacement. WIC does not repair authored duplicate IDs, invalid HTML values, or unintended parameter collisions.

## 5. Expression language and copying

### 5.1 Values, context, and syntax

Expressions use a restricted JavaScript expression syntax, supporting numbers, strings, booleans, arithmetic, comparisons/inequalities, boolean logic, and conditionals. The receiving configuration determines the required result type; behavior expressions use JavaScript truthiness.

The evaluation context exposes:

| Form | Meaning |
| --- | --- |
| `counterLabel` | Current counter value, read as a variable. |
| `selected(id)`, `selectable(id)`, `locked(id)`, `forceSelected(id)`, `frozen(id)`, `hidden(id)` | Current boolean state of the target instance; exactly one ID argument. If the instance does not exist, return that state's default from section 7. |
| `copy(id, attribute)` | Evaluate the target's saved expression in the receiving expression's context; see section 5.3. |
| `round(number, decimals)`, `floor(number, decimals)`, `ceil(number, decimals)` | Rounding with optional integer decimal precision, default `0`. |

Counter labels cannot use any state-function name or `copy`, `round`, `floor`, or `ceil`.

The root context reads actual current counters. A deselected instance's `selectable` expression uses the prospective counter context defined in section 7.2. Copied expressions inherit whichever context the receiver uses.

Configure `jse-eval` as follows:

| Syntax | Required treatment |
| --- | --- |
| Native binary `&`, `\|`, `^`, `??`, `<<`, `>>`, `>>>` | Remove their built-in definitions. |
| Unary `~` and literal `null` | Remove. |
| `**` and `^` | Add exponentiation, precedence `11`, right-associative, evaluator `a ** b`. |
| `\|` | Add logical OR, precedence `1`, using `a \|\| b`. |
| `&` | Add logical AND, precedence `2`, using `a && b`. |

The single-character logical operators are aliases for the logical forms, not bitwise operations. Add replacement definitions after removing the existing ones. The registration pattern is `addBinaryOp(symbol, precedence, true, evaluator)` for these additions.

Parse with `parse()`, validate the entire resulting tree, save it, then evaluate with `evaluate()` in the applicable context. Only these AST node types are allowed:

- `Literal`, `Identifier`, `BinaryExpression`, `UnaryExpression`, `ConditionalExpression`.
- `CallExpression` whose `callee` is an `Identifier` naming one of the state functions, `copy`, `round`, `floor`, or `ceil`. State calls take one argument, `copy` takes two, and rounding functions take one or two.

Log any disallowed node. A parse failure or invalid AST discards the whole expression; the containing configuration then uses the error rules in section 9.

### 5.2 Rounding

Designers can specify rounding and precision for division results or other numbers. For `round`, `floor`, and `ceil`, use the corresponding JavaScript `Math` operation with this scaling rule:

```text
factor = 10 ** decimals                 // decimals defaults to 0
result = Math.<operation>(number * factor) / factor
```

For example, `round(gold / partySize, 2)` rounds to two decimal places. Rounding is explicitly requested by the expression; it is not an automatic modification of division.

### 5.3 Expression copies and list copies

All copies use `copy(id, attribute)` and read saved configuration of the required type. Instance attributes and matching configuration stores can supply copies. Instances and templates can declare copy calls; stores can copy from instances and other stores of the same configuration type. Store configuration itself produces no instance behavior.

| Copy position | Arguments | Result |
| --- | --- | --- |
| Inside an expression | Two expressions evaluated in the receiving context. Their current values choose the target ID and attribute; changes can retarget the copy. | The target's expression is evaluated locally as though written in the receiving expression. It is not the target instance's current state or a result evaluated in the target's context. |
| Standalone contribution, exclusion, or colors list item | Two string literals. | Copy the entire compatible list into the receiving list. |

Expression copies are allowed in behavior expressions and in individual contribution, exclusion-group, and colors expressions. Expression stores use `wic-expressions`; whole-list stores use `wic-contributions`, `wic-exclusives`, or `wic-colors` respectively.

For every list of labels paired with expressions, resolve duplicates in this order:

1. Among copied lists, later copy calls override earlier copy calls for matching labels.
2. Local entries override all copied entries for matching labels, regardless of where the copies appear.
3. Among repeated local entries, the last local definition wins.

Thus one effective entry remains per label. Apply these rules to counter labels, group labels, and colors class names alike.

A missing target, missing attribute, or incompatible/invalid target content makes the copy invalid; log the error. Track the active copy chain during evaluation to detect cycles. Log the entire cycle and invalidate every participating copy call. An invalid standalone list copy discards that item; an invalid copy inside an expression invalidates the whole containing expression.

## 6. Contributions, counters, groups, and colors

All three instance lists use `;` between items and support standalone list copies. Their final entries obey section 5.3's precedence rules.

| Attribute | Local item syntax | Purpose |
| --- | --- | --- |
| `selected` | `counterLabel += numericExpression` | Contributions active while the instance is selected. This attribute does **not** set the initial selected state. |
| `exclusive` | `groupLabel` or `groupLabel: expression` | Conditional participation in a mutual exclusion group. Omitted expression means true. |
| `colors` | `className: expression` | Add the class when truthy; remove it when falsy, subject to freezing. |

### 6.1 Contributions and counter totals

A counter's value is the sum of contributions from all currently selected instances. A contribution may be a number, another counter's label, or a more complex numeric expression. After list precedence is resolved, an instance has at most one contribution per counter.

```html
<my-day selectable="gold >= 0"
        selected="gold += -2; wood += 4 + bonus; copy('other-day', 'selected'); hoursWorked += tired ? 2 : 4">
</my-day>
```

While selected, changes to a contribution expression update its counter by withdrawing the old amount and applying the new amount, or equivalently applying the difference. Deselection withdraws all of that instance's active contributions. A contribution to counter A that reads counter B therefore keeps A updated as B changes.

Counters require no separate declaration. A first contribution creates a counter with that contribution's value; reading a counter never contributed to returns `0` without creating it. Log diagnostics for counters configured to receive contributions but never read in any expression, and for counters read but never configured to receive contributions.

Use Solid signals for reactive totals. Expose signal getters as context property getters, for example with `Object.defineProperty(..., { get: signalGetter })`, so designers read a label as a variable while evaluation still tracks the signal.

Contribution expressions must produce finite numbers. A discarded expression removes its contribution item; an evaluation error or non-finite/non-numeric result contributes `0` and logs an error. A counter total that overflows is a separate case: log an error, but allow the total to hold `Infinity` or `-Infinity`.

### 6.2 Mutual exclusion

When an instance becomes selected, attempt to deselect all other participants in every group in which it currently participates. A false group expression disables participation in both directions: the instance neither deselects peers through that group nor is deselected by their selection through it.

Attempt peer deselections first, then select the initiating instance, within the same Solid 2 callback so all signal changes are observed as one atomic action. A peer's `frozen` or `forceSelected` state can prevent its deselection. In that case the initiating selection still proceeds and exclusivity can be broken; do not override the peer's higher-precedence state to repair it.

A discarded group expression removes that group entry. An evaluation error makes participation false and logs an error.

### 6.3 Colors

Each accepted colors entry independently adds or removes its class according to its expression's truthiness. A discarded expression removes the entry; an evaluation error is false and logs an error.

The class names `selected`, `unselectable`, `locked`, `forceSelected`, and `frozen` are reserved for instance states. Log a configuration error and skip any colors entry using one of them. While an instance is frozen, colors cannot add, remove, or replace classes. `wic-counter` also supports the colors configuration.

## 7. Instance states and selection

Implement states with Solid 2 signals and their evaluation/effects with `createMemo()` and `createEffect()`. Evaluate expressions inside reactive computations so counter and state reads become dependencies.

### 7.1 Attributes, defaults, and precedence

State expressions use truthiness. A discarded expression is treated as undefined. An invalid/undefined expression, or an absent attribute, uses the state's default. `selectable` has a presence-dependent default; distinguish it from the other states.

| State | Configuration | Default | Behavior and DOM effect |
| --- | --- | --- | --- |
| `selected` | Player actions and state rules; **not** the expression value of the `selected` attribute | False | While true, apply `.selected` and activate contributions; while false, remove them. |
| `selectable` | `selectable` expression | True when the attribute is present but its expression is bare, empty, or undefined; false when the attribute is absent | A truthy expression permits toggling and removes `.unselectable`. A falsy expression prevents toggling, deselects the instance, and applies `.unselectable`, subject to higher precedence. |
| `locked` | `lock` expression | False | While true, apply `.locked`, keep the instance deselected, prevent toggling, and make effective `selectable` false, subject to higher precedence. Remove `.locked` when false. |
| `forceSelected` | `force-select` expression | False | While true, apply `.forceSelected`, keep the instance selected even when locked or otherwise unselectable, prevent player deselection, and make effective `selectable` false. Remove `.forceSelected` when false. |
| `frozen` | `freeze` expression | False | While true, apply `.frozen`, retain the states/classes specified below, prevent toggling, and make effective `selectable` false. |
| `hidden` | `hide` expression | False | While true, set the HTML `hidden` attribute; while false, omit it. Independent of every other state. |

Selection precedence is:

```text
frozen > forceSelected > locked > selectable
```

While frozen, retain the current `selected`, `locked`, and `forceSelected` state values and the current `.selected`, `.unselectable`, `.locked`, and `.forceSelected` classes. Freeze also suspends colors changes. The `selectable` state exposed to expressions is false even though `.unselectable` is retained. When freeze becomes false, remove `.frozen` and resume state and colors behavior using the current game state. `hidden` remains independent throughout.

Removing one restriction does not override another: toggling is allowed only when the instance is click-eligible and its states permit it. Initialization must settle non-freeze behavior before enabling freeze, as specified in section 2.1.

After the required pre-freeze settling phase, freeze expressions participate in normal Solid reactivity.
WIC does not guarantee an evaluation order across instances or choose between otherwise-valid settled outcomes.

### 7.2 Prospective counters in `selectable`

For a deselected instance, its `selectable` expression reads each counter as the current total **plus that instance's own contribution to that counter**. Evaluate those contribution expressions against the actual current game state, not against the prospective totals. An absent contribution adds zero.

```text
readCounterForSelectable(instance, label) =
  currentCounter(label)
  + (instance.selected ? 0 : currentContribution(instance, label))
```

Once the instance is selected, read actual totals without adding its contribution again. Copied expressions inside `selectable` use this same receiving context.

For example, a choice with `selected="picks += 1" selectable="picks <= 3"` checks the proposed total while deselected, allowing a section to cap selections at three. If a selected instance becomes unselectable, it deselects unless a higher-precedence state prevents that change.

## 8. WIC-provided elements

These elements use saved configuration and IDs just like instances. Their behavior is inactive inside summary mirrors.

### 8.1 Configuration stores

| Element | Format of each configuration attribute |
| --- | --- |
| `wic-expressions` | One expression. |
| `wic-contributions` | A contributions list, matching instance `selected`. |
| `wic-exclusives` | An exclusion list, matching instance `exclusive`. |
| `wic-colors` | A colors list, matching instance `colors`. |

Each store may hold any number of configurations, one per designer-invented attribute. Global HTML attributes remain metadata, and `scope` retains its scope behavior; neither is a configuration slot. Stored configurations are copy sources and do not cause the store itself to contribute, join groups, or acquire instance behavior.

Unless `keep-configurations` is enabled, remove store elements after saving configuration and replace their wrappers with their children, if any. Their saved configuration remains available for copying.

### 8.2 `wic-counter`

- Required `expression`: evaluate it and set the element's text content to its result, updating when the result changes. It can display an expression, not only a single counter.
- Missing `expression`: log an error. Invalid expression: use empty content. Nullish display results also become an empty string.
- Optional `colors`: behaves like the instance colors configuration.

### 8.3 `wic-cloner`

One user click creates one instance from the specified template, subject to the limit and initialization rules.

| Attribute | Meaning and default |
| --- | --- |
| `template` | Template ID, without `#`. |
| `location` | CSS selector for the insertion target. Use the first matching node. |
| `limit` | Optional integer maximum number of this cloner's created instances present in the document at once. Invalid value: discard the limit and log an error. |
| `mode` | `child` or `sibling`; absent/invalid defaults to `child`. |
| `order` | `before` or `after`; absent/invalid defaults to `after`. |

| Mode / order | Insertion position |
| --- | --- |
| `child` / `before` | First child of the location target. |
| `child` / `after` | Last child of the location target. |
| `sibling` / `before` | Immediately before the location target. |
| `sibling` / `after` | Immediately after the location target. |

Keep the target selected by the first evaluation of `location` while it remains in the document. On a click, if that target is missing or no longer connected, evaluate the saved selector again. If no target is found, log an error and create nothing.

At or above the limit, apply `.locked` and do not create another instance. New instances, including nested ones, undergo template expansion and all subsequent initialization phases. Existing instances continue normal reactivity while the new ones initialize. Delay the new instances' freeze expressions until the game settles, then enable them and wait for their resulting state changes and DOM effects to settle. Ignore additional clicks on that cloner until initialization is complete.

Removing a cloner also removes all instances it created. Reset returns each cloner to zero clones. Instance removal follows section 8.4's disposal and saved-configuration rules.

### 8.4 `wic-cloner-remover`

`for` identifies its paired cloner by ID. `order` is `first` or `last`, referring to creation order; absent/invalid defaults to `last`. A click removes the corresponding created instance. Apply `.locked` while the cloner has zero existing created instances.

Removing an instance disposes its registered behaviors and associated active data, withdraws its active counter contributions, and lets remaining state update through normal reactivity. **Keep its saved configuration** so copy calls can still target it. Removal also removes the corresponding summary mirrors.

### 8.5 `wic-summary`

`selector` is a CSS selector for instances to mirror. Evaluate it after initial instance states and DOM effects settle. Match instances outside template content, clone their DOM into the summary in original document order, and keep each mirror hidden unless its original instance is selected.

Assign the summary an automatic ID if needed. Each mirror root ID is `summaryId__instanceId`. Mirrors are HTML structure copies, not instances; WIC elements within them have no behavior.

Mirrors are live: changes to an original's DOM content update its mirror to keep the same structure. Mirror class and style changes too, except that the mirror root excludes `.frozen`, `.forceSelected`, `.locked`, `.unselectable`, and `.selected`. Ignore state changes that are not represented by DOM mutations; mirror visibility is separately driven by the original's selected state.

When a cloner creates a matching instance, add its mirror in the position it would have occupied in document order if present since page load. Removing that instance removes its mirror.

Summary recursion is prohibited. If a summary cycle is found, log an error and omit all summary nodes participating in the cycle from the clones.

### 8.6 `wic-reset`

A click restores every instance and WIC-provided element to the initial state produced when the page finished loading and configuration was read and applied. Use saved configuration and restore WIC state on existing instances. Remove all cloner-created instances, returning cloners to zero clones. Summaries remove their corresponding mirrors; remaining mirrors reflect DOM changes caused by resetting instance state.

### 8.7 `wic-debug`

Use only the first defined `wic-debug` element; ignore later ones. Debug attributes are true when bare or when their value is `"true"`, `"t"`, or `"1"`; every other value is false.

| Attribute | Enabled behavior |
| --- | --- |
| `keep-configurations` | Retain processed WIC configuration attributes where defined and expose their final accepted values after error handling. Retain configuration-store wrappers too. Skipped/unprocessed configuration remains visible as unprocessed. |
| `state-change` | Log instance state changes. |

For lists, final accepted values mean the effective list after invalid items are discarded, list copies expanded, and duplicate-label precedence applied. Keep expressions as expressions, not their current evaluated results. WIC still uses its saved configuration and ignores runtime edits to visible attributes.

## 9. Error handling and unsupported behavior

Log configuration errors to the browser console, including errors discovered during runtime. Identify the originating element ID and attribute name; include the offending value when possible. Isolate errors while preserving as much valid configuration as possible.

| Failure | Required handling |
| --- | --- |
| Expression parse failure or invalid AST | Discard the entire expression. |
| Discarded behavior expression | Treat as undefined and use its state's default. |
| Behavior evaluation error | Log and use the state's default. |
| Discarded contribution/group/colors expression | Remove that list item. |
| Contribution evaluation error or non-finite/non-numeric value | Log and use contribution `0`. |
| Group/colors evaluation error | Log and treat as false. |
| Invalid standalone list copy | Log and discard that copy item. |
| Invalid copy inside an expression | Log and invalidate the containing expression. |
| Invalid counter-display expression | Log and display an empty string. |
| Counter total overflow | Log; permit `Infinity` or `-Infinity`. |

Copy, template, and summary cycles have the detection and isolation rules specified in their respective sections. Configuration that never settles, including unstable contribution or state dependencies, is a designer error and is not allowed. WIC must not rewrite such configuration to force a stable but unintended result. For now, WIC relies on Solid 2's reporting of unsettled reactive state rather than implementing its own contribution/state-cycle detector.

WIC does not validate or fix invalid HTML values. Designers are responsible for understanding the supported behavior and for avoiding unintended ID/parameter collisions. Do not infer additional supported behavior beyond this contract and its necessary implications.
