# WIC Authoring Guide

Web Interactive CYOA (WIC) adds interactivity to designer-authored HTML for choose-your-own-adventure games. A **template** defines reusable HTML. An **instance** is an occurrence of that template on the page, such as a choice the player can select. A **counter** totals contributions from selected instances and other controls. Choices can read those totals and each other's states to decide what the player can see and select.

Use this guide with a game's rules and any existing HTML and CSS. The designer controls the text, images, layout, and styling. The `wic.min.js` bundle supplies the behavior, and the designer expresses the game rules in HTML attributes.

## Start with a playable page

Put `wic.min.js` next to your HTML file. If you have a WIC checkout, run `bun install` and `bun run build` from its root, then copy `dist/wic.min.js` to your game folder. Save this example as `index.html` and open it in Chrome 132 or later. For local testing with separate files, keep the bundle and any images or stylesheets with the HTML and use relative paths. See [Publish as a single file](#publish-as-a-single-file) to share a game players can open directly.

Put the script tag in `<head>` as shown. A plain `<script>` there holds the first paint until WIC finishes initial setup, whether it embeds the bundle or loads it with `src`. At the end of `<body>`, the same tag lets the browser show the page during setup. For an external script in `<head>` that uses `async` or `defer`, add `blocking="render"` to hold the first paint through setup. WIC starts once the HTML is parsed and the bundle can run. If a separate script inserts markup after setup starts, the markup misses initial setup.

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Pack a bag</title>
  <script src="wic.min.js"></script>
  <style>
    .gear-option.selected button {
      background: #24543c;
      color: white;
    }
    .gear-option.unselectable button {
      opacity: 0.55;
    }
  </style>
</head>
<body>
  <template id="gear-choice" class="gear-option" selectable="weight &lt;= 3">
    <button type="button"><p? for="name">Unnamed gear</p?></button>
  </template>

  <main>
    <h1>Pack a bag</h1>
    <p>Weight <wic-show expression="weight"></wic-show> / 3</p>
    <section id="gear" aria-label="Available gear">
      <gear-choice id="rope" contributions="weight += 2">
        <r! for="name">Rope (2)</r!>
      </gear-choice>
      <gear-choice id="lantern" contributions="weight += 2">
        <r! for="name">Lantern (2)</r!>
      </gear-choice>
    </section>
    <wic-reset><button type="button">Start over</button></wic-reset>
  </main>
</body>
</html>
```

1. Each `gear-choice` instance uses the template's button and supplies its own text through a `<r!>` replacement whose `for` matches the `<p?>` placeholder.
2. The counter starts at `0`. Selecting Rope adds `2` to `weight` and gives the Rope instance the `selected` class.
3. Lantern would raise the total to `4`, so WIC gives Lantern the `unselectable` class and ignores a click on it. Each unselected choice's `selectable` expression already sees the total that would result from adding its own contribution.
4. Clicking Rope again withdraws its contribution and makes Lantern available. Start over clears the selection and returns the total to `0`.

## Translate game rules into WIC features

| Game rule | What to author |
| --- | --- |
| Let the player mark or unmark an option | A template instance with bare `selectable` |
| Choose one route or character class from a group | Give each choice the same `exclusive` group |
| Track a budget, score, or total number of choices | Add `contributions` to choices, display the total with `wic-show`, and use it in `selectable` when it limits choices |
| Require another choice, reveal a section, or commit a decision | Read a choice's state by ID in `selectable`, `lock`, `hide`, `force-select`, or `freeze` |
| Add and remove quantities of an item | Pair `wic-increment` and `wic-decrement` |
| Generate random results and count particular outcomes | Author a `wic-roll` with its range, use `wic-show for="..."` to show the result, and add counters or tallies where game rules use them. Pair it with `wic-reroll` when players can skip results |
| Add and remove whole entries, each with its own choices | Pair `wic-cloner` and `wic-cloner-remover` |
| Show the player's selections or let them fill a slot | Use `wic-summary` for a display and `wic-picker` for a slot |

For each prerequisite, decide what happens to a choice that was already selected when the prerequisite stops holding. A selection gate can withdraw the choice and its contribution. A visibility rule alone leaves the selection in place.

## Reuse HTML with templates

Declare each template with `<template id="…">` and use its ID as the instance tag name. Use lowercase, hyphenated names such as `gear-choice` and leave the `wic-` prefix for WIC's provided elements. You can declare templates before or after their instances. Place each declaration outside the contents of any other `template` so WIC can find it when the page starts.

An instance receives the template's content. Put instance-specific content inside direct `<r! for="name">…</r!>` replacement children. Every matching `<p? for="name">…</p?>` placeholder receives that content. When the replacement is absent, WIC uses the placeholder's children as fallback content. If several direct replacements use the same name, the last wins. Give repeated HTML unique IDs or use [dynamic parameters](#reuse-sections-with-dynamic-parameters).

CSS type selectors for these elements must escape the punctuation: `p\?` and `r\!`. In JavaScript selector strings, escape each backslash as well, for example `querySelector('p\\?')`.

Templates can contain instances of other templates. To pass content from a parent to a nested instance, place the parent's placeholder inside a direct replacement on the nested instance. The parent fills its placeholder first, then the nested instance uses the resulting replacement. WIC allows up to 100 template invocations along one nesting path.

Use bare `keep-content` on an instance or any template in its chain to preserve the instance's children in order. For example, `<gear-choice keep-content><em>Rope</em></gear-choice>` keeps the original emphasis element. WIC skips all template markup and placeholder replacement for this invocation. Arguments still apply to template defaults and forwarding. The retained children keep their enclosing template's substitutions and expand normally without receiving the instance's own substitutions. With `unwrap`, WIC promotes these original children. An empty instance stays empty.

The `id`, `inherit`, `unwrap`, `keep-content`, `arguments`, and `with` attributes configure the template declaration. Other template attributes can supply defaults. An attribute on an instance replaces the entire matching attribute from the template, including `class` or an entire contribution list. An empty optional attribute overrides the template value too. For example, bare `selectable` on a `gear-choice` drops the inherited budget test and uses the selectable default. Bare `contributions` clears an inherited list.

Use WIC cloners for new instances during play. Inserting an instance tag into the page yourself after startup leaves that tag as ordinary HTML.

### Supply values with template arguments

Declare literal names and optional defaults in a template's `arguments`, as in `arguments="item-weight: 1; color"`. Supply `name: value` pairs in the instance's `with` attribute. Match capitalization exactly.

```html
<template id="weighted-gear" arguments="item-weight" selectable contributions="weight += item-weight" hide="soldOut">
  <button type="button" title="Weight item-weight">
    <p? for="name">Unnamed gear</p?> (<wic-show expression="item-weight"></wic-show>)
  </button>
</template>

<weighted-gear id="weighted-rope" with="item-weight: 2">
  <r! for="name">Rope</r!>
</weighted-gear>
```

WIC fills the `name` placeholder with `Rope` and substitutes `2` into the contribution, button title, and `wic-show` expression. The button displays `Rope (2)` and adds `2` to `weight` when selected. Each instance supplies its own values.

Separate entries with semicolons. The first unquoted colon divides the fields. Quote a field with matching single or double quotes to preserve surrounding whitespace or include separators. WIC trims outside whitespace and ignores empty entries. A missing or empty name, a malformed quoted field, or a missing colon in `with` produces a configuration error and discards that entry. The last valid entry per exact name wins. An explicit empty value such as `with="item-weight:"` blocks the default. A missing value uses the declaring template's literal default or the empty string. WIC permits undeclared inputs.

In WIC strings, only `\'`, `\"` and `\\` decode to a single quote, double quote and backslash. Other sequences retain the backslash, so `'\n'` contains two characters. This applies to arguments, expressions, group and color names, and copy fields.

WIC finds literal, case-sensitive matches from left to right, choosing the longest match at each position. It inserts each value literally and continues scanning the original text.

The template's arguments apply to the defaults it supplies and to the attribute values in its cloned content, including markup supplied by replacements. When you author an attribute directly on an instance, the enclosing template's arguments can apply to it if the instance is in that template's content. WIC parses `with` before substitution. Only assignment values can receive enclosing arguments, so a forwarded list stays a single value.

Choose values that are safe for each destination attribute. Substitution preserves attribute names and keeps attributes whose values become empty. WIC never parses inserted text as HTML. Use placeholders and replacements to supply text and markup.

For expressions and lists, WIC resolves [copies](#reuse-rules-with-a-clipboard) first, then substitutes the applicable arguments throughout the result, including in copied text, and validates the final attribute. This allows `contributions="items"` with `arguments="items"` and `with="items: 'gold += 2; wood += 1'"` to supply an entire list. Put copy addresses in the attribute or in a saved source string so WIC can resolve them before inserting the argument values. For other attributes, including IDs and values forwarded through `with`, WIC substitutes arguments during expansion after filling placeholders.

### Specialize and unwrap a template

Use `inherit` to name the exact ID of a base template. For each argument name and replacement, the instance wins, then the nearest specialization, then each successive base. Empty inputs count. Even undeclared and already used inputs pass through. A specialization fills missing arguments with `with` and missing replacements with its last surviving direct replacement for each name. Its argument defaults stay local unless forwarded explicitly. Use distinct input and output names for transformations so the supplied input leaves room for the transformed result. The base declaration can appear later in the document.

```html
<template id="gear-label" arguments="label-class" unwrap>
  <strong class="label-class"><p? for="text">Gear</p?></strong>
</template>
<template id="travel-label" inherit="gear-label" arguments="kind-class" with="label-class: kind-class">
  <r! for="text"><p? for="kind">Travel</p?> gear</r!>
</template>

<travel-label with="kind-class: climbing">
  <r! for="kind">Climbing</r!>
</travel-label>
```

`travel-label` passes `Climbing gear` as `text` and `climbing` as `label-class` to `gear-label`. It inherits the bare `unwrap` setting, so WIC replaces the `travel-label` element with `<strong class="climbing">Climbing gear</strong>`. WIC still resolves placeholders and substitutes arguments in the content. It skips the removed instance's attributes and template defaults. Put IDs, scopes, and choice behavior on elements within the template content that survive expansion.

For a retained instance element, defaults come from the nearest template in the inheritance chain that authored each attribute. An empty value or a rejected override still blocks the base default. An unknown base ID or an inheritance cycle produces a console error, and WIC discards the affected template definitions.

## Configure choices

An instance is eligible to receive selection clicks when it has `selectable` after template defaults are applied. Use bare `selectable` on the instance or its template when the choice needs no selectability expression. Saved `selectable` presence makes the state default to true. Without the attribute, `selectable` defaults to false. All other states default to false before the instance's rules take effect.

| Attribute | What happens when the expression is truthy |
| --- | --- |
| `selectable` | A click can toggle selection. When the expression is falsy, the choice is unavailable and any existing selection is withdrawn. While deselected, the expression reads each counter with this choice's contribution included. |
| `lock` | The `locked` state is true. The choice is unavailable and deselected. |
| `force-select` | The `forceSelected` state is true. The choice is selected and clicks leave it selected. When force-selection ends, WIC restores the previous selection subject to the current `lock` and `selectable` rules. |
| `freeze` | Clicks leave the choice as it is. Selection, lock, force-selection, and their classes hold their applied values, as do classes from `colors`. WIC applies `.frozen` and `selectable(id)` reads false. Active contribution amounts can still update. When freeze ends, the other rules resume. |
| `hide` | The instance is hidden and takes up no space. Visibility follows its own rule, so a hidden selection can still contribute. Use `hide="true"` for an instance that should always be hidden. |

For selection, the precedence is freeze, force-selection, lock, then selectability. While an instance is unfrozen, `selectable(id)` reads the result of the `selectable` expression or its default, including while the instance is force-selected or locked. WIC settles the other rules before first applying freeze. Missing, blank, or invalid state expressions use the state defaults. For `selectable`, that can mean a choice with an invalid expression remains clickable, so check the console when a gate behaves unexpectedly.

For a shortcut the player can see only after taking Rope, use `hide="!selected('rope')"` on the shortcut. Add `selectable="selected('rope')"` if removing Rope should also deselect the shortcut.

WIC applies `.selected` to a selected instance. On an unfrozen instance, WIC applies the first matching class in this order for styling. `.forceSelected` matches a force-selected choice, `.locked` matches a locked choice, and `.unselectable` matches a click-eligible choice whose `selectable` state is false. A click goes to the closest eligible WIC action up the HTML tree, even when that action is currently blocked. A button inside a choice can therefore trigger that choice, and a nested choice can handle its own clicks.

### Choose one from a group

```html
<template id="route-choice" selectable>
  <button type="button"><p? for="name">Unnamed route</p?></button>
</template>

<route-choice id="trail" exclusive="route">
  <r! for="name">Take the trail</r!>
</route-choice>
<route-choice id="river" exclusive="route">
  <r! for="name">Follow the river</r!>
</route-choice>
```

Selecting the river after the trail is selected swaps the two selections in one change. A frozen or force-selected peer can stay selected. Use semicolons for multiple groups, as in `exclusive="route; departure"`. A group can have a condition such as `exclusive="route: !selected('take-both')"`. A condition controls whether that instance participates in the group at the time of a new selection. It takes effect on both sides of the selection, and changing it alone leaves existing selections as they are. Names can include spaces, hyphens and reserved class names. Quote names containing colons, semicolons or quotes, or to preserve surrounding whitespace or an empty name.

If exclusive choices also spend from a budget, test switching at the cap. WIC checks the prospective total before deselecting a peer, so that check still includes the peer's contribution.

## Read counters and states in expressions

- Read a counter by its unquoted label, as in `weight` or `travel_budget`. Counter labels follow JavaScript identifier character rules and reserve the state function names, `round`, `floor`, `ceil`, `true`, and `false`. A counter reads as zero until something contributes to it.
- Read a tally with brackets, as in `hits[3]` for the count of threes or `hits[rolled_gold]` for the count of the number stored in `rolled_gold`. The expression inside the brackets must return a number. A bare `hits` reads the separate counter of that name. A lookup with no occurrences reads as zero.
- Expressions accept decimal numbers, including fractions and scientific notation. You can separate digits with underscores, as in `1_000`.
- Configure thresholds with arithmetic, comparisons, boolean logic, or a conditional such as `gold >= 2 ? 'Ready' : 'Need gold'`. WIC accepts `+`, `-`, `*`, `/`, `%`, and `**` or `^` for powers. It supports `==`, `!=`, `===`, `!==`, and the order comparisons. `=` is an alias for `==`, `&` for `&&`, and `|` for `||`. Use `!` to negate a condition. Expressions can use numbers, booleans, strings, parentheses, and WIC's functions.
- Read a choice's state with `selected('rope')`, `selectable('rope')`, `locked('rope')`, `forceSelected('rope')`, `frozen('rope')`, or `hidden('rope')`. Cloners, cloner removers, increments, decrements, `wic-roll` and `wic-reroll` elements provide `locked()` and `frozen()`. Pickers provide `frozen()`. Give elements you refer to explicit IDs. A missing target or unsupported state makes the expression invalid when the call runs. Use the ID alone for a state or `for` reference. Use CSS syntax such as `#gear > .gear-option` for `selector` and `location`.
- Put expressions in quoted HTML attributes. For example, `selectable="selected('rope') &amp;&amp; weight &lt;= 3"` requires Rope as well as room in the bag. Use `&lt;` for `<` and `&amp;` for `&` in markup.
- Use `round(value, places)`, `floor(value, places)`, or `ceil(value, places)` for rounding. The optional precision is a nonnegative integer and defaults to zero. For example, `round(gold / 3, 2)` rounds to two decimal places.

### Contribute, display, and style

Write contributions as `label += expression`. For example, `contributions="gold += -2; weight += 1 + bonus"` spends gold and adds weight while the instance is selected. This includes instances selected by `force-select` while their `selectable` state is false. Each element's final amount for a counter must be finite and have a magnitude at most `Number.MAX_SAFE_INTEGER / 2`. WIC logs an invalid amount and uses zero, including when checking a prospective selection. The sum of several contributions can exceed the individual limit. Amounts can change with the game state while the choice stays selected. Outside the prospective check in `selectable`, expressions see the current totals.

Use `<wic-show expression="gold"></wic-show>` to display the current result of an expression as plain text. For example, `expression="selected('rope') ? 'Packed' : 'Available'"` updates the displayed label when the rope selection changes. Put surrounding labels and markup outside the element, since WIC replaces all its contents.

Use `<wic-show for="die"></wic-show>` to display a value directly from a provided element. Give the target an ID and use that saved ID in `for`. A `wic-roll` supplies its last considered result, a `wic-reroll` its own considered skip count, an increment its current count, and a cloner its retained clone count including detached clones. This example displays each result and animates even when successive rolls produce the same number.

```html
<style>
  .die-result { display: inline-block; animation: pop 300ms ease-out paused forwards; }
  @keyframes pop { 50% { transform: scale(1.4); } }
</style>
<wic-roll id="die" min="1" max="6">Roll</wic-roll>
<p>Result <wic-show for="die" class="die-result" animate></wic-show></p>
```

The `wic-show` starts empty. If the first two rolls both produce a four, WIC displays and animates `4` twice because the `wic-roll` generated a new result each time. A `wic-show` paired with a `wic-reroll`, increment or cloner updates when its target's count changes.

Use a nonblank `for` for a pairing or an expression for a calculated value. With a nonblank `for`, WIC resolves the pairing once during initialization, removes any local `expression` even with `keep-configurations` active and keeps its saved string available to copies. With `for` absent or blank, `expression` is required. A missing, blank, or invalid required expression or failed or removed pairing clears the text and adds `.error`. A valid result, including an empty string, clears that class. The target's own error class does not propagate to the `wic-show`. A `wic-roll` with no considered results causes no display error.

To animate an assignment, add bare `animate` and define CSS animations on the `wic-show` with `animation-play-state: paused`. WIC starts them from the beginning when it assigns the value, including while a previous animation is playing. The initial value is silent, as is restarting reactive evaluation with the same result. Without `animate`, playback follows the page's CSS.

When `for` names a `wic-roll`, the last considered result animates only if the element generated it in the same update. If a re-roll or a change to either limit brings back a saved result, WIC stops playback and immediately shows that result without animation. For example, if lowering `limit` brings back a saved `3` while `6` is animating, the previous number becomes `6` and the current number becomes `3`. The next assignment uses `3` as its previous value.

WIC checks the original `wic-show` and each copy in a summary or picker independently, including nested copies. A `wic-show` that is detached or hidden by `display: none` on itself or an ancestor receives the value without animation. For example, a visible picker copy can animate while its original is detached. Revealing or reattaching a `wic-show` does not start or resume playback.

With `animate`, WIC supplies `--wic-previous-text` and `--wic-current-text` as CSS strings, and `--wic-previous-number` and `--wic-current-number` as CSS numbers. Animated assignments and returns to results saved by a `wic-roll` update all four properties. They remain available until the next assignment. If there is no preceding value, both use the current value. Text properties preserve the JavaScript string representation. Number properties preserve finite numbers, use `2147483647` for `Infinity` and `-2147483648` for `-Infinity`, and use `0` for strings, booleans and `NaN`. For example, when an expression changes from `10` to an error and then `14`, WIC plays the transitions from `10` to an empty string and from that empty string to `14`. A designer can use the numeric values in CSS calculations and the text values with `content`.

If CSS draws the number in place of the text in a `wic-show`, make sure the paused state shows the current number. WIC pauses playback at the start when a `wic-roll` returns to a saved result. A browser can also recreate the animation at its first frame after `display: none`. One option is to use `var(--wic-current-number, 0)` as the underlying value for a count starting at zero, with `animation-delay: 1ms` and `animation-fill-mode: forwards`. While paused in the delay, the `wic-show` uses that underlying value even if the first keyframe uses the previous number.

Use `colors="low-stock: gold &lt; 2; ready: selected('rope')"` on an instance, a `wic-show`, or a `wic-increment` to apply CSS classes while their conditions hold. Define the look of those classes in CSS. Quote a class name that contains a colon, semicolon, or quotation mark. WIC reserves `selected`, `unselectable`, `locked`, `forceSelected`, `frozen`, and `error`.

For `contributions`, `exclusive`, and `colors`, semicolons separate list items outside quoted strings. WIC keeps valid items when it encounters a bad item. If the same label occurs more than once, the last valid item wins.

## Reuse rules with a clipboard

An inert `wic-clipboard` stores strings for other elements to copy. Give it an `id` and choose one attribute name for each string, such as `fits` or `supplies`. The following snippet adds a canteen to the gear example and displays its item count.

```html
<wic-clipboard id="bag-rules"
  fits="weight <= 3"
  supplies="1; items += 1"></wic-clipboard>

<gear-choice id="canteen"
  selectable="{bag-rules:fits}"
  contributions="weight += {bag-rules:supplies}; weight += 2">
  <r! for="name">Canteen (2)</r!>
</gear-choice>
<p>Items <wic-show expression="items"></wic-show></p>
```

`{id:attribute}` inserts the saved text at the copy's position without adding parentheses or separators. The canteen's list becomes `weight += 1; items += 1; weight += 2`. Its last valid weight entry wins, so selecting the canteen adds `1` to `items` and `2` to `weight`.

A copy address contains a literal element ID without a leading `#` and an attribute name, separated by exactly one unquoted colon. WIC matches the ID exactly and ignores ASCII case when comparing attribute names. WIC ignores whitespace around either name. Either name can be unquoted or enclosed in single or double quotes. Quote a name containing a colon, brace, semicolon, or quotation mark, as in `{'chapter:2':reward}`. Quoted names preserve interior whitespace and use WIC's [quoted string rules](#supply-values-with-template-arguments). The ID in `{'chapter\u003A2':reward}` includes the literal backslash and differs from `chapter:2`.

WIC recognizes copies only outside quoted strings. For example, `<wic-show expression="'{bag-rules:fits}'"></wic-show>` displays the literal text `{bag-rules:fits}`.

The element using a copy is its **receiver**. A copy can supply a whole configuration or part of one. For example, if `bag-rules` has `cost="gold + bonus"`, then `2 * {bag-rules:cost}` becomes `2 * gold + bonus`. Write `2 * ({bag-rules:cost})` to multiply the sum. The receiving attribute determines whether WIC validates the result as an expression or a list. A present empty source attribute supplies an empty string.

Instances, saved templates, and elements provided by WIC can supply saved configuration strings by ID. For example, `{count-display:expression}` copies the saved expression of a named `wic-show`. For a template or instance, the copy reads the attribute that wins under the usual template defaults and instance overrides. A saved template remains a source even if it unwraps its instances.

In the [weighted gear example](#supply-values-with-template-arguments), both `{weighted-gear:contributions}` and `{weighted-rope:contributions}` supply `weight += item-weight`. The rope's own contribution uses its argument value `2`. A receiving template can declare `item-weight` and use either copy as its `contributions` default. An instance of that template supplying `with="item-weight: 3"` contributes `3` to `weight` when selected.

Saved strings can contain incomplete configurations, dynamic parameters, or more copies. WIC uses the original receiver's scope IDs and index values for the receiver's own text, both names in every copy address, and every copied string. It decodes escapes in quoted names before substituting dynamic parameters. After copying, WIC applies the receiving attribute's arguments, resolves the remaining parameters, then validates the result. Each source remains available as saved even if WIC discards its own local configuration.

An invalid copy address, a missing target or attribute, or a cycle causes a copy failure. WIC reports the source, copy chain, reason, and resolved target when available. It marks the failed position and continues resolving other copies. WIC discards an expression containing a failed copy or, in a list, only the items containing failures. For example, add `bonus="weight += {missing:cost}; items += 1"` to `bag-rules`. An instance with `contributions="{bag-rules:bonus}"` still contributes `1` to `items` when `missing` is absent.

## Reuse sections with dynamic parameters

Use bare `scope` to supply the nearest ancestor's ID through `@`. Write your own separators. The choice below gets ID `camp-west-tent` and counter `camp_west_weight`. WIC uses the exact ID in references, copy addresses, quoted strings, group names and class names. In unquoted expressions, contribution and tally labels and a roll's counter, it replaces each invalid identifier continuation code point with an underscore and prepends an underscore for a leading digit, boolean literal or WIC function name. In scope `123`, `gold@` gives ID `gold123` and counter `gold_123`. An explicit empty ID supplies empty text. An absent ID generates a name such as `gear_choice_1`.

```html
<section id="camp-west" scope>
  <gear-choice id="@-tent" selectable="@_weight <= 3" contributions="@_weight += 2">
    <r! for="name">Tent (2)</r!>
  </gear-choice>
  <p>Camp weight <wic-show expression="@_weight"></wic-show></p>
</section>
```

Use `index="1"` to start numbering descendants at `1`, or leave `index` bare to start at `0`. A `$` in an attribute value reads the nearest enclosing index. A bare `$` advances that index once after WIC prepares the element and its children. On ordinary HTML, `wic-dynamic` opts existing attributes into substitution. List several as in `wic-dynamic="id; for"`.

```html
<div index="1">
  <div $>
    <label for="note$" wic-dynamic="for">First note</label>
    <input id="note$" wic-dynamic="id">
  </div>
  <div id="slot$" wic-dynamic="id" $>
    <label for="note$" wic-dynamic="for">Second note</label>
    <input id="note$" wic-dynamic="id">
  </div>
</div>
```

The first input and its label use `note1`. WIC advances the index after preparing the first wrapper's children, so the second input and its label use `note2`. Each new index scope starts its own sequence. Use `@@` or `$$` to reach the second-nearest scope of that kind, and add another marker for each further level. An element's own attribute values use its ancestors' scopes. WIC logs a missing-scope error and substitutes `__` for a missing scope ID or `0` for a missing index.

Use only decimal digits for an initial index from `0` through `4503599627370495`. WIC trims surrounding whitespace and substitutes the index without leading zeros. A blank value starts at `0`, and an invalid value logs an error and starts at `0`. Template defaults and arguments can supply the value. To start from the current value of an enclosing index on ordinary HTML, use `<div index="$" wic-dynamic="index">`. The two scopes then advance independently.

WIC substitutes parameters in instance and provided-element IDs, expressions, lists, and references such as `selector`, `location`, `template`, and `for`. Give reusable sections distinct scope IDs. For repeated template content, a bare `scope` on the template lets each instance use its own ID for its descendants' scope parameters. WIC assigns an ID when you leave it out.

WIC substitutes arguments in IDs and references during expansion and resolves parameters at traversal. In expressions and lists, WIC resolves copy addresses first, assembles the text, applies arguments and then resolves scope and index runs together. Two adjacent markers can therefore reach the next outer scope even if a copy supplies one of them. Quotes and separators in earlier output affect later occurrences.

To change the markers for the whole page, use the first `wic-settings` in the document at startup. For example, `<wic-settings $="§"></wic-settings>` makes `§` both the index marker and the bare attribute for advancement. Use symbols outside expression, copy, and selector syntax. The braces `{` and `}` are reserved for copy addresses. Blank or invalid settings use their defaults. If one effective marker is equal to or begins with the other, WIC restores both defaults.

## Add quantities or create new entries

### Count repeated actions

Use an increment and a paired decrement when only the quantity needs to change.

```html
<wic-increment id="add-ration" contributions="rations += 1" max="4">
  <button type="button">Add ration</button>
</wic-increment>
<wic-decrement for="add-ration">
  <button type="button">Remove ration</button>
</wic-decrement>
<p>Rations <wic-show expression="rations"></wic-show></p>
```

Each accepted increment click adds one to the count, and each accepted decrement click subtracts one. WIC multiplies each per-click amount by the current count, so adding `gold += -price` charges the current price for every ration. WIC logs an invalid product and contributes zero for that counter until the product is valid again. A nonblank `for` that fails to identify a live increment gives the decrement `.error`.

Use optional reactive `min` and `max` expressions to set inclusive count bounds. Their results must be integers from `-4503599627370495` through `4503599627370495`. Missing, blank, or discarded expressions default to zero for `min` and `4503599627370495` for `max`. The count starts at zero, then WIC adjusts it to the nearest bound whenever it falls outside the applied range while unfrozen. A negative `min` allows a count below zero. Equal bounds hold the count at their shared value and lock both directions.

If a bound's evaluation fails or gives an invalid result, WIC logs an error and uses that bound's last applied value. If the resulting `min` exceeds `max`, WIC logs an error and keeps the last valid pair applied since initialization or reset, using both defaults until a valid pair applies.

The increment locks at its upper bound, and each paired decrement locks at the lower bound. Each control can also use its own reactive `lock` expression to block its clicks while the expression is truthy. It defaults to false. A truthy `freeze` on the increment blocks clicks on both controls, holds the applied bounds and each control's lock and colors, and suspends automatic count adjustments. Paired decrements receive the increment's `colors` classes. Contributions can still update for the held count. When the controls thaw, WIC settles bounds, count, locks, and colors before accepting clicks.

### Clone a template into the page

Use a cloner for a row or card that contains its own HTML and choices. Its `template` target must retain its instance element. This example uses the gear template from the opening page inside a crate template.

```html
<template id="cargo-crate" scope>
  <gear-choice id="@-contents" selectable contributions="cargo += 1">
    <r! for="name">Pack this crate</r!>
  </gear-choice>
</template>

<wic-cloner id="add-crate" template="cargo-crate" location="#crates" limit="3">
  <button type="button">Add crate</button>
</wic-cloner>
<wic-cloner-remover for="add-crate">
  <button type="button">Remove newest crate</button>
</wic-cloner-remover>
<wic-cloner-remover for="add-crate" count="'all'">
  <button type="button">Remove all crates</button>
</wic-cloner-remover>
<div id="crates"></div>
<p>Packed crates <wic-show expression="cargo"></wic-show></p>
```

Each successful cloner click creates one instance of the named template. Use the exact template ID and a CSS `location` selector. The cloner uses the first eligible match and keeps it while it's in the document. An unfrozen click retries the selector if the destination is missing. The default `mode="child"` and `order="after"` append the clone as the last child. With child mode, use `order="before"` for the first child. With `mode="sibling"`, `order` places the clone immediately before or after the location. A truthy `lock` expression or a reached limit locks the cloner and blocks new clones.

A cloner creates its root instance using local argument defaults. To supply values, point the cloner at a template that contains a nested instance with its own [`with` attribute](#supply-values-with-template-arguments).

The remover's `for` is the cloner's ID. Each paired remover locks when its own reactive `lock` expression is truthy or its cloner has no retained clones. The expression defaults to false. WIC evaluates a saved `count` expression once per accepted click. A nonnegative integer removes that many clones, or all retained clones if fewer remain. The string `'all'` clears them. A missing, blank, or discarded `count` defaults to one. Use `order="first"` to remove the oldest clones or the default `last` to remove the newest, using creation order.

Removing a clone withdraws its contributions and those of its contents. A cloner's `limit` counts clone roots in the document. When it falls, WIC removes excess clones newest first. A truthy `freeze` holds the cap and the locks on the cloner and its paired removers. It pauses both click actions and cap reductions until the cloner becomes unfrozen.

A cloner receives `.error` when its destination or template is unusable or a clone attempt fails. A valid selector with zero matches stays saved for a later click. A successful insertion clears an earlier creation or insertion failure. A remover with a missing or invalid pairing receives `.error`, including when WIC removes its cloner. If a saved `count` expression fails or returns an invalid result during play, WIC logs an error, applies `.error`, and skips removal for that click. A later valid result, including zero, clears that error. Reset also clears `count` errors from removers that remain paired.

Limits on cloners and `wic-roll` elements can read game state. A missing, blank, or discarded `limit` starts uncapped. An accepted limit must evaluate to an integer number. Zero or a negative number allows zero. If evaluation fails during play, WIC keeps the previous cap until a valid result arrives. WIC applies `.locked` and `.frozen` to the relevant controls.

### Roll a random result

Use a `wic-roll` to let players roll. The element generates and saves random numbers, can contribute the last considered result to a counter and can count occurrences of each number in tallies. This `wic-roll` considers up to three results while `extraRolls` is zero. Players can re-roll a considered two once by clicking the paired `wic-reroll`. The separate contribution lists track how many results and skips WIC currently considers.

```html
<wic-roll id="coin-roll" counter="rolled_gold" min="1" max="6" limit="3 + extraRolls" reroll-limit="1"
  contributions="roll_count += 1" tallies="hits; recent: 2">
  <button type="button">Roll for gold</button>
</wic-roll>
<wic-reroll for="coin-roll" result="2" contributions="reroll_count += 1"><button type="button">Re-roll a two</button></wic-reroll>
<p>Rolled gold <wic-show expression="rolled_gold"></wic-show></p>
<p>Considered results <wic-show expression="roll_count"></wic-show></p>
<p>Considered skips <wic-show expression="reroll_count"></wic-show></p>
<p>Considered twos <wic-show expression="hits[2]"></wic-show></p>
<p>Twos among the last two <wic-show expression="recent[2]"></wic-show></p>
```

Suppose the draws are `2`, `5`, and `4`. `rolled_gold` shows `4`, `roll_count` shows `3`, `hits[2]` reads `1`, `recent[2]` reads `0`, and the `wic-roll` locks. If other choices lower the limit to two, WIC considers `2` and `5`, the result and count counters show `5` and `2` respectively, and `recent[2]` now reads `1`. Clicking the `wic-reroll` skips the `2` and brings the saved `4` into consideration, so `rolled_gold` shows `4` again, `roll_count` stays at `2`, `reroll_count` becomes `1`, and both tally lookups read `0`. If the history needs another number, WIC generates it.

Supply both bounds. WIC reads each bound with JavaScript's `Number()`, so a present blank bound is zero. Bounds must be finite, have a magnitude at most `Number.MAX_SAFE_INTEGER / 2`, and satisfy `min < max`. By default, integer bounds give each integer in the inclusive range an equal chance. Use bare `float` or a fractional bound for a floating-point draw. A missing or invalid bound adds `.error` and blocks rolling. A `wic-roll` can generate integer or floating-point results without a `counter`, tallies or a paired `wic-show`. An optional nonblank `counter` names one unquoted counter label. WIC logs and discards an invalid label.

WIC skips local validation of `tallies` on `wic-roll` elements that generate floating-point numbers and removes the attribute even with `keep-configurations` active. Another `wic-roll` can still copy the saved string. For example, `tallies="{die:tallies}"` on a `wic-roll` that generates integers prepares the list in that element's scope even if `die` uses `float`.

Add bare `animate` to a `wic-roll` to show temporary numbers on its paired displays and their copies. For example, click Attack and compare the two values.

```html
<wic-roll id="attack" min="1" max="6" counter="damage" animate><button type="button">Attack</button></wic-roll>
<p>Attack <wic-show for="attack"></wic-show></p>
<p>Damage <wic-show expression="damage"></wic-show></p>
```

The attack changes immediately and every 30 ms through 270 ms. Each temporary number differs from the preceding one and uses the roll's bounds and numeric mode. Temporary numbers leave history, generation restrictions and state-change logs alone. At 300 ms the attack and damage show the actual result. Only that assignment can play CSS via `wic-show` with its own `animate`, using the preceding actual value. CSS playback can continue after WIC accepts clicks again.

An ordinary roll, re-roll or change to either limit animates once when it generates the last considered result, even if that number repeats. Saved results return immediately. At least one original paired display must be connected with no `display: none` on itself or an ancestor. Each eligible linked roll animates independently within one shared interval. WIC ignores clicks across the game and pauses expression and freeze evaluation. All participants' counts, contributions, tallies and locks take effect together at the end.

Use bare `unique` on a `wic-roll` that generates integers to draw each number in its range once per pool. The next generation after exhaustion starts a fresh pool. Any generated number consumes its place, including one later skipped or outside the considered limit. Use bare `different` to prevent consecutive generated numbers from being equal, including across pools when both settings are present. For example, a `wic-roll` with `min="1" max="2" different` alternates between one and two. Floating-point mode ignores `unique` and honors `different`.

`limit` caps the number of considered results. `reroll-limit` caps the considered skips shared by all `wic-reroll` elements paired with the `wic-roll`. Both use the reactive integer limit rules described above. WIC saves generated results and skips in generation order and keeps them through changes to either limit. The capped totals of successful rolls and re-rolls determine the minimum saved length. Raising a limit can cause automatic generation if earlier successful clicks require a longer history. A cap of zero or less on `limit` withdraws the `wic-roll`'s counter and tally contributions, including those for `wic-reroll` elements. A `wic-roll` locks when its own `lock` expression is truthy or its considered result count reaches its limit.

Use the `link` list when one roll should also generate results for other `wic-roll` elements. Suppose there are three `wic-roll` elements, A with `link="attack"`, B with `link="attack; damage"`, and C with `link="damage"`. Clicking an eligible A generates one result for A and another for B if B is eligible. Clicking an eligible B generates one result for B and one for each of A and C that is eligible. WIC matches the clicked `wic-roll`'s resolved labels exactly, ignoring surrounding whitespace, and considers each directly linked `wic-roll` once, including those in live clones and detached picker template expansions. A `wic-roll` must have valid required settings and be unfrozen and unlocked to participate. WIC determines all participants before any generation and applies their contributions together. Re-rolling affects only the paired `wic-roll`. Automatic generation affects only the `wic-roll` for which the numbers are generated.

A `wic-reroll`'s required `for` names a `wic-roll` by saved ID. Its optional `result` expression must evaluate to an integer and targets the earliest considered occurrence of that number when clicked. With an empty or absent `result`, the `wic-reroll` targets the last considered result. WIC ignores a click if the requested number is absent from the considered results. An invalid expression or missing pairing applies `.error`. A valid evaluation clears the result error, and WIC keeps `.error` while there is a pairing error. The `wic-reroll` locks when its own `lock` is truthy, the paired `wic-roll` has zero considered results, or the shared `reroll-limit` is reached.

Each `wic-roll` and `wic-reroll` accepts its own `contributions` list using the same syntax and amount validation as an increment. WIC multiplies each `wic-roll` list amount by the considered result count, and each `wic-reroll` list amount by that element's considered skip count. Each list can contribute to the same counter as the last considered result. Invalid amounts or products contribute zero for that evaluation and recover when valid. A zero count withdraws that list's contributions. If a `wic-roll` is the only contributor to its result counter, restoring a saved fractional result restores that exact value and lowering its limit to zero returns the counter to zero.

Tallies use the same label rules as counters. A bare label in `tallies`, such as `hits`, counts every considered occurrence. `recent: 2` counts occurrences among the last two considered results. The optional size is a reactive expression that must return a nonnegative integer. Zero withdraws the `wic-roll`'s occurrences from that tally. An invalid value keeps the last applied size, initially uncapped. The counts aggregate across all `wic-roll` elements contributing to the same tally label.

A truthy `freeze` on the `wic-roll` holds both limits, tally sizes, considered counts and all paired controls' locks and blocks their clicks. If a clone adds a `wic-reroll` to an already frozen `wic-roll`, WIC uses the new `wic-reroll`'s own `lock` expression and the held counts and skip limit to set its initial lock. For example, a new `wic-reroll` with `lock="true"` receives both `.frozen` and `.locked`. A reset targeting just that `wic-reroll` recalculates its lock the same way and holds it again. Other controls keep their held locks. A `wic-reroll`'s `result` validation and the contribution expressions of the `wic-roll` and its paired `wic-reroll` elements continue to update during freeze.

The generation restrictions apply to every actual generation, including automatic generations and re-roll replacements. Reusing a saved result keeps the pool as it was. Resetting or removing a `wic-roll` clears its history and pool and withdraws the result, all its owned contribution lists and its tally counts. Reset also restores uncapped limits and tally sizes before reevaluation. Resetting a `wic-reroll` alone preserves its paired `wic-roll`'s history and contributions, and removing it preserves its recorded skips and live contribution expressions in their original context until its paired `wic-roll` is reset or removed.

## Show choices and fill slots

### Show selections in a summary

Add this after the gear choices.

```html
<wic-summary id="packed" selector="#gear > .gear-option">
  <h2>Packed gear</h2>
</wic-summary>
```

A summary requires a CSS `selector` to find its source instances. A missing or invalid selector gives the summary `.error`. It appends live copies, called mirrors, after its authored content in source document order. It shows a mirror while its original instance is selected. Only the outermost match gets its own mirror if matching instances are nested. A mirror follows the source markup, including WIC-managed additions and removals. WIC ignores clicks inside mirrors.

Mirror roots use the source's ordinary styling without its WIC state classes or source hide state. For styling both originals and mirrors, use classes that match in both locations. The [`wic-show` animation rules](#contribute-display-and-style) apply to mirrors and picker copies. WIC prefixes IDs inside a mirror with its summary ID and `__`, such as `packed__rope`, and adjusts references to copied IDs within the same mirror. WIC reports an ID collision and skips the affected copy.

### Fill slots from existing selections

A picker needs a `selector`, a `template`, or both. A missing source, malformed selector, or unknown source template gives the picker `.error`. A valid source with zero available options can become usable during play. Add a picker anywhere the player should assign one of their selected gear choices.

```html
<wic-picker id="left-hand" selector="#gear > .gear-option">Empty hand</wic-picker>
<wic-picker id="right-hand" selector="#gear > .gear-option">Empty hand</wic-picker>
```

A picker with only a `selector` offers already-selected matching instances on the page. Select Rope, then click Empty hand to open a menu and assign Rope. By default, the other picker omits Rope while that slot holds it. Clicking a filled slot releases its assignment and reopens the menu. Removing the picker also releases its assignment. The source instance's own rules continue to determine its selection and contributions.

### Fill slots by selecting new options

A picker with `template` set to an exact template ID offers choices from an expansion of that template. This source template must retain its instance element. Use a `selector` to include particular instances in the expansion. This example uses the `route-choice` template from the exclusive group example.

```html
<template id="travel-options">
  <route-choice contributions="speed += 2">
    <r! for="name">Take the trail</r!>
  </route-choice>
  <route-choice contributions="speed += 1">
    <r! for="name">Follow the river</r!>
  </route-choice>
</template>
<template id="no-travel-options">
  <p>No routes are available.</p>
</template>

<wic-picker template="travel-options" selector="route-choice" menu-empty="no-travel-options">
  Choose a route
</wic-picker>
<p>Speed <wic-show expression="speed"></wic-show></p>
```

Template-backed pickers normally offer unselected choices that can be selected. Give those choices `selectable` on the instance or its template. In this example, the options inherit it from `route-choice`. Picking the trail selects its source instance and adds `2` to `speed`. Clearing the slot normally attempts to deselect that instance. The instance's selection rules still apply.

A picker supplies no explicit arguments to the instances it creates from `template` or `menu-empty`. To supply values, use a template that contains a nested instance with its own [`with` attribute](#supply-values-with-template-arguments).

- Pickers using the same template ID share the same choices by default. Add bare `independent` for a separate expansion with its own choices and contributions.
- Bare `repeatable` lets a picker offer choices held by other slots using the same instances. A source contributes once even when several slots hold it. When clearing a shared, template-backed `repeatable` slot, WIC keeps the choice selected while another slot holds it.
- The picker's authored content is the empty slot display. An open menu is a direct `wic-picker-options` child. Use `menu-empty` with a template ID to display the result of expanding an instance of that template when the open menu has no available choices.
- Opening a picker closes other menus. Picking an option fills the slot and closes its menu. A truthy `freeze` closes the menu and blocks player clicks. If a source becomes deselected or WIC removes it, affected slots clear and close even while frozen. When WIC removes a filled picker that uses `template`, it attempts to deselect its assigned choice if that instance survives removal.

Use stable IDs and classes for summary and picker selectors. WIC matches existing sources during preparation and considers new instances as WIC creates them. Selection then controls what is shown or offered. Keep summary and picker copies out of their own source paths. If displays would copy one another recursively, WIC reports the cycle and omits the copies that would perpetuate it.

## Reset and check the game in play

Use `wic-reset` on its own to start the whole game over. Give it a CSS `selector` to reset just the matching elements and their descendants.

```html
<wic-reset selector="#gear, #supplies"><button type="button">Reset inventory</button></wic-reset>
<wic-reset><button type="button">Start over</button></wic-reset>
```

Reset inventory finds both sections at click time and resets them together. Each element resets once even if the sections overlap. Choices elsewhere keep their contributions unless the game's rules change them. For example, spending fewer points on gear can unlock a choice elsewhere on the page.

WIC saves the selector during setup and ignores summary mirrors and picker copies when finding matches. A bare, empty or whitespace-only `selector` resets the whole game. A malformed selector produces a configuration error and disables that reset. A valid selector with no matches does nothing on that click.

Include the `wic-cloner` to remove all its clones, even ones placed elsewhere. To reset a clone in place, include the clone and leave its cloner outside the reset. Resetting a picker clears its slot and closes its menu. A bounded reset follows the usual rules for deselecting the picked option. A global reset also resets all retained source instances.

WIC clears player selections and histories of `wic-roll` elements, including recorded skips and cumulative click totals, on the elements being reset, then reevaluates their saved rules. A paired `wic-reroll`'s history belongs to its `wic-roll`, so include the `wic-roll` in the reset to clear that history. Each affected increment returns to zero and its default bounds before reevaluation, so a positive minimum can raise its count again. A force-selected choice and its contributions can reappear. Automatic IDs and surviving index scopes continue their sequences. Player progress lives in the current page. Reloading starts a fresh game.

For a page under development, put `<wic-debug keep-configurations state-change></wic-debug>` in the body. WIC reads the first debug element at startup. Each flag is enabled by a bare or blank value or by `true`, `t`, or `1`.

`keep-configurations` shows saved strings on templates and clipboards, including argument names, dynamic parameters, and copy addresses. On receivers it shows final accepted configurations after copies, substitutions, validation, and list precedence. WIC removes the attribute when it discards an entire expression and keeps the valid items when it discards part of a list. With the flag off, WIC removes processed configuration attributes, template elements, and clipboards from the page.

`state-change` logs instance states, applied limits on `wic-roll` elements and increment bounds, active contributions from both, every generation by a `wic-roll` including repeated numbers and automatic draws, and changes to an increment's count, lock, and freeze. Each log includes the source element so you can inspect it in the browser console.

Read configuration errors in the browser console. They identify the source element and, where applicable, the original attribute and the rejected value. Edit the source HTML and reload to try a changed rule. WIC uses the settings it read at startup through the rest of play, including reset.

Try every rule in both directions. Select and deselect its choices, change prerequisites while a dependent choice is selected, test the last allowed item, and reset from a populated game. Check that rules settle after each action. A choice that force-selects itself at `gold == 0` while contributing `gold += 1`, for example, can repeatedly select and deselect itself.

## Publish as a single file

Publish your game’s original HTML with its WIC bundle, styles, and assets in the same document. Players can save the published page as an `.html` file and open it in their browser to start a fresh game offline.

Start with the original game HTML, including its templates and WIC attributes. Save it as a file such as `game.html`.

1. Resize and compress images before embedding them (recommended tool: [Squoosh](https://squoosh.app/)). Base64 encoding adds about a third to each asset’s size in the HTML file, so reducing image size first keeps the download smaller.
2. Convert required images, fonts, and other assets to `data:` URLs (recommended tool: [Base64.Guru File to Base64](https://base64.guru/converter/encode/file)). Choose **Data URI** in a file-to-Base64 converter and copy the whole URL. Check that the media type matches the file, such as `image/jpeg` for JPEG or `font/woff2` for WOFF2. Use these URLs in HTML and CSS, including in `srcset`, CSS `url(...)`, and templates.
3. Combine linked and imported CSS in its original order and preserve conditions such as media queries. Minify the CSS (recommended tool: [Toptal CSS Minifier](https://www.toptal.com/developers/cssminifier)) and place it in `<style>` in `<head>` in place of the links and imports.
4. Paste the contents of the distributed `wic.min.js` bundle into a plain `<script>` in `<head>`, replacing any external WIC script tag. If you build WIC from a checkout, use `dist/wic.min.js`. Include any other scripts the game needs in the document too.

Replace the sample `data:` URLs below with the complete URLs for your images and fonts. To keep the download small, embed each repeated image only once where possible. Put a shared `<img>` in a WIC template so each instance receives it. For a repeated background, define `background-image` in one CSS class and apply the class wherever the background is used. The CSS is expanded here for readability.

```html
<!-- In <head> -->
<script>
  /* Paste the contents of wic.min.js here. */
</script>
<style>
  @font-face {
    font-family: "Game";
    src: url("data:font/woff2;base64,FONT_DATA") format("woff2");
  }
  body { font-family: "Game", sans-serif; }
  .scene { background-image: url("data:image/webp;base64,BACKGROUND_DATA"); }
</style>

<!-- In the body or in a template -->
<img src="data:image/png;base64,IMAGE_DATA" alt="A path through the woods">
```

Open the packaged file by itself from disk with the network disabled. Check that fonts and images appear, including those used by choices or clones created during play, and that the player can make choices and restart.

### Tell players how to save the page

Publish the self-contained document as the game page itself. Give players these steps for saving the original HTML.

1. Open the game and use your browser’s **Save Page As** command. On desktop, the shortcut is often <kbd>Ctrl</kbd>+<kbd>S</kbd> or <kbd>Command</kbd>+<kbd>S</kbd>.
2. Choose the format that saves the original HTML, such as **HTML Only** or **Page Source**. The original HTML includes the templates and WIC attributes needed to start a fresh game.
3. Open the saved `.html` file in your browser to play offline.

If you have a link to the game page, you can also use your browser’s **Save Link As** command to save the same HTML directly.
