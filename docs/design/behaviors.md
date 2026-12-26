This file is the behavioral specification to implement the project.
It defines required and permitted behavior, including behavior necessarily implied by those definitions. Other behavior is unsupported.
It is not meant to enumerate the consequences of its definitions.

The definitions are written as how each feature should behave, not how they should be implemented.
They should be written as they are specified, independently of how their design has evolved.

# Runtime

WIC is distributed as a JavaScript bundle that reads designer-authored HTML and applies the game's configuration. Designers control the presentation and need no package manager or application JavaScript. The bundle exports no API.

This project is structured as a npm project. Vite is used to compile and produce the distributed code. Vite library entry is `src/index.ts`; the output is a minified IIFE at `dist/wic.min.js` that bundles Solid 2.

Solidjs v2 is used as the reactivity framework as it provides a reactivity graph based on signals used inside callbacks that are run when the signals, being read inside them, change in value.
WIC builds its strict expression parser on the jsep parser provided by [jse-eval](https://www.npmjs.com/package/jse-eval). The package’s `evaluate()` applies operations to a saved expression tree using the receiver’s game-state context.

WIC’s minimum supported Google Chrome version is 132, released in January 2025. All required WIC behavior must work in that version without experimental browser flags.
WIC uses the latest available versions of its dependencies compatible with the framework and browser requirements defined here, including Solid 2 and support for Chrome 132.

WIC begins initial setup as soon as the bundle can run and the HTML parser has finished. Deferred scripts and resources may still be pending. Initial setup reads the markup present when it starts, including any markup other scripts have already inserted.

Designers can opt into holding the first paint through initialization by placing a plain `<script>` in `<head>`, either with the bundle inline or with `src="wic.min.js"`. An external script in `<head>` that uses `async` or `defer` also needs `blocking="render"` so the browser holds rendering until the bundle can run.

When the bundle runs in one of these forms, WIC temporarily hides the document element until initial expansion, game-state settling, and click registration finish. WIC restores the authored visibility when initialization finishes or throws. Place the script at the end of `<body>` to allow the page to appear during initialization.

Vite serves the root [index.html](../playground/index.html) as an exercise page and builds the library. That HTML is designer markup for exercising WIC, not consumer application code. Dependency and generated-file conventions belong to the [development guide](development.md#tooling-and-code-conventions).

# Bare attributes

For a WIC configuration attribute defined as bare, presence supplies the setting. WIC logs a warning for a nonempty value, reports the original value in the warning, and discards that value. With [`keep-configurations`](#keep-configurations) active, WIC keeps the attribute present with an empty value. Otherwise, WIC removes the attribute during preparation.

For example, when WIC finds `<section id="red" scope="blue">`, it logs a warning and uses `red` as the [scope ID](#scope-parameters). With `keep-configurations` active, WIC retains the bare `scope` attribute. HTML serialization represents that empty value as `scope=""`.

# Optional attributes

WIC accepts bare, empty, and whitespace-only values on optional configuration attributes without an error. An empty value supplies an empty list or uses the setting's default where applicable. A present empty attribute on an instance overrides the matching template default. With [`keep-configurations`](#keep-configurations) active, WIC retains the accepted empty attribute.

For example, `<my-choice colors></my-choice>` and `<my-choice colors=""></my-choice>` both replace the template's `colors` setting with an empty list.

# Quoted strings

WIC uses the same quoting rules for string literals in [expressions](#expressions), [template argument](#template-arguments) names and values, [exclusive group names](#exclusive), [color class names](#colors) and the fields of [copy addresses](#copy-addresses).

Enclose a string in matching single or double quotes. WIC removes the surrounding quotes and preserves the whitespace inside them. Within the string, WIC reads escapes from left to right. Only `\'`, `\"` and `\\` have special meanings. They produce a single quote, a double quote and a backslash, respectively. Every other backslash sequence stays literal, including the backslash.

For example, `'It\'s blue'` yields `It's blue`, `'C:\temp\\'` yields `C:\temp\` and `'\xZZ'` yields the four characters `\xZZ`. A quote escaped inside a string does not close it. Separators inside a quoted string belong to the string.

# Template expansion

Designers define reusable markup and [attribute defaults](#template-attribute-defaults) in a `<template>` element whose `id` is the tag name of its instances. Template IDs should avoid the `wic-` prefix reserved for [provided elements](#provided-elements). By default, WIC replaces the instance's children with the expanded template content. The instance can supply [replacements](#placeholder-replacement) for parts of that content or use [`keep-content`](#keep-content) to keep its own children. In either case, `with` supplies [arguments](#template-arguments) for the template's attributes.

WIC discovers template definitions once before initial expansion, using `document.querySelectorAll('template[id]')` and saving the results in one document-level lookup. Definitions may be nested inside ordinary document elements, including replacement markup, but must be reachable by that query. The query does not enter native template content, and expansion does not trigger further definition discovery. WIC matches the saved IDs to browser-normalized instance tag names; declaration order does not affect recognition.

At discovery, WIC saves each template's ID, attributes, and unexpanded content. It then removes the template element from the document unless [`keep-configurations`](#keep-configurations) is active. With that setting active, WIC retains the element for inspection. Initial expansion, runtime cloning, and [configuration copies](#copy-sources-and-receiver-scope) use the saved definition. Placeholder replacement, argument substitution, and [dynamic parameter](#dynamic-parameters) substitution leave that definition unchanged.

## Preparing expressions and lists

An instance or provided element that uses an expression or [list attribute](#list-attributes) is its **receiver**. A [copy](#copying) written as `{id:attribute}` inserts the saved value of the named attribute into the receiver's text. A template can then substitute its arguments anywhere in the resulting text. In this example, the choice gets its entire `selectable` expression from two strings on a [`wic-clipboard`](#wic-clipboard).

```html
<wic-clipboard id="rules" affordable="@_gold >= {rules:cost}" cost="price + @_fee"></wic-clipboard>
<template id="shop-choice" arguments="price" selectable="{rules:affordable}"></template>
<section id="team-red" scope index>
	<shop-choice with="price: @_cost$"></shop-choice>
</section>
```

Copying `affordable` and then `cost` gives `@_gold >= price + @_fee`. Substituting the `price` argument gives `@_gold >= @_cost$ + @_fee`. The section supplies the [scope ID](#scope-parameters) `team-red` and the [index](#index-parameters) `0`. WIC uses `team_red` in counter labels and validates `team_red_gold >= team_red_cost0 + team_red_fee` as the choice's `selectable` expression.

WIC prepares expressions and lists in this order during each initialization, including when creating clones.

1. Expand templates, apply [attribute precedence](#template-attribute-defaults), and establish IDs, scopes, and indexes. Save each receiver's enclosing scope IDs and index values at its visit. Finish traversal before looking up copies so a target can appear after its receiver.
2. Identify [copy addresses](#copy-addresses) outside quoted strings. Resolve [dynamic parameters](#dynamic-parameters) in both fields of each address using the original receiver's exact scope IDs and saved index values. Leave parameters outside addresses for step 5.
3. Look up each target's saved string and resolve its nested copies in the same way, always using the original receiver's values. Replace each copy with the resulting text or [mark it as failed](#copy-failures).
4. Substitute the [template arguments](#template-arguments) that apply to this attribute throughout the assembled text. Argument names can match across copies and take precedence over the remaining dynamic parameters. Substitution cannot introduce another copy.
5. Match scope and index parameter runs together in the resulting text, including any supplied or default argument values. Consecutive occurrences of the same substitution string form one run even when copies or arguments bring them together. Resolve each run using the original receiver's saved values and the parameter's position in the receiving attribute.
6. Interpret the result according to the receiving attribute. Split [lists](#list-attributes) into items, discard expressions or items with [failed copies](#copy-failures), validate the remaining labels and [expressions](#expressions), and apply list precedence.

## Placeholder replacement

A template uses a placeholder (`<p?>`) to mark where content goes. An instance supplies that content in a replacement (`<r!>`) that is a direct child of the instance. WIC replaces each `<p?>` in the cloned template with a deep copy of the contents of the `<r!>` with the same `for` value.

WIC ignores `<p?>` and `<r!>` elements without a `for` attribute. If several direct `<r!>` children share a `for` value, the last one in DOM order wins. When no replacement matches, WIC removes the placeholder wrapper and promotes its own children as default content. Placeholders with the same `for` value can therefore have different defaults while sharing a single replacement.

Placeholder replacement happens before nested instances are expanded. A parent can therefore forward content by placing one of its placeholders inside a replacement intended for a nested instance.

```html
<template id="my-day">
	<my-choice>
		<r! for="title">
			<p? for="first-title">Rope</p?>
		</r!>
	</my-choice>
</template>

<template id="my-choice">
	<h2><p? for="title">Untitled choice</p?></h2>
</template>

<my-day>
	<r! for="first-title">Tent</r!>
</my-day>
```

`my-day` first replaces `<p? for="first-title">` with `Tent`, preserving the surrounding `<r! for="title">`. The nested `my-choice` then uses that replacement to fill `<p? for="title">`, so the heading reads `Tent`. Alternating placeholder and replacement layers forward content through nested template scopes without an extra scope attribute.

Every placeholder already in a cloned template scope belongs to that template, including one inside a replacement for a nested instance. The nested expansion then establishes the nested scope from the surviving replacement elements.

## `keep-content`

The [bare attribute](#bare-attributes) `keep-content` lets an instance use a template's attribute defaults while keeping its own children. It applies when present on the instance or on any template in its [inheritance chain](#template-specialization). An instance or specialization cannot turn off an inherited `keep-content`.

```html
<template id="gear-choice" arguments="PRICE: 2" selectable="gold >= PRICE">
	<strong><p? for="name">Gear</p?></strong>
</template>

<gear-choice><r! for="name">Rope</r!></gear-choice>
<gear-choice keep-content with="PRICE: 5"><em>Lantern</em></gear-choice>
```

The first instance displays `<strong>Rope</strong>` and receives `selectable="gold >= 2"`. The second keeps its original `<em>Lantern</em>` and receives `selectable="gold >= 5"`.

With `keep-content`, WIC preserves the identity and order of the instance's child nodes. It skips the content of every template in the chain and leaves any `<p?>` and `<r!>` elements in the instance untouched by placeholder replacement. WIC still forwards arguments and applies the usual attribute precedence. This instance's template arguments leave attributes throughout the preserved content unchanged.

An enclosing template still resolves its own placeholders and applies its arguments before the nested instance expands. WIC prepares the preserved descendants normally, including nested instances and provided elements.

An empty instance stays empty even if its template contains markup. This also applies to instances created by a [cloner](#wic-cloner) or [picker](#wic-picker), including a picker's `menu-empty` instance.

## Template arguments

A template declares the strings to substitute and their optional default values in `arguments`. An instance supplies values in `with`. Here the instance supplies a color and uses the template's default price.

```html
<template id="my-choice" arguments="color; price: 10" class="color" colors="shine: color > 0">
	<p? for="name"></p?>
	<wic-show expression="price/(1+color)"></wic-show>
</template>

<my-choice id="first" with="color: red">
	<r! for="name">Option A</r!>
</my-choice>
```

WIC fills the `name` placeholder with `Option A` and applies `class="red"` during expansion. When WIC [prepares expressions and lists](#preparing-expressions-and-lists), it substitutes `red` for `color` and `10` for `price`. The instance's `colors` becomes `shine: red > 0` and the nested `wic-show` receives `10/(1+red)`.

### Declaring and supplying arguments

Only templates declare `arguments`. Each entry is a name alone or a `name: default` pair. Each `with` entry is a `name: value` pair. On an instance, `with` supplies values to its template. On a [specialization](#template-specialization), it supplies missing values to the base template. WIC reports a [configuration error](#errors) and ignores `with` on a template without an inheritance reference.

Both attributes use the following rules.

- Split entries at semicolons outside quoted strings. The first unquoted colon separates a name from its value. Ignore empty entries. A bare, empty or whitespace-only attribute supplies no entries.
- Trim whitespace around each field. A field starting with a quote must be one complete [quoted string](#quoted-strings). Use quotes to preserve surrounding whitespace or include a separator in a field. For example, `arguments="'item:cost': 2"` declares `item:cost` with a default of `2`. Unquoted values remain literal text.
- A name can be any nonempty string. Compare decoded names exactly, including case. The last valid entry for each name wins.
- Report a configuration error and discard an entry if its name is missing or decodes to the empty string, if a quoted field is malformed, or if a `with` entry lacks a colon.

A supplied value wins even when empty. For example, `with="color:"` supplies the empty string. For each missing argument, the declaring template uses its own default or the empty string if it declared none. WIC uses defaults literally without substituting other arguments into them. Missing and undeclared arguments cause no diagnostics. Normal configuration errors still apply to the result.

### Substituting arguments

Each template's declarations apply to the [attribute defaults it supplies](#template-attribute-defaults), the values it forwards to its base through `with` and attribute values in its cloned content, including markup supplied by replacements. An instance's own arguments leave attributes authored on that instance unchanged. A parent template's declarations can apply to those same attributes when the instance occurs in the parent's content.

WIC parses `with` before substitution and substitutes only in the values of the parsed assignments.

```html
<template id="reward-choice" arguments="items" selectable contributions="items">Reward</template>
<template id="reward-pack" arguments="REWARDS">
	<reward-choice with="items: REWARDS"></reward-choice>
</template>

<reward-pack with="REWARDS: 'gold += 2; wood += 1'"></reward-pack>
```

The nested `reward-choice` receives `gold += 2; wood += 1` as the value of `items`. WIC splits the list when it reads `contributions`.

For expressions and [list attributes](#list-attributes), WIC keeps the declarations and values that apply at each expansion and uses them in the same order [after copying](#preparing-expressions-and-lists). WIC completes all argument substitutions before resolving [dynamic parameters](#dynamic-parameters) in the assembled text.

For other attributes, including IDs and values forwarded through `with`, WIC substitutes arguments during expansion after any placeholder replacement. It resolves dynamic parameters when it visits the element that uses the resulting value in a supported attribute.

WIC scans each value from left to right for literal, case-sensitive matches. At each position it uses the longest declared string that starts there, keeping unmatched characters unchanged. After inserting the argument value, WIC resumes after the match in the original text. It never scans inserted text again for arguments during that pass. For example, with `arguments="Name;name;names"` and `with="Name: John; name: Bob; names: name"`, `title="Name, name, names"` becomes `title="John, Bob, name"`.

Substitution leaves element names, attribute names and text nodes unchanged. It never creates or removes attributes, even when a value becomes empty. WIC does not reparse the result as HTML. Designers are responsible for choosing safe values for each attribute. To insert a quoted string literal into an expression, include its quotes in the argument value. For example, `with="COUNT: '\'all\''"` supplies the expression `'all'`.

A [cloner](#wic-cloner) or [picker](#wic-picker) supplies no arguments when it creates an instance, including for a picker's `menu-empty` template. Argument defaults still apply. To supply values, name a template that contains an instance with its own `with` attribute.

## Template specialization

A template can specialize another template by naming its exact saved ID in the `inherit` attribute. The specialization can supply replacements, arguments, and attribute defaults while using the inherited template's markup.

```html
<template id="base-choice">
	<p? for="name"></p?> <p? for="value"></p?>
</template>
<template id="named-choice" inherit="base-choice">
	<r! for="name"><p? for="salutation">Mr.</p?> <p? for="given-name"></p?></r!>
</template>

<named-choice>
	<r! for="given-name">Bob</r!>
	<r! for="value">10</r!>
</named-choice>
```

`named-choice` fills `given-name` with `Bob` and uses the default `Mr.` for `salutation`. It passes `Mr. Bob` for `name` and the instance's `10` for `value` to `base-choice`. The instance displays `Mr. Bob 10`. If the instance supplies `<r! for="name">Bob</r!>` instead of `given-name`, its replacement takes precedence over the specialization's `name` replacement and the instance displays `Bob 10`.

WIC resolves inheritance references after discovering all templates, so the specialization can appear before the template it inherits. A bare, empty, or whitespace-only `inherit` supplies no inheritance reference. WIC logs a [configuration error](#errors) on the template declaration's `inherit` attribute for an unknown saved template ID or a cycle through inheritance references.

WIC discards the saved definition of every template with an invalid inheritance chain. Its instances stay unexpanded. A [copy](#copying) targeting the discarded template fails as a missing target.

The instance supplies the initial arguments through `with` and, unless [`keep-content`](#keep-content) applies, replacements through its direct `<r!>` children. For each argument name and each replacement's `for` value, the instance has first priority, followed by specializations in order from the instance's template toward the base. An empty argument value or replacement counts as supplied.

Starting with the instance's template, WIC performs these steps at each template in the inheritance chain.

1. Unless `keep-content` applies, resolve placeholders in a copy of this template's saved content using the incoming replacements.
2. Resolve this template's [declared arguments](#template-arguments) from incoming values and local defaults. Apply them to the attribute defaults it supplies, any cloned content and the values in its own `with`. Keep the values that apply to expressions and lists at this step.
3. If the template names a base, pass the arguments received from the instance or nearer specializations to that base. Use this template's `with` assignments for missing names. Argument defaults are local to the declaring template unless it explicitly passes them through `with`.
4. If the template names a base and `keep-content` is inactive, also pass the incoming replacements to the base. For each missing `for` value, use the last surviving direct `<r!>` child with that value in this template's cloned content.

The final template supplies the expanded content unless `keep-content` applies. In either case, the chain counts as one [template invocation](#template-nesting-limit), and any nested instances expand afterward.

For example, a specialization can pass a discounted price to its base while keeping each instance's own content.

```html
<template id="base-offer" arguments="PRICE: 10" selectable="gold >= PRICE"></template>
<template id="half-price" inherit="base-offer" keep-content
          arguments="FULL_PRICE: 4" with="PRICE: FULL_PRICE / 2"></template>

<half-price>Rope</half-price>
<half-price with="FULL_PRICE: 6">Tent</half-price>
<half-price with="PRICE: 5">Torch</half-price>
```

For Rope, `half-price` uses its local `FULL_PRICE` default of `4` and passes `4 / 2` as `PRICE` to `base-offer`. For Tent, it uses the supplied `FULL_PRICE` of `6` and passes `6 / 2`. Torch supplies `PRICE` directly, so `base-offer` receives `5` and supplies `selectable="gold >= 5"`.

## Unwrapping instances

By default, WIC retains the instance element. If the instance's template declares or inherits the [bare `unwrap` attribute](#bare-attributes), WIC replaces the instance element with its child nodes in their original order at the same position. [`keep-content`](#keep-content) determines which children WIC promotes. With both settings active, WIC promotes the instance's original children.

```html
<template id="base-label" unwrap><strong><p? for="text">Unnamed</p?></strong></template>
<template id="named-label" inherit="base-label"></template>

<p><named-label id="rope"><r! for="text">Rope</r!></named-label></p>
```

The `named-label` instance supplies `Rope` for `text`. Its template inherits `unwrap`, so the result is `<p><strong>Rope</strong></p>`.

WIC determines `unwrap` from the saved template chain and uses the instance's `keep-content` and `with` settings during expansion. It skips applying template attribute defaults to the removed instance and ignores its other attributes. Promoted descendants keep the arguments that apply to their expressions and lists. The template invocation remains active until expansion of the promoted descendants finishes.

A [copy](#copying) targeting the removed instance's ID fails as a missing target. Unwrapping leaves the [saved template](#copy-sources-and-receiver-scope) available for copies.

## Template attribute defaults

The template settings `id`, `inherit`, `unwrap`, `keep-content`, `arguments` and `with` never supply instance attribute defaults. Of these settings, only the values assigned in `with` receive argument substitutions.

WIC determines each template default separately. It starts with the template named by the instance or [copy address](#copy-sources-and-receiver-scope) and follows the inheritance chain. The first template that declares the attribute supplies its effective definition. On an instance that retains its element, an attribute authored on the instance takes precedence over the corresponding default. Precedence applies to the whole attribute, even when its value is empty as authored or becomes empty through substitution.

WIC saves each expression or list default as authored. Discovery leaves its syntax unchecked. The receiver can use copies and arguments to supply any part of the configuration before WIC [validates the result](#preparing-expressions-and-lists).

For example, if a template declares `arguments="items: 'gold += 2; wood += 1'"` and `contributions="items"`, an instance can override the argument with `with="items: wood += 3"`. An instance with its own `contributions` attribute uses that attribute regardless of the value of `items`.

If validation rejects the winning value, WIC keeps the saved string available for copying and does not fall back to a lower-priority default. WIC saves whether the instance has a `selectable` attribute after applying template defaults and before validating or removing configuration attributes. This determines [click eligibility](#clicks) and the [selectable default](#instance-states) for the instance's lifetime.

An instance without an `id` attribute receives an [automatic ID](#automatic-id) when it establishes a [scope](#scope-parameters) or has reactive behavior. A [static instance](#instance-states) without `scope` has an ID only if the designer supplies one.

## Template nesting limit

In order to prevent infinite expansions, WIC limits the current expansion path to 100 active template invocations in total, shared by all saved templates and counting the first instance as 1. This is because predicting whether an expansion would be infinite is too complex.
An invocation remains active until expansion of its descendants finishes. The limit applies to direct and indirect nesting, including instances introduced through supplied replacement content. Ordinary HTML containers do not count toward the limit.
If starting an invocation would exceed this limit, WIC logs an error stating that the template nesting limit was exceeded. Its source is the element of the 100th active invocation, regardless of its template; the error also contains the saved template ID of the refused 101st invocation. The refused invocation remains unexpanded and unregistered. The limit applies even when the expansion would otherwise finish.
Expansions already started are retained. Completed sibling branches do not consume each other's allowance, and later independent expansions, including runtime cloning, are checked against their own active paths. Exceeding the limit does not invalidate saved definitions.

WIC relies on the invocation limit for cycles through nested instances. Only invocations reached during expansion count toward the limit. Unused definitions, nested native template content and defaults discarded by replacement lie outside that expansion path.

# Expressions

Several configurations expect expressions to return a boolean, numeric or string value. WIC expressions use JavaScript expression syntax with WIC's [quoted string rules](#quoted-strings) and the identifier, operator and function rules defined below. Expressions can use numbers, the boolean literals `true` and `false`, strings, and the following forms.

1. The functions `selectable`, `locked`, `forceSelected`, `hidden`, `frozen`, and `selected` read the corresponding state of an element by saved ID, as in `selectable("my-day1")`. An element is a valid target whenever its behavior provides the requested state. An inert [`wic-clipboard`](#wic-clipboard) supplies reusable definitions only, so state functions reject it as a target.
2. Counter labels can be used as variables inside expressions and supply their current counter values. The state function names and `round`, `ceil`, and `floor` are reserved.
3. `label[expression]` reads the [tally](#tallies) for the number given by the expression. For example, `hits[3]` reads the count of threes and `hits[lastRoll]` reads the count of the number in the `lastRoll` counter. A bare `hits` reads the `hits` counter, unrelated to any tally.

Numeric literals use decimal notation, including fractions and scientific notation. Optional digit separators (`_`) may appear between digits in the integer, fractional or exponent part according to JavaScript's decimal literal rules. For example, `1_000` represents `1000`.

Designers can use [`{id:attribute}`](#copying) to supply any part of an expression. WIC resolves copies before parsing the expression.

A WIC identifier follows JavaScript's `IdentifierName` character rules, without JavaScript reserved-word filtering. Identifier characters must be written directly; Unicode escape sequences are not supported. The names `true` and `false` are reserved WIC boolean literals and cannot be identifiers. The names `null` and `this` are ordinary counter labels in expressions and do not represent JavaScript's null value or this binding.

A state function evaluates its target ID argument and converts the result using JavaScript `String(value)` before target lookup. It returns the requested state's current value. An instance state that cannot change uses its [default value](#instance-states), even when other states on the same instance are reactive. For example, `locked("choice")` reads the default `false` on a click-selectable instance with no `lock` expression, even as its `selected` state changes.

WIC checks the target whenever the function is evaluated. If the target is missing or does not provide the requested state, WIC logs the function, its resolved target ID, and the reason for failure. The containing expression is invalid for that evaluation, and the configuration applies its defined invalid-expression behavior.

An empty optional expression uses the setting's default. After [copying and substitution](#preparing-expressions-and-lists), WIC discards any expression containing a [failed copy](#copy-failures) before parsing it. WIC strictly parses the complete text of each remaining required or nonempty expression once and saves each accepted tree for evaluation against the receiver's game-state context.

jse-eval comes with several operators that WIC doesn't need. These are turned off:
- binary: `&`, `|`, `^`, `??`, `<<`, `>>`, `>>>`
- unary: `~`
- literal: `null`

That is how to remove syntax to jse-eval:
```javascript
import { jsep, addBinaryOp } from 'jse-eval'

for (const operator of ['&', '|', '^', '??', '<<', '>>', '>>>']) {
  jsep.removeBinaryOp(operator)
}
jsep.removeUnaryOp('~')
jsep.removeLiteral('null')
````
Designers can use either `**` or `^` for exponentiation. WIC registers `|`, `&`, and `=` as aliases for `||`, `&&`, and `==` after removing the overlapping operators above. WIC normalizes these aliases in the parsed expression tree before evaluation.
```javascript
import { jsep, addBinaryOp } from 'jse-eval'
addBinaryOp('**', 11, true, (a, b) => a ** b)
addBinaryOp('^', 11, true, (a, b) => a ** b)
jsep.addBinaryOp('|', 1)
jsep.addBinaryOp('&', 2)
jsep.addBinaryOp('=', 6)
```

WIC checks every node in the parsed tree and accepts only the following forms.

1. A `Literal`, `Identifier`, `BinaryExpression`, `UnaryExpression` or `ConditionalExpression`.
2. A `CallExpression` whose callee is an `Identifier` named `selected`, `selectable`, `locked`, `forceSelected`, `frozen`, `hidden`, `round`, `floor` or `ceil`. The rounding functions require one or two arguments.
3. A `MemberExpression` only in the tally lookup form `label[expression]`, with a single tally label as the identifier and a WIC expression inside the brackets.

WIC discards the whole expression if parsing or tree validation fails. A function or tally lookup that fails during evaluation invalidates the containing expression for that evaluation. WIC logs the source element, attribute, complete expression including its list item when applicable, and the reason for failure, identifying any rejected node.

# Rounding divisions

3 rounding functions are provided in the root context for expressions. They receive 2 arguments, the number to be rounded and an optional integer, greater then or equal to zero, defaulting to zero, for the decimal precision where rounding happens:
- `round(number, precision)`
- `floor(number, precision)`
- `ceil(number, precision)`

For precision d, each rounding function multiplies the number by 10 ** d, applies the corresponding JavaScript function (Math.round, Math.floor, or Math.ceil), and divides the result by 10 ** d. JavaScript floating-point effects are preserved.
Invalid arguments invalidates the expression they are in.

# Counters

Counters are numeric values that expressions can read by label. Each counter sums the active contributions to its label from [selected instances](#contributions), [increments](#wic-increment), and [`wic-roll` elements and their paired `wic-reroll` elements](#wic-roll-and-wic-reroll-contributions).

The final amount of each individual contribution must be a finite number from `-Number.MAX_SAFE_INTEGER / 2` through `Number.MAX_SAFE_INTEGER / 2`, inclusive. WIC logs an error for an invalid amount and treats that contribution as zero for the current evaluation. Counter totals can exceed the limit for an individual contribution.

To let reactive expressions reevaluate when a counter value changes, the counter values are implemented using solid signals and the expressions context receives the signals getter functions. A signal is read by calling its getter function but a counter is read as a variable. This difference can be resolved by passing, as an expression context, an object where each signal is a property defined using JavaScript `Object.defineProperty()` `get` attribute that becomes the signal getter function so that function will be called when that property is looked up.

Because designers don't have to declare a counter creation, any contribution to a counter creates it, with default value being the first contribution if it doesn't already exists. Access to a counter never contributed to returns zero without creating it.
When the value of a counter overflows, an error is logged and the counter is allowed to hold value `infinity` or `-infinity`.

# Tallies

A tally counts occurrences of each number across the [`wic-roll` elements](#wic-roll) contributing to its label. Tally labels follow the [counter label rules](#contributions). A [tally lookup](#expressions) returns zero when the requested number has no occurrences. A nonnumeric value inside the brackets makes the lookup invalid.

For a `wic-roll` that generates integers, the `tallies` attribute is a [list](#list-attributes) of entries of the form `label` or `label: expression`. Each entry determines how many of that element's most recent [considered results](#considered-results-and-skips) contribute to the tally. For example, `tallies="history; current: 1; recent: 2 + bonus"` counts all considered results in `history`, the last one in `current` and up to the last `2 + bonus` in `recent`.

A label alone has no size limit. A colon requires a nonempty expression. WIC applies each size reactively while the `wic-roll` is unfrozen. The result must be a nonnegative integer. A size of zero withdraws the element's contribution to that tally. If evaluation fails or the size is invalid, WIC logs the error and keeps the last applied size, initially uncapped.

# Instance attributes

For [copying](#copying), WIC saves the value of each expression or list attribute after applying [template defaults](#template-attribute-defaults) and before resolving copies or substituting dynamic parameters and template arguments. WIC separately saves the configurations it accepts for instance behavior and reset. It removes the configuration attributes from the HTML unless [`keep-configurations`](#keep-configurations) is active.

## List attributes

After [copies and substitutions](#preparing-expressions-and-lists), WIC splits the resulting text at semicolons outside quoted strings. It checks each item against the receiving attribute's list format and discards invalid items individually. The last valid occurrence of each resolved label wins, whether written locally or brought in by a copy. Only the winning value per label is specified. The relative order of different winning labels is unspecified.

WIC accepts a bare list attribute or one containing only whitespace or semicolons as an empty list. WIC ignores empty segments between items.
If a quoted string is not closed before the end of the attribute value, the current list item—including all remaining text—is invalid and discarded, and an error is logged. Semicolons within that unterminated string are not list separators. Previously completed valid list items are preserved.

### Contributions

An instance's `contributions` attribute lists the amounts it adds to labeled counters while selected.
One item in the list is defined by a counter label followed by `+=` and then followed by an expression that should always resolve to a number to contribute to the sum total of that label it is paired with.
A counter label must be a WIC identifier and must not match any WIC function name listed under [Expressions](#expressions).
If the expression has been discarded, the contribution is discarded.
WIC checks the amount from an instance's expression against the [counter contribution limit](#counters), including when it evaluates the amount for an unselected instance's `selectable` expression. If expression evaluation is invalid, WIC also treats the amount as zero and logs an error. The diagnostic identifies the source element, attribute, contribution label, and resolved value when available. When the expression yields a valid amount again, WIC uses it according to the instance's current selection state.
When the amount to contribute changes while the instance remains selected, WIC replaces its previous contribution to the counter.

Example:
```html
<my-day contributions="gold += -2; wood += 4 + bonus; {my-day2:contributions}; hoursWorked += tired ? 2 : 4"></my-day>
```

### Exclusive

The `exclusive` attribute lists the mutually exclusive groups in which an instance participates. Each item gives a group name, optionally followed by a colon and a condition. The first unquoted colon separates the name from the condition.

Group names follow the same quoting rules as [color class names](#colors). An unquoted name can be any nonempty text after trimming surrounding whitespace, except that names containing a colon, semicolon or quotation mark require a [quoted string](#quoted-strings). For example, `left-hand` and `team red` are valid unquoted names. Quoting also preserves surrounding whitespace and permits an empty name. Names reserved for color classes are available as group names.

WIC compares decoded names, so `hand`, `"hand"` and `'hand'` identify the same group. The literal name `"\u0068and"` identifies a different group.

An instance participates in a group while its condition is truthy, or always if the condition is omitted. An invalid condition evaluates as false. If WIC discards the condition, it discards the group entry.

When the instance becomes selected, all other instances, belonging to each mutual exclusive group in the list, are to become deselected, but it happens in a lower precedence to their own `force-selected` and `freeze` behaviors. First the other instances are attempted to become deselected, deselecting them if possible, then this instance becomes selected, in order to try to maintain a maximum of only 1 choice currently selected, because deselection has to consider higher precedence behavior states of each instance in the group.
Each deselection and the selection should happen inside the same solid2 callback, so the game signal changes are all seen at once, instead of a sequence of changes.

Example:
```html
<my-tool exclusive="right_hand; weapon : a > 2; tool : b == 4 && cd+2 < 5; {my-week1:exclusive}"></my-tool>
```

### Colors

The list of colors is defined in attributed `colors`.
Each item is a class name, followed by `:` and then followed by an expression. Write class names containing `:`, `;` or quotation marks as [quoted strings](#quoted-strings). The first unquoted `:` separates the name from its expression. Semicolons inside quoted strings do not separate list items.
Each class is applied to the instance when its paired expression resolves to a truthy value and removed when falsy. If the expression has been discarded, the class is discarded from the list. Invalid or discard expressions should be considered false.

WIC reserves the class names `selected`, `unselectable`, `locked`, `forceSelected`, and `frozen` for states and `error` for blocking configuration errors. If a `colors` item names a reserved class, WIC logs a configuration error and skips the item.

## Instance states

Each instance behavior state is configured by an expression defined for an attribute.
The attributes are: `selectable` controlling `selectable` state, `lock` controlling `locked` state, `force-select` controlling `forceSelected` state, `freeze` controlling `frozen` state and `hide` controlling `hidden` state.
Another state is the `selected` state, which is not an attribute and is controlled by the player selecting, or deselecting it, through clicks, and the value of the other states.
If the expression is invalid, discarded, an empty string, the attribute is undefined or attribute value is undefined, the state assumes their default value.

An instance is static when, after template defaults are applied, it has none of the `selectable`, `contributions`, `lock`, `force-select`, `freeze`, `hide`, `exclusive`, or `colors` attributes. WIC makes this determination before validating or removing instance configuration. A static instance uses its default state values directly, without reactive state, effects, or memos.

WIC uses Solid 2 signals, `createEffect()`, and `createMemo()` to evaluate and apply reactive instance behavior. Expressions in those memos and effects establish the dependencies that cause reevaluation.

While an instance `selected` state is true, it receives class `.selected`. Default value is false.

The `selectable` state defaults to true when the instance has a `selectable` attribute after [template defaults](#template-attribute-defaults) are applied and false otherwise. A valid `selectable` expression sets the state to true when its result is truthy and false when its result is falsy.

While `selectable` is true, the player can click the instance to toggle its selection. When `selectable` becomes false, WIC deselects the instance and keeps it deselected while the state remains false. Higher-precedence states still apply.

For example, an instance with `id="choice1" selectable="gold >"` remains eligible for clicks even though WIC discards its incomplete expression. Its selectable default is true, so `selectable("choice1")` returns true unless a higher-precedence state makes it false. Another receiver can still use the saved string. Writing `{choice1:selectable} 5` produces `gold > 5`.

A bare, empty, or whitespace-only `selectable` attribute uses the default of true without a parsing error. A copy supplies the saved string, including an empty string for a bare attribute.

For an unfrozen instance, WIC applies the first matching class in this order. `.forceSelected` matches when `forceSelected` is true. `.locked` matches when `locked` is true. `.unselectable` matches when the instance is [eligible for clicks](#clicks) and its resolved `selectable` state is false.

While `lock` is truthy, WIC sets `locked` to true and `selected` to false. The instance stays deselected and clicks cannot toggle its selection.
While `lock` is falsy, `locked` is false. `lock` defaults to false when absent.

While `force-select` is truthy, WIC sets `forceSelected` to true. When `forceSelected` becomes true, WIC saves the instance's current `selected` value before forcing it to true. The instance stays selected even if `lock` is truthy or `selectable` is falsy. Clicks cannot toggle its selection.
While `force-select` is falsy, WIC sets `forceSelected` to false. When `forceSelected` becomes false, WIC restores the saved `selected` value subject to the current `lock` and `selectable` rules, then discards the saved value. Clicks can toggle selection under the normal rules. The default `forceSelected` state is false when the attribute is absent.

While `freeze` is truthy, `frozen` state should be true, the instance receives class `.frozen`, its `selected`, `locked`, and `forceSelected` states retain their current values and their corresponding `.selected`, `.unselectable`, `.locked`, and `.forceSelected` classes remain unchanged. The `colors` configuration cannot add, remove, or replace its class while frozen. Clicks cannot toggle selection while frozen. `selectable` state should resolve to false.
While `freeze` is falsy, `frozen` state should be false, `.frozen` is removed and state and colors behavior resume using the current game state. Default value is false when attribute is absent.

While `hide` is truthy, the `hidden` state is true. WIC adds the `hidden` attribute and keeps the instance out of the layout even when a stylesheet or inline style sets its `display`.
While `hide` is falsy or absent, the `hidden` state is false. WIC removes the `hidden` attribute and restores the instance's inline `display` when it applied an override.

Selection precedence is `frozen` > `forceSelected` > `locked` > `selectable`. `hidden` is independent from any other state. State expressions are considered true whenever they resolve to a truthy value. During instance initialization, the initial `locked`, `forceSelected`, `selectable`, and `selected` states, and their effects, and `color` classes should be calculated and applied until the initial game state settles before evaluating any `freeze` from any instance. After the required pre-freeze settling phase, freeze expressions participate in normal Solid reactivity.

WIC does not guarantee an evaluation order across instances or choose between otherwise-valid settled outcomes.
Allow the initial instance states, counter contributions, colors, and corresponding DOM effects to settle before evaluating any freeze expression from the instances being initialized. Then enable those freeze expressions and allow their resulting state changes and DOM effects to settle.

# Copying

WIC replaces {id:attribute} with the saved value of the named attribute on the element identified by id. The receiver's attribute determines how WIC interprets the result. A copy can supply an entire configuration, a label, an operator, or any other part of an expression or list. WIC preserves the supplied spacing and adds no parentheses or separators.

In the [shop choice example](#preparing-expressions-and-lists), `{rules:affordable}` supplies a condition containing a second copy, `{rules:cost}`. Both copies resolve before WIC checks the condition.

## Copy addresses

The braces enclose two literal names separated by exactly one unquoted colon. The first field is the source element's ID without a leading `#`. The second is its HTML attribute name. WIC matches IDs exactly and ignores ASCII case when comparing attribute names.

WIC ignores whitespace around each field. Both names can be unquoted, including names with hyphens. Either field can independently use a [quoted string](#quoted-strings). Quote a name containing a colon, brace, semicolon or quotation mark. For example, `{'chapter:2':reward}` reads the `reward` attribute of the element with ID `chapter:2`. WIC decodes quoted fields before resolving [dynamic parameters](#dynamic-parameters) in both fields.

WIC recognizes copies only outside quoted strings. For example, `expression="'{rules:cost}'"` displays the literal text `{rules:cost}`. In `colors="expensive: gold < {rules:cost}"`, WIC resolves the copy before separating the class name from its expression.

## Copy sources and receiver scope

Instances, saved templates, and [provided elements](#provided-elements) supply saved configuration strings. A [`wic-clipboard`](#wic-clipboard) lets designers name strings specifically for copying. WIC looks up the resolved ID and attribute name without comparing configuration types or checking the string's syntax. A present attribute with an empty value supplies the empty string.

For a template or instance, WIC uses the winning attribute after [default precedence](#template-attribute-defaults), including inherited attributes. The saved string preserves copy addresses, dynamic parameters, argument names, and all list entries in their original order. The source's local result never replaces that string. Only the template arguments that apply to the receiving attribute act on the assembled text. They cannot change a copy address or introduce another copy.

In the [template arguments example](#template-arguments), both `{my-choice:colors}` and `{first:colors}` supply `shine: color > 0`. The instance `first` uses `red` for its own `color`. If another template declares `color` and uses either copy as its `colors` default, an instance supplying `with="color: blue"` gets `shine: blue > 0`.

Every copy address and incoming string in a chain uses the [original receiver's scope IDs and index values](#dynamic-parameters). Once traversal has established these values and saved the sources, receivers can resolve their configurations in any order. These two instances use the same definition in different scopes.

```html
<template id="my-choice"></template>
<section id="team-red" scope>
  <my-choice id="@-choice" hide="{@-gate:hide} && @_wood < 1"></my-choice>
</section>
<section id="team-blue" scope>
  <my-choice id="@-choice" hide="{team-red-choice:hide}"></my-choice>
  <my-choice id="@-gate" hide="@_gold < 1"></my-choice>
</section>
```

When preparing `hide` on `team-red-choice`, WIC looks for `team-red-gate`. That target is missing, so WIC logs the failure and discards the local expression. When `team-blue-choice` copies the saved string, the nested address `{@-gate:hide}` finds `team-blue-gate`. The assembled expression `@_gold < 1 && @_wood < 1` resolves to `team_blue_gold < 1 && team_blue_wood < 1`.

## Copy failures

A copy fails if its address is invalid, the target or requested attribute is missing, or the copy participates in a cycle. A cycle occurs when a chain reaches the same resolved element ID and attribute name already active in that chain. WIC reports the whole cycle and marks each participating copy as failed. Separate copies can reuse the same attribute.

WIC [logs the failure](#errors) when it occurs, identifying the source element, the resolved ID and attribute name when available, the copy chain, and the reason. WIC places an internal marker at the failed copy's position and continues processing the remaining copies and substitutions. Designers cannot create this marker through text. Substitutions cannot match, replace, or remove it. Neither an argument match nor a dynamic parameter run can span a marker. A successful copy of an empty string leaves no marker.

At validation, WIC discards an expression attribute containing a marker. In a list, WIC discards only the items containing markers, wherever the failure occurred within each item. WIC skips syntax checks on the discarded expression or item so the marker produces no additional syntax error. Valid parts of a copied string remain available to the receiver.

```html
<wic-clipboard id="kit" rewards="gold += {missing:cost}; silver += 3"></wic-clipboard>
<template id="my-choice"></template>
<my-choice contributions="gold += 5; {kit:rewards}; wood += 2"></my-choice>
```

If `missing` does not exist, WIC marks the failed copy in the second `gold` item. The first `gold` item remains the last valid contribution to that counter. The choice keeps `gold += 5; silver += 3; wood += 2`, including the valid `silver` item supplied by the same copy.

# Reactivity

Reads of counters, tallies and reactive states establish dependencies when performed during tracked evaluation. A tally lookup tracks both the expression inside the brackets and the count for the requested number. Reads in a copied expression use the receiver's evaluation context. Copy targets are fixed during initialization. Game-state changes reevaluate reactive expressions using their current dependencies. Dependencies follow the reads actually performed during evaluation, including conditional branches.

Ordinary saved-configuration storage and DOM operations do not automatically become reactive. Solid’s batching and settling govern when resulting state changes and DOM effects become observable. One shared evaluation control enables or disables reactive expression evaluation for all instances and provided elements together.

State functions validate their target whenever they run. A target appearing or being removed does not itself schedule reevaluation, and a failed state call does not schedule a retry. Changes to tracked counters or states caused by those operations can still trigger reevaluation.

WIC may share one evaluation among configurations with identical resolved expressions and the same evaluation context, including expressions that call state functions. Each configuration uses the shared result under its own validation, fallback, and application rules.

An element's freeze rules govern which changes WIC applies to that element. A shared expression can continue to evaluate for other elements while one is frozen. An element that resumes applying the result may use an already settled shared result.

For example, two `wic-roll` elements use `limit="locked('gate') ? 2 : 5"` in the same evaluation context. Both apply a cap of five while `gate` is unlocked. One freezes, then `gate` locks. The unfrozen `wic-roll` applies a cap of two and the frozen one holds five. When the frozen `wic-roll` unfreezes, it can use the shared result of two. If the current result is invalid at that point, the element keeps its previously applied cap of five.

# Dynamic parameters

Dynamic parameters let designers reuse attribute values by resolving parts of them at the element's location. [Scope parameters](#scope-parameters) use an ancestor's ID, and [index parameters](#index-parameters) number elements within an enclosing index scope. An attribute value can use both independently. With the default substitution strings, `id="@-choice$"` resolves to `team-red-choice0` when the nearest `scope` has ID `team-red` and the current value of the nearest `index` scope is `0`.

`@` is the default substitution string for scope parameters and `$` is the default for index parameters. The designer can set other strings with [`wic-settings`](#wic-settings). One occurrence refers to the nearest ancestor that establishes the corresponding kind of scope. A run of consecutive copies of the same string refers to the ancestor at that depth, so two copies refer to the second-nearest matching ancestor. The element's own attributes use its ancestors' scopes. WIC matches both kinds of runs from left to right without scanning replacement text for further parameters.

Both kinds of dynamic parameter apply to supported attributes, including IDs on instances and provided elements. An ordinary HTML element opts in with `wic-dynamic`, a list of attribute names separated by `;`. WIC excludes `wic-debug`, `wic-settings`, and attributes that expect a WIC-defined set of values from dynamic-parameter substitution.

For IDs and other supported values needed during traversal, WIC resolves dynamic parameters when it visits the element, after any [template argument substitution](#template-arguments) in those attributes. Reusable configuration strings retain their dynamic parameters. When [preparing expressions and lists](#preparing-expressions-and-lists), WIC resolves parameters in copy addresses before lookup and those in the assembled text after argument substitution. Both use the original receiver's saved scope IDs and index values. For example, if `{rules:part}` supplies `@`, then `@{rules:part}_gold` becomes `@@_gold` and uses the second-nearest scope.

## Scope parameters

`scope` is a [bare attribute](#bare-attributes) that establishes a scope with the element's resolved ID. Designers supply any separators around a scope parameter. For example, in scope `team-red`, `id="@choice"` gives `team-redchoice` and `id="@-choice"` gives `team-red-choice`.

When establishing a scope, WIC saves the exact ID and prepares its normalized form once. To normalize the ID, WIC replaces each Unicode code point that cannot appear after the first character of a [WIC identifier](#expressions) with one underscore. If the result starts with a digit or equals `true`, `false` or a WIC function name, WIC prepends one underscore. These checks apply to the scope ID alone. For example, `a-b%c+d` becomes `a_b_c_d`, `123` becomes `_123` and `selected` becomes `_selected`.

WIC uses the normalized form in [expressions](#expressions) outside quoted strings, including counter references and tally lookups. It also uses this form for the labels in [`contributions`](#contributions) and [`tallies`](#tallies) and for the `counter` attribute of a [`wic-roll`](#wic-roll).

Every other supported position uses the exact ID, including both fields of a [copy address](#copy-addresses), quoted strings in expressions, IDs, selectors, `for` references, `exclusive` group names, `colors` class names and `link` labels.

| Scope ID | Authored attribute | Resolved attribute |
| --- | --- | --- |
| `team-red` | `selectable="selected('@') && @_gold > 0"` | `selectable="selected('team-red') && team_red_gold > 0"` |
| `team-red` | `exclusive="@-hand: @_hits[3] > 0"` | `exclusive="team-red-hand: team_red_hits[3] > 0"` |
| `team-red` | `selector="#@"` | `selector="#team-red"` |
| `123` | `contributions="gold@ += 1"` | `contributions="gold_123 += 1"` |
| `123` | `id="gold@"` | `id="gold123"` |

In expressions and lists, WIC determines each parameter's position from the preceding text, including any quotes or separators introduced by earlier substitutions. These characters have the same meaning as if the designer had written them directly. In scope `team:red`, `exclusive="@_hand"` gives the group `team` with condition `red_hand`. Write `exclusive="'@_hand'"` to name the group `team:red_hand` without a condition.

Designers choose scope IDs, parameter names and ID patterns that produce valid configurations and avoid unintended collisions. For example, `team-red` and `team_red` supply the same counter label for `@_gold`.

An element with `scope` and no `id` attribute receives an [automatic ID](#automatic-id). A scope with an explicit `id=""` counts as an ancestor and supplies the empty string in both forms. If the requested enclosing scope is missing, WIC logs an error and substitutes `__` in every position.

In nested scopes, each element uses its ancestors' scopes to resolve its own ID before establishing the scope for its children.

```html
<my-month id="month1" scope>
	<my-week id="@-week1" scope>
		<my-day id="@-day1" contributions="@_hours += 2"></my-day>
		<my-day id="@@-day2" contributions="@@_hours += 2"></my-day>
	</my-week>
</my-month>
```

The week receives the ID `month1-week1`. The first day uses the week's scope for its ID `month1-week1-day1` and counter `month1_week1_hours`. The second day uses `@@` to reach the month's scope for its ID `month1-day2` and counter `month1_hours`.

## Index parameters

The `index` attribute establishes an index scope for the element's descendants. Its [optional value](#optional-attributes) sets the initial index number. A bare `index`, an empty value or a whitespace-only value starts the scope at `0`.

An index parameter in an attribute value reads an enclosing scope's current value. With the default substitution string, a bare `$` on an element advances the nearest enclosing index scope by one after WIC prepares the element and its children. This lets a wrapper advance the sequence after its descendants have used the current value.

```html
<template id="my-choice"></template>

<div index="005">
	<div $>
		<div><my-choice id="choice$" selectable></my-choice></div>
	</div>
	<div id="wrapper$" wic-dynamic="id" $>
		<div><my-choice id="choice$" selectable></my-choice></div>
	</div>
</div>
<div index="5">
	<my-choice selectable='selected("choice$")' $></my-choice>
	<my-choice selectable='selected("choice$")' $></my-choice>
</div>
```

The first scope starts at `5`, so the first choice receives the ID `choice5`. The wrapper's bare `$` advances the index to `6` after WIC prepares its children. The next wrapper and choice use that value for `wrapper6` and `choice6`. The second scope also starts at `5`, so its two choices test `selected("choice5")` and `selected("choice6")` in that order.

WIC reads the initial value once, applying the usual rules for [template defaults](#template-attribute-defaults), [template arguments](#template-arguments) and [dynamic parameters](#dynamic-parameters).

WIC trims surrounding whitespace from the resulting value. A nonempty initial value must consist of decimal digits and be at most `4503599627370495`. For an invalid value, WIC logs a [configuration error](#errors) and starts the scope at `0`.

WIC removes `index` during preparation unless [`keep-configurations`](#keep-configurations) is active.

WIC assigns index values in preparation order, visiting each element before its children in the expanded markup. An index parameter uses the current value of its enclosing index scope when WIC visits the element. For copy resolution, WIC saves the value of each enclosing index scope at that visit. When a parameter refers to a missing scope, WIC logs an error and substitutes `0`.

A name made up of one or more consecutive copies of the configured index substitution string is a [bare attribute](#bare-attributes) for index advancement. The name selects the same enclosing scope as an index parameter with that run. For example, `$$="1"` produces a warning and WIC treats it as bare `$$`.

After applying template defaults and before resolving copies or validating the receiver's configuration, WIC determines which scopes to advance solely from the element's bare index attributes. In an element with `id="outer$$-inner$"` and a bare `$$`, the ID reads both counters and the bare `$$` advances the second-nearest scope.

WIC advances each existing scope selected by a bare index attribute once when it finishes preparing the element and its children. When nested elements both select the same scope, the inner element advances it first. Later children in the outer element then read the advanced value.

Index parameters in copied text, nested copy addresses, and argument values inserted into expressions or lists read the values saved at the original receiver's visit.

WIC saves each index scope with its element. A clone prepared later uses the next values of its enclosing index scopes even if WIC inserts it before an already prepared element. Each surviving index scope keeps its next value through clone removal and [reset](#wic-reset).

# Automatic ID

WIC forms an automatic ID by replacing every hyphen in the tag name with an underscore, then appending an underscore and the next number in a sequence shared across all tag names. For example, `section`, `my-choice` and `wic-roll` can receive `section_1`, `my_choice_2` and `wic_roll_3`.

# Provided elements

All WIC defined attributes, plus the id, of each element are saved and any time WIC needs to access them they are read from their saved values. After saving, WIC removes configuration attributes from the final HTML when [`keep-configurations`](#keep-configurations) is inactive. The id attribute and other non-configuration attributes remain in the DOM. Modifications to the HTML during runtime don't change saved values.

At initialization, WIC resolves saved `location`, `for`, and `selector` references after expansion, dynamic-parameter substitution, configuration publication, and clipboard cleanup. For [`wic-reset`](#wic-reset), WIC checks the selector's syntax at this point and determines its matches on each click. WIC resolves all these references before it removes rejected references from retained HTML, applies initial `.locked` or `.error` classes, or inserts mirrors.

WIC filters the document query results for `location` and `selector` to exclude mirror roots and their descendants.

## wic-clipboard

An inert `wic-clipboard` stores strings for [copying](#copying), one per attribute. Its `id` identifies the clipboard. Attributes that establish scopes or advance indexes retain their [usual meanings](#dynamic-parameters). Designers choose the other attribute names freely. No type prefix is required. For example, `cost`, `rewards`, and `expression-cost` are ordinary names for three independent strings.

WIC saves these strings without resolving copies or checking expression or list syntax. They can contain incomplete configurations, nested copies, and dynamic parameters. Each [receiver](#copy-sources-and-receiver-scope) uses its own saved values and validates the resulting configuration.

WIC skips the clipboard's children during preparation. After saving the strings, WIC removes the clipboard and its children together when [`keep-configurations`](#keep-configurations) is inactive. When the setting is active, WIC discards the children and retains the clipboard with its saved strings. The strings remain available for copying in either case.

An index parameter in the clipboard's `id` reads the counter when WIC visits the clipboard. The clipboard's [bare index attributes](#index-parameters) advance their selected scopes after preparation.

## wic-show

A `wic-show` displays the result of an `expression` or a value from a provided element named by `for`. The [bare attribute](#bare-attributes) `animate` lets the designer use CSS to animate the `wic-show` even when consecutive values are equal.

```html
<style>
  .die-result { display: inline-block; animation: pop 300ms ease-out paused forwards; }
  @keyframes pop { 50% { transform: scale(1.4); } }
</style>

<wic-roll id="die" min="1" max="6">Roll</wic-roll>
<wic-show for="die" class="die-result" animate></wic-show>
```

The `wic-show` starts empty. If the player rolls a four twice, WIC assigns `4` both times and plays the animation for each roll. The two fours occupy different positions in the `wic-roll`'s saved results.

### Choosing the displayed value

When `for` is absent, empty or whitespace-only, `expression` is required. The `wic-show` displays the expression's result and updates when that result changes.

When `for` is nonblank, WIC resolves it once at [initialization](#provided-elements) to pair the `wic-show` with one of the following targets by saved ID.

| Target | Value supplied to `wic-show` |
| --- | --- |
| [`wic-roll`](#wic-roll) | The last [considered result](#determining-the-considered-results-and-skips), preceded by temporary numbers during a [roll animation](#animating-a-roll) |
| [`wic-reroll`](#wic-reroll) | The number of considered skips belonging to that `wic-reroll` |
| [`wic-increment`](#wic-increment) | The increment's current count |
| [`wic-cloner`](#wic-cloner) | The number of clones retained by that cloner, including detached clones |

On pairing, WIC displays the target's current value if available. A `wic-roll` supplies its last considered result when it goes from no considered results to one or more, or when its [end index](#determining-the-considered-results-and-skips) moves to another position. This includes returning to a saved result after a limit changes. Each of the other targets supplies its count whenever that count changes.

With a nonblank `for`, WIC skips local preparation and evaluation of `expression`, even if pairing fails. WIC removes `expression` from the element even with [`keep-configurations`](#keep-configurations) active. Other receivers can still [copy](#copy-sources-and-receiver-scope) its saved string.

For either source, WIC replaces the contents of the `wic-show` with the current value as plain text using JavaScript `String(value)`. The element's `colors` configuration follows the [same rules as an instance's](#colors).

WIC logs a configuration error, assigns the empty string and applies `.error` if the required `expression` is missing, blank or invalid, including when copying or evaluation fails. It does the same if a nonblank `for` fails to identify a supported target or WIC removes the target while the `wic-show` survives. A valid result, including an empty string, clears `.error`.

A target's own `.error` does not propagate to the `wic-show`. WIC displays the target's value whenever it is available. While a paired `wic-roll` has no considered results, the `wic-show` is empty without `.error` or animation.

During [template expansion](#template-expansion), WIC discards the authored contents of each `wic-show` without preparing them. This applies at startup and when a cloner creates an instance.

### Animating a value

The designer defines animations on the `wic-show` in the page's CSS and sets `animation-play-state: paused`. Without `animate` on the `wic-show`, WIC leaves CSS playback to the page.

When WIC assigns text to a renderable `wic-show` with `animate`, it plays the paused CSS animations on the existing `wic-show` from the beginning, even if the text is identical or playback is already in progress.

When a paired `wic-roll` supplies its last considered result, WIC plays the animations only if the element [generated that result](#generating-a-result) in the same update. When a previously saved result becomes the last considered result, WIC stops any playback it started on the `wic-show` and shows the saved result immediately without animation.

The temporary numbers in a [roll animation](#animating-a-roll) do not trigger CSS playback. WIC applies the CSS animation rules once to the final result, using the value from before the roll animation as the previous value. WIC resumes reactivity without waiting for CSS playback to finish.

WIC applies these rules independently to the original `wic-show` and the corresponding `wic-show` in every [summary mirror](#mirror-synchronization) and [picker copy](#display-and-clicks), including nested copies. A `wic-show` that is detached or hidden by `display: none` on itself or an ancestor at the time of assignment receives the new value without animation. WIC must not resume an interrupted animation from its previous playback position.

For example, suppose the value of a `wic-show` in a hidden mirror changes from `1` to `2` and then to `3`. When WIC reveals the mirror, the `wic-show` shows `3` without animation. If the value then changes to `4`, the animation uses `3` as the previous value and `4` as the current value.

WIC shows the initial value without animation, including in a new clone. It also skips playback for an `expression` assignment caused solely by [resuming reactive evaluation](#reactivity). For example, when a cloner creates a clone, a new `wic-show` inside the clone starts without animation, while an existing animated `wic-show` paired with the cloner animates the new count.

WIC supplies the same values for all four CSS custom properties on each `wic-show` where the assignment triggers playback. With `animate` present, WIC also updates all four properties when a `wic-roll`'s previously saved result becomes the last considered result. The properties remain available until the next assignment, including after playback finishes.

The previous value is the value being replaced. If there is no previous value, as on the first roll, WIC uses the current value for both. The designer can use the numbers in a CSS calculation or display either string with `content`.

For example, if a saved `3` replaces `6` while the animation for `6` is playing, WIC stops playback and sets the previous number to `6` and the current number to `3`. The next assignment uses `3` as its previous value.

If an expression returns `10`, fails and then returns `14`, WIC assigns the empty string on failure, then replaces it with `14` on recovery. Both assignments trigger playback.

| CSS custom property | Value | On failure | On recovery |
| --- | --- | --- | --- |
| `--wic-previous-text` | Previous displayed text as a CSS string | `"10"` | `""` |
| `--wic-current-text` | Current displayed text as a CSS string | `""` | `"14"` |
| `--wic-previous-number` | Previous value as a CSS number | `10` | `0` |
| `--wic-current-number` | Current value as a CSS number | `0` | `14` |

WIC determines each number property from the corresponding value before conversion to text. It uses finite numbers unchanged, `2147483647` for `Infinity`, `-2147483648` for `-Infinity` and `0` for `NaN`, strings and booleans. These substitutions apply only to the number properties. The displayed text and the text properties preserve the `String(value)` representation.

## wic-cloner

A `wic-cloner` creates instances from a saved template on accepted clicks. It accepts the following attributes.

- `location` requires a nonempty CSS selector for the clone's destination. WIC chooses the first eligible match in document order.
- `template` requires the saved ID of a template whose instances [retain their element](#unwrapping-instances).
- `limit` is an optional [expression](#expressions) that reactively sets how many of this cloner's clones can exist in the document at once. See [Evaluating the clone limit](#evaluating-the-clone-limit).
- `lock` is an optional [expression](#expressions) that locks the cloner while truthy. It defaults to false.
- `freeze` is an optional [expression](#expressions) that [freezes the cloner and its paired removers](#freezing-a-cloner) while truthy. A missing or invalid expression defaults to false.
- `mode` expects either `"child"` or `"sibling"`, default is `"child"` for absent or invalid attribute, to define whether clones will be placed as child of, or sibling of, the element defined by `location`.
- `order` expects either `before` or `after`, default is `after` for absent or invalid attribute, to define whether clones will be placed as first or last child of the element defined by `location` when `mode` is `child` or immediately before or after the element defined by `location` when `mode` is `sibling`.

A clone is the root instance created by one successful cloner action. Nested instances belong to that clone and do not count separately toward the cloner’s limit.

While the cloner is unfrozen, its `locked` state is true when its `lock` expression is truthy or the number of its clone roots in the document equals or exceeds an applied cap, and false otherwise. WIC applies `.locked` exactly while that state is true. WIC evaluates `lock` reactively using the current counter totals and states. A missing, empty, or discarded expression uses the default. If evaluation fails, WIC logs the error and uses false for that evaluation.

WIC keeps the target chosen by the first evaluation of `location` while that target remains in the document. On a click while the cloner is unfrozen, WIC reevaluates the saved selector if the current target is absent or has left the document. A well-formed selector remains accepted configuration for retention and reevaluation while it has no eligible match. The insertion parent must be outside every mirrored subtree in both child and sibling modes, including when the cloner reuses a retained location target.

WIC applies `.error` when it lacks a usable destination or template, when the template declares or inherits `unwrap`, or when creating or inserting a clone fails. WIC logs configuration errors and failed clone attempts. It clears `.error` once the destination and template are usable and any failed attempt has been followed by a successful insertion.

On a [click](#clicks), WIC settles pending reactive updates and cap reductions before checking the cloner. An unfrozen and unlocked cloner with an accepted template and an available insertion parent attempts to create and insert one clone.

WIC disables reactive expression and freeze evaluation for the whole game and calls Solid's `flush()` before initializing the new instance and its nested instances, including [template expansion](#template-expansion) and [copy resolution](#preparing-expressions-and-lists). Once their reactive behavior has been set up, WIC reenables reactive expression evaluation for all existing and new instances and provided elements together and calls `flush()` to let the game state and DOM effects settle with freeze evaluation still disabled. WIC then reenables freeze evaluation and lets the resulting state changes and DOM effects settle. The cloner ignores additional clicks until initialization is complete.

Clone initialization does not reevaluate debug settings.

### Evaluating the clone limit

For example, `limit="3 + gold"` allows five clones while a separate selected instance contributes two to `gold`. If deselecting that instance brings `gold` to zero, an unfrozen cloner with five clones in the document removes its two newest clones and stays locked at three.

WIC [prepares the cloner's `limit`](#preparing-expressions-and-lists) and validates a nonempty result under the [normal expression rules](#expressions). WIC logs configuration errors and discards a rejected expression. With [`keep-configurations`](#keep-configurations) active, WIC retains the final accepted expression text.

A cloner starts uncapped. A missing, empty, or discarded `limit` leaves it uncapped. WIC evaluates an accepted `limit` expression reactively using the current counter totals and states. Changes to the cap can change the cloner's `locked` state and trigger reevaluation of expressions that read it. During initialization, limits, locks, and any resulting removals settle with the other reactive effects before WIC enables freeze evaluation.

The result must be an integer that passes `Number.isInteger()` directly. For example, `3` supplies a cap of three and `"3"` is an invalid string result. If evaluation fails or the result is invalid, WIC logs the source cloner, the authored `limit`, and the reason, and keeps the previous cap. A cloner stays uncapped until its first valid result. WIC keeps the accepted expression for reevaluation and applies the next valid result.

If an unfrozen cloner's cap settles below its count of clone roots in the document, WIC removes the excess roots in reverse creation order, starting with the newest root still in the document. With a zero or negative cap, this removal takes all in-document clone roots.

WIC uses the [normal clone removal cleanup](#removing-a-clone) with reactive expression evaluation enabled. Counter and state changes from cleanup propagate through ordinary reactivity and can change the cap again. WIC rechecks the resulting cap and count before removing any further excess clones.

### Freezing a cloner

WIC evaluates the cloner's `freeze` expression reactively. Initial evaluation begins in the same phase as instance freeze expressions, after the other reactive effects settle. While the expression is truthy, WIC applies `.frozen` to the cloner and every `wic-cloner-remover` paired with it. The cloner and its paired removers ignore clicks while frozen. WIC holds the cloner's last applied cap and each frozen control's last applied `locked` state and `.locked` class. WIC suspends automatic removal due to the cap, including any such removal that has yet to start.

When `freeze` is falsy, WIC removes `.frozen` from the cloner and its paired removers. WIC resumes applying their `lock` results and uses the cloner's current `limit` result under the [normal limit rules](#evaluating-the-clone-limit). WIC enforces the applied cap and settles the cloner's and paired removers' locks, including any changes caused by cap-driven removals, before any of those elements acts on another click.

### Removing a clone

When WIC removes a clone, it also removes its nested instances, registered behaviors, and associated data, including saved configurations and IDs. WIC withdraws the counter and tally contributions owned by the removed instances, increments and [`wic-roll` elements](#resetting-and-removing-wic-roll-and-wic-reroll-elements). This cleanup applies even if page code already detached the clone. When WIC removes a cloner, directly or as part of a removed subtree, it also removes all clones created by that cloner. WIC performs removal cleanup only for removals it initiates.

Saved wic-clipboard configurations created inside a clone belong to that clone. When WIC removes the clone, it also deletes those configurations, even if their clipboard elements were already removed during initialization. Each new clone resolves its copies against the definitions available after its own traversal. Existing receivers keep the configuration they resolved at initialization.

## wic-cloner-remover

A `wic-cloner-remover` removes retained clones from a paired cloner when clicked. For example, this remover clears every retained clone of a `wic-cloner` with the saved ID `add-crate`.

```html
<wic-cloner-remover for="add-crate" count="'all'">Remove all crates</wic-cloner-remover>
```

The required `for` attribute names a `wic-cloner` by its saved ID. WIC resolves the target when initializing the remover. If `for` is missing, blank, or fails to identify a live cloner, WIC logs a configuration error, applies `.error`, and leaves the remover unpaired.

When WIC removes a paired cloner, its surviving removers become unpaired. WIC logs a [configuration error](#errors) for each surviving remover's `for` attribute and applies `.error` to that remover.

The optional `count` [expression](#expressions) specifies how many retained clones to remove in one click. WIC uses `1` if it discards the expression or if the attribute is absent or blank.

The `order` attribute selects the oldest retained clones in creation order with `first` or the newest with `last`. An absent or invalid `order` defaults to `last`.

The remover's optional `lock` [expression](#expressions) follows the [same evaluation and default rules as a cloner's `lock`](#wic-cloner).

While unfrozen, a remover's `locked` state is true exactly when it is paired and either its `lock` expression is truthy or its cloner has no retained clones. WIC applies `.locked` exactly while that state is true. An unpaired element ignores clicks.

A remover's `frozen` state is true exactly while it is paired with a [frozen cloner](#freezing-a-cloner).

On a [click](#clicks), WIC settles pending reactive updates before checking whether the remover is paired, unfrozen, and unlocked. On an accepted click, WIC evaluates a saved `count` expression once before removing any clones.

WIC accepts the string `'all'` or a numeric result that passes `Number.isInteger()` and is zero or greater. For an integer result, WIC selects that many retained clones according to `order`, up to the retained clone count. The string `'all'` selects every retained clone.

The quotes around `'all'` make it a string. An unquoted `all` reads the counter named `all`. For example, `count="clearCrates ? 'all' : 1"` removes every retained clone when the `clearCrates` counter is truthy and removes one clone otherwise.

If evaluation fails or the result is invalid, WIC logs a [configuration error](#errors) for the remover's `count` attribute, applies `.error` to the remover, and skips clone removal for that click. A successful evaluation with a valid result clears `.error` when WIC accepts the result, including when the result is `0`.

When there are clones to remove, WIC pauses reactivity and [removes those clones](#removing-a-clone). After all cleanup, WIC resumes reactivity using the same settling sequence as [reset](#wic-reset).

## wic-increment

A `wic-increment` holds a count that scales its counter contributions. Each accepted increment click adds one to the count, and each accepted click on a paired [`wic-decrement`](#wic-decrement) subtracts one. The count starts at zero before WIC applies the limits. A negative lower bound allows the count to go below zero.

For example, this pair tracks the quantity and cost of one to five items. The `wic-show` displays the quantity. Other game elements supply the `price` counter.

```html
<wic-increment id="add-item" contributions="quantity += 1; gold += -price" min="1" max="5">Add item</wic-increment>
<wic-decrement for="add-item">Remove item</wic-decrement>
<wic-show expression="quantity"></wic-show>
```

The minimum raises the count to one during initialization. If `price` is `2`, the increment contributes `1` to `quantity` and `-2` to `gold`. Clicking Add item raises those contributions to `2` and `-4`. Clicking Remove item returns the count to one and locks that control. If `price` rises to `3`, the remaining item contributes `-3` to `gold`.

A `wic-increment` accepts the following attributes.

- `contributions` defines the amounts for one click using the [same syntax](#contributions) as an instance's `contributions` attribute. An expression that fails to yield a finite number logs an error and supplies zero for that evaluation. The list defaults to empty.
- `colors` defines classes and their expressions as described under [Colors](#colors). It defaults to an empty list.
- `lock` locks the increment while its expression is truthy. It defaults to false.
- `freeze` freezes the increment and its paired decrements while its expression is truthy. It defaults to false.
- `min` and `max` are optional expressions that set the lower and upper limits for the count. See [Evaluating the increment limits](#evaluating-the-increment-limits).

The increment's saved expression and list strings are available for [copying](#copying). For example, an instance's `contributions` list can use `{add-item:contributions}` to reuse the contribution definitions.

### Changing the count

Increments and decrements are [eligible to receive clicks](#clicks). WIC settles pending reactive updates and any count adjustments before checking whether a click can act. An increment click adds one to the count when the increment is unfrozen and unlocked. WIC applies each count change and the updates to the whole contribution list together.

For each contribution, WIC multiplies the current amount per click by the count and checks the product against the [counter contribution limit](#counters). If the product is invalid, WIC logs the label, count, and calculated amount and applies zero to that contribution for the evaluation. The count and other contributions follow their normal rules. If a later count or amount per click produces a valid product, WIC uses it. When the count reaches zero, WIC withdraws the increment's contributions.

### Evaluating the increment limits

WIC prepares `min` and `max` using the [same expression preparation rules as a cloner's `limit`](#evaluating-the-clone-limit). Each result must be an integer within the [counter contribution bounds](#counters), from `-4503599627370495` through `4503599627370495`. The lower bound defaults to zero and the upper bound defaults to the highest allowed integer. An absent, empty, or discarded expression supplies its default.

WIC applies results from accepted expressions reactively while the increment is unfrozen. If evaluation fails or returns an invalid result, WIC logs the error and uses that bound's last applied value. Each bound starts at its default.

WIC checks both values from the same reactive update and applies them together when `min` is at most `max`. If `min` exceeds `max`, WIC logs a configuration error and keeps the last valid pair applied since the increment was initialized or last reset. If there is no such pair, WIC uses both defaults. WIC keeps the expressions for reevaluation. Equal bounds set the count to their shared value and lock the increment and every paired decrement.

If the count is below the applied lower bound or above the applied upper bound, WIC moves it to the corresponding bound in one update. WIC settles the resulting changes before checking the bounds again.

### Limits, locks, and freeze

While the increment is unfrozen, its `locked` state is true when its `lock` expression is truthy or its count is at or above the applied upper bound, and false otherwise. WIC applies `.locked` exactly while that state is true. A paired decrement uses [its own lock state](#wic-decrement) for clicks.

WIC first evaluates `freeze` after the other reactive effects settle, as for [cloners](#freezing-a-cloner). While frozen, the increment and its paired decrements receive `.frozen` and ignore clicks. WIC holds the increment's applied bounds and the controls' lock and color states and suspends automatic count adjustments. Contribution expressions continue to update the totals for the current count. When the increment becomes unfrozen, WIC settles the bounds, count, locks, and colors before the increment or any paired decrement acts on another click.

## wic-decrement

A `wic-decrement` reduces the count of one paired [`wic-increment`](#wic-increment). Its `for` attribute names the increment by saved ID. WIC resolves the pair once when initializing the decrement, using increments prepared earlier or in the same initialization batch. A missing or blank `for` leaves an unpaired element. If a nonblank `for` fails to identify a live increment, WIC logs a configuration error, applies `.error`, and leaves the decrement unpaired.

WIC evaluates the optional `lock` [expression](#expressions) reactively. A missing, empty, or discarded expression defaults to false. If evaluation fails, WIC logs the error and uses false for that evaluation.

While the decrement is unfrozen, its `locked` state is true exactly when it has a live pairing and either its `lock` expression is truthy or the increment's count is at or below the applied lower bound. WIC applies `.locked` exactly while that state is true. WIC applies the increment's evaluated `colors` classes to its paired decrements. A decrement's `frozen` state is true exactly while it is paired with a [frozen increment](#limits-locks-and-freeze).

After pending changes settle, WIC accepts a decrement click only when its pairing is live and the decrement is unfrozen and unlocked. WIC subtracts one from the count and updates the increment's contributions under [Changing the count](#changing-the-count).

When WIC removes an increment, it withdraws that increment's active contributions and clears the pairing of each surviving decrement. WIC clears `.locked`, `.frozen`, and the color classes it applied to each decrement through the pairing.

## wic-roll

A player rolls by clicking a `wic-roll`, which generates random numbers and saves them in order. Its `limit` determines how many results WIC considers. The player can re-roll by clicking a paired [`wic-reroll`](#wic-reroll) to skip a result and bring another into consideration. The `wic-roll` can contribute its last considered result to a counter and count occurrences in [tallies](#tallies). When `wic-roll` has the [bare attribute](#bare-attributes) `animate`, WIC [animates the roll](#animating-a-roll) before the result affects the game.

```html
<wic-roll id="die" counter="gold" min="1" max="6" limit="3 + extraRolls" reroll-limit="1" tallies="hits">Roll for gold</wic-roll>
<wic-reroll for="die" result="2">Re-roll a two</wic-reroll>
<wic-show expression="gold"></wic-show>
<wic-show expression="hits[2]"></wic-show>
```

Suppose `extraRolls` is zero and the player rolls `2`, `5` and `4`. When `extraRolls` drops to `-1`, WIC considers `[2, 5]`. Clicking "Re-roll a two" skips the `2` and brings the saved `4` back into consideration. The `wic-roll` contributes `4` to `gold` and `hits[2]` reads zero.

### `wic-roll` configuration

The required `min` and `max` attributes define the range. WIC converts each present value with `Number()` and requires a finite result with a magnitude of at most `Number.MAX_SAFE_INTEGER / 2`. A present blank value converts to zero. `min` must be strictly less than `max`.

If the bounds fail these requirements, WIC logs a configuration error, applies `.error` and prevents generation. For an out-of-range bound, the diagnostic identifies the attribute, its authored value and the allowed range.

Both `counter` and [`tallies`](#tallies) are optional. A `wic-roll` can generate results without either, whether or not a [`wic-show`](#wic-show) targets it. A nonblank `counter` names one unquoted [counter label](#contributions). WIC logs a configuration error and discards an invalid label. The `tallies` list defaults to empty.

A `wic-roll` with integer bounds generates integers unless the [bare attribute](#bare-attributes) `float` is present. A `wic-roll` with `float` or a fractional bound generates floating-point numbers and ignores `tallies` and `unique`.

For a `wic-roll` that generates floating-point numbers, WIC skips local preparation and validation of `tallies` and removes the attribute even with [`keep-configurations`](#keep-configurations) active. Other receivers can still [copy](#copy-sources-and-receiver-scope) its saved string.

### Considered results and skips

Each `wic-roll` owns a results array and a skips array of the same length. Both start empty. The results array holds every generated number in generation order. Each entry in the skips array is `undefined` or identifies the `wic-reroll` that skipped the result at that position.

The optional reactive expressions `limit` and `reroll-limit` cap the number of considered results and considered skips, respectively. All `wic-reroll` elements paired with the `wic-roll` share `reroll-limit`. Both limits default to uncapped and follow the [clone limit rules](#evaluating-the-clone-limit) for expression preparation, integer validation and invalid results. A nonpositive cap allows zero entries of the corresponding kind.

Players can change these limits by selecting or deselecting instances and adjusting increments. WIC preserves every previously generated number and recorded skip at its original position so players cannot replace known outcomes by cycling the limits.

#### Minimum number of saved results

Each `wic-roll` keeps two cumulative click totals, both initially zero.

- `rollClicks` counts successful [ordinary rolls](#ordinary-and-linked-rolls), including each time this `wic-roll` participates in a linked roll.
- `rerollClicks` counts successful re-rolls across all `wic-reroll` elements paired with this `wic-roll`. Each recorded skip counts once.

The minimum length of the results array is the sum of the two totals after applying their respective limits. In this calculation, `limit` and `rerollLimit` represent the applied `limit` and `reroll-limit`. A nonpositive limit contributes zero to the sum. An uncapped limit allows the full corresponding total.

```text
requiredResults = min(limit, rollClicks) + min(rerollLimit, rerollClicks)
```

After each successful roll or re-roll and whenever an applied limit changes, WIC compares the length of the results array with `requiredResults`. If the array is shorter, WIC [generates and appends](#generating-a-result) the missing numbers. Automatic generation leaves both click totals unchanged.

#### Determining the considered results and skips

Once the minimum length is met, WIC considers positions in generation order until it has considered `limit` results or reached the end of the saved results. At each position, WIC considers the recorded skip if one exists and the number of considered skips is below `reroll-limit`. Otherwise it considers the result. The end index is the position of the last considered result, if any.

The `wic-roll`'s count is the number of considered results. Each `wic-reroll`'s count is the number of considered skips belonging to that element. Given the same saved results and skips, the same applied limits must always produce the same considered results, considered skips and counts, regardless of the order in which the limits changed.

#### Example with changing limits

Two `wic-reroll` elements, A and B, are paired with the same `wic-roll`. Both omit `result`, so each skips the last considered result. In the skips array, `-` stands for `undefined` and each letter identifies the `wic-reroll` that recorded the skip.

| Action | `limit` | `reroll-limit` | Minimum length | Saved results | Skips | Considered results | A's count | B's count |
| --- | ---: | ---: | --- | --- | --- | --- | ---: | ---: |
| Roll three times | 3 | 2 | 3 + 0 = 3 | `[2, 4, 3]` | `[-, -, -]` | `[2, 4, 3]` | 0 | 0 |
| A skips `3` | 3 | 2 | 3 + 1 = 4 | `[2, 4, 3, 1]` | `[-, -, A, -]` | `[2, 4, 1]` | 1 | 0 |
| Lower `limit` | 2 | 2 | 2 + 1 = 3 | `[2, 4, 3, 1]` | `[-, -, A, -]` | `[2, 4]` | 0 | 0 |
| B skips `4` | 2 | 2 | 2 + 2 = 4 | `[2, 4, 3, 1]` | `[-, B, A, -]` | `[2, 1]` | 1 | 1 |
| Lower `reroll-limit` | 2 | 1 | 2 + 1 = 3 | `[2, 4, 3, 1]` | `[-, B, A, -]` | `[2, 3]` | 0 | 1 |
| Raise `limit` | 3 | 1 | 3 + 1 = 4 | `[2, 4, 3, 1]` | `[-, B, A, -]` | `[2, 3, 1]` | 0 | 1 |
| Raise `reroll-limit` | 3 | 2 | 3 + 2 = 5 | `[2, 4, 3, 1, 6]` | `[-, B, A, -, -]` | `[2, 1, 6]` | 1 | 1 |

When B skips `4`, WIC reaches A's skip of `3` again while looking for the second result. With only one skip allowed, B's skip takes precedence because `4` occurs before `3` in the saved results. Restoring `reroll-limit` to two brings the minimum length to five. WIC generates the fifth number, `6` in this example.

### Generating a result

Each generation appends one number to the results array and `undefined` to the skips array. The `wic-roll`'s [bare attributes](#bare-attributes) `unique` and `different` govern every generation.

- With `unique`, each `wic-roll` that generates integers draws from its own pool containing each integer from `min` through `max` once. Each generated number consumes its place in the pool permanently, even if skipped. The first generation after exhaustion starts a fresh pool.
- With `different`, the immediately preceding generated number is ineligible for the next generation, including the first draw from a fresh pool.

WIC uses `crypto.getRandomValues()` to draw 53-bit integer candidates from `0` through `2 ** 53 - 1`. When generating integers, WIC draws uniformly from the eligible integers in the inclusive range. For `N` eligible choices, WIC rejects candidates at or above `2 ** 53 - (2 ** 53 % N)` and uses `candidate % N` to select among the choices. With the full range available, the result is `min + (candidate % N)`.

When generating floating-point numbers, WIC divides the candidate by `2 ** 53` and scales the fraction to the interval from `min` through `max`, rejecting an ineligible result. This approximates a continuous uniform draw within the bounds. Exact endpoint results need no positive probability in floating-point mode.

### Animating a roll

With `animate` on a `wic-roll`, WIC shows temporary numbers for 600 ms on the [`wic-show` elements paired with it](#choosing-the-displayed-value). The paired elements need no `animate` attribute of their own.

```html
<wic-roll id="attack" min="1" max="6" counter="damage" animate>Roll</wic-roll>
<wic-show for="attack"></wic-show>
<wic-show expression="damage"></wic-show>
```

Suppose the first roll was `3` and the next roll generates `5`. The paired `wic-show` cycles through temporary numbers while the `wic-show` reading `damage` continues to show `3`. At 600 ms the paired `wic-show` displays `5`. WIC then applies the new contribution, so the second `wic-show` also displays `5`.

WIC plays one roll animation when an ordinary roll, a [re-roll](#choosing-a-result-to-skip) or a [change to either limit](#minimum-number-of-saved-results) generates the last considered result. This applies even if WIC generates several numbers in the update or the new result equals the preceding result. Returning to a saved result is immediate.

WIC starts the animation only if at least one original paired `wic-show` is connected and neither it nor an ancestor has `display: none`. A visible [summary mirror](#mirror-synchronization) or [picker copy](#display-and-clicks) alone cannot cause a delay. If no roll in the update animates, WIC applies the update immediately.

1. WIC disables click handling and pauses reactive expression and freeze evaluation throughout the game. WIC generates and saves the actual results under the [usual rules](#generating-a-result). The roll's changes to counts, counter contributions, tallies and locks wait until the animation ends.
2. WIC displays the first temporary number immediately and another every 60 ms through 540 ms. At each step, every `wic-show` paired with that `wic-roll` and all its copies display the same number.
3. At 600 ms WIC replaces the temporary number with the last considered result, the same number the `wic-roll` contributes to its `counter` when configured. WIC resumes [reactivity](#reactivity) and applies the roll's changes together. The update follows the same rules for selection and freeze as it would without the animation. WIC accepts clicks again after the update settles.

WIC chooses temporary numbers at random within the inclusive bounds `min` and `max`, using integers or floating-point numbers according to the `wic-roll`'s generation mode. Consecutive temporary numbers must differ even when `different` is absent. WIC need not use `crypto.getRandomValues()` to choose temporary numbers. WIC ignores the `unique` pool entirely when choosing them, so they can include numbers already drawn and never consume a place in the pool.

Temporary numbers are for display only. They leave the saved results, skips and the preceding result used by `different` unchanged. WIC excludes them from [state-change logging](#state-change). Only the final result can trigger [`wic-show` CSS playback](#animating-a-value).

### Ordinary and linked rolls

A `wic-roll` is [eligible to receive clicks](#clicks). While unfrozen, its `locked` state is true exactly when its optional `lock` expression is truthy or its count equals or exceeds its applied `limit`. WIC applies `.locked` exactly while locked. A missing or invalid `lock` defaults to false.

Each item in the optional `link` [list](#list-attributes) supplies one link label, as in `link="attack; damage"`. WIC compares the resolved labels exactly, ignoring surrounding whitespace. It matches labels only among the `link` lists of live, prepared `wic-roll` elements, including those in clones and detached [picker](#sources-and-configuration) template expansions.

WIC settles pending reactive updates before accepting a click. A `wic-roll` can act only when its required settings are valid and it is unfrozen and unlocked. If the clicked `wic-roll` can act, the participants are that element and every other `wic-roll` that can act and shares at least one link label with it. WIC determines the participants before generation, generates one result per participant in an unspecified sequence and applies all changes in one game-state update.

WIC checks each participant's own `animate` attribute and paired displays to determine whether it [animates](#animating-a-roll). All qualifying participants animate simultaneously, each with its own sequence of temporary numbers. If any participant animates, WIC applies all participants' results together at the end of the same 600 ms interval.

### `wic-roll` and `wic-reroll` contributions

With a valid `counter` label, the `wic-roll` contributes its last considered result to that counter while it has any considered results. It contributes occurrences to each [tally](#tallies) according to that tally's size.

The `wic-roll` and its paired `wic-reroll` elements each have a separate [`contributions` list](#contributions), empty by default. The `wic-roll` owns these lists and their respective counts. WIC follows the [increment contribution rules](#changing-the-count) for each list, multiplying each current expression value by the corresponding count. WIC applies the result contribution and each list contribution independently.

### Freezing a `wic-roll`

WIC first evaluates the optional `freeze` expression after the other reactive effects settle, as for [increments](#limits-locks-and-freeze). A missing or invalid expression defaults to false. While it is truthy, the `wic-roll` and its paired `wic-reroll` elements are frozen, receive `.frozen` and ignore clicks. WIC holds both applied limits, the tally sizes, the counts and each control's `locked` state and `.locked` class. The `contributions` expressions remain reactive for the held counts.

When the `wic-roll` becomes unfrozen, WIC removes `.frozen` and settles the current limits, tally sizes, counts, contributions and locks before any of these controls can act again.

## wic-reroll

A `wic-reroll` lets the player re-roll by skipping one considered result of its paired [`wic-roll`](#wic-roll). The required `for` attribute names the `wic-roll` by saved ID. WIC resolves the pairing once when initializing the `wic-reroll`. If `for` is missing, blank or fails to identify a live `wic-roll`, WIC logs a configuration error, applies `.error` and leaves the `wic-reroll` unpaired. An unpaired `wic-reroll` ignores clicks.

A `wic-reroll` is [eligible to receive clicks](#clicks) and follows the [freeze state of its paired `wic-roll`](#freezing-a-wic-roll). Its optional `lock` expression defaults to false when missing or invalid. While unfrozen, the `wic-reroll` is locked exactly when it is paired and at least one of the following conditions holds.

- Its own `lock` expression is truthy.
- The `wic-roll` has no considered results.
- The number of considered skips equals or exceeds the `wic-roll`'s applied `reroll-limit`.

When a `wic-reroll` pairs with an already frozen `wic-roll` or is [reset](#resetting-and-removing-wic-roll-and-wic-reroll-elements) while its paired `wic-roll` stays frozen, WIC sets the `wic-reroll`'s lock using these same conditions. It applies the `wic-reroll`'s own `lock` expression with the `wic-roll`'s held counts and skip limit, then holds the resulting lock until the `wic-reroll` is reset again or the `wic-roll` becomes unfrozen.

WIC applies `.locked` exactly while the `wic-reroll` is locked. The optional `contributions` list uses [this `wic-reroll`'s count](#wic-roll-and-wic-reroll-contributions).

### Choosing a result to skip

WIC [prepares](#preparing-expressions-and-lists) the optional `result` expression at initialization. A failed copy or malformed expression causes WIC to log the error, apply `.error` to the `wic-reroll` and prevent it from acting.

WIC evaluates an accepted, nonempty `result` expression reactively. Its value must be an integer identifying the number to skip. If evaluation fails or the value is not an integer, WIC logs the error, applies `.error` to the `wic-reroll` and ignores clicks while the error persists. A valid evaluation clears the evaluation error. WIC removes `.error` only when no other error remains.

WIC settles pending reactive updates before accepting a click on a paired, unfrozen, unlocked `wic-reroll`. Only an accepted click selects a result to skip. If `result` is absent, empty or whitespace-only, the target is the last considered result. Otherwise WIC targets the earliest considered occurrence of the expression's current value and ignores the click if there is no match.

WIC records the `wic-reroll` at the target position in the skips array and applies the [considered results and skips](#considered-results-and-skips) rule. The replacement is the next available saved result beyond the previous end of the considered results. If none is available, the paired `wic-roll` [generates a result](#generating-a-result). WIC applies the skip, replacement and changes to counts and contributions together.

### Resetting and removing `wic-roll` and `wic-reroll` elements

[Resetting](#wic-reset) a `wic-reroll` alone leaves the paired `wic-roll`'s history, counts and contributions unchanged. When WIC removes a `wic-reroll`, the paired `wic-roll` retains its recorded skips and continues to evaluate that `wic-reroll`'s `contributions` in their original context until the `wic-roll` is reset or removed.

Resetting or removing a `wic-roll` clears its results, skips and pools and withdraws all its counter and tally contributions, including those for `wic-reroll` elements. Resetting sets both click totals to zero and restores the `wic-roll`'s initial uncapped limits and tally sizes before reevaluation. When WIC removes a `wic-roll`, it unpairs each surviving `wic-reroll`, logs the pairing error and applies `.error` to that `wic-reroll`.

## wic-summary

A `wic-summary` displays live HTML copies of selected instances. Its `selector` attribute contains a CSS selector that identifies the instances to include. Each included instance is called a source instance, and its copy is called a mirror.

For example, `<wic-summary id="chosen" selector=".choice"></wic-summary>` includes eligible instances with the `choice` class. If a source contains an input with `id="quantity"` and a label with `for="quantity"`, the copy gives both attributes the value `chosen__quantity` so the copied label points to the copied input.

WIC evaluates the saved selector at element initialization using the [document selector rules for provided elements](#provided-elements). If the selector is missing or invalid, WIC logs a configuration error, applies `.error`, and leaves the summary with no source instances. Eligible matches are instances outside templates and outside `wic-summary` that satisfy the [ancestor rule for recursive copies](#recursive-copies). If both a parent instance and a nested instance are eligible matches, only the outermost receives a separate mirror, because that mirror already includes its descendants.

During summary initialization, WIC leaves the authored content in place and appends the mirrors directly to the `wic-summary`, after the authored content. Mirrors appear in the same document order as their source instances and include the source instance's content, including nested `wic-summary` elements.

The page's live stylesheets apply to mirrors through the normal document cascade. WIC omits `<style>` elements and `<link>` elements whose `rel` includes `stylesheet` from mirrored content so that the original stylesheet declarations supply the rules.

WIC skips mirror roots and their descendants during element preparation. WIC ignores clicks originating on those elements, including when an enclosing instance or provided element would otherwise handle the click.

### Mirror IDs and references

WIC assigns an [automatic ID](#automatic-id) to each summary without an authored ID before saving its configuration. Every copied element with an ID, including the mirror root when it has one, receives an ID of the form `<summaryID>__<originalID>`. `summaryID` is the summary's saved ID and `originalID` is the current ID of the element being copied.

WIC rewrites each reference in the mirror that points to an ID copied into the same mirror to use the corresponding mirror ID. This applies to HTML and ARIA references, including individual IDs in a list, and same-document references such as fragment links and SVG `url(#id)` references.

If inserting or updating a mirror would create a duplicate ID in the document, WIC logs an error and omits that mirror.

### Mirror synchronization

Changes to source instance’s attributes and content must propagate to every affected mirror, including through nested summaries. The hidden attribute and the WIC state classes `.frozen`, `.forceSelected`, `.locked`, `.unselectable`, and `.selected` are not copied to the mirror’s root element. The mirror root uses the source's inline style without the temporary `display` override for the source's hidden state. Summary propagation starts immediately upon detecting a change, allowing the natural time needed for detection and propagation.
Synchronization applies regardless of what caused the source DOM change. WIC also propagates [`wic-show` animations](#animating-a-value) when the assigned text is unchanged. Other state changes that produce no DOM changes are not mirrored.
Each mirror is hidden while its source instance is deselected and unhidden while that instance is selected. This controls visibility of the entire mirrored subtree. Selecting a nested instance does not independently reveal the mirror while its source instance remains deselected.
When a `<wic-cloner>` adds matching instances, the summary applies the same eligibility and ancestor-filtering rules to them. Any new mirrors are inserted in document order. Additions inside an existing mirrored subtree are reflected through its normal content updates.
When WIC removes a source instance, it removes the corresponding mirror.
Mirror updates follow the [recursive copy rules](#recursive-copies).

## wic-picker

A `wic-picker` is a clickable slot that holds one option. The designer places a picker wherever a player can fill a slot. A picker can assign an instance that is already selected elsewhere on the page, or it can select an instance from a template. Pickers can share the same source while offering different options from it.

For example, these two field slots draw from the same roster. The roster contains WIC instances, and its goalkeeper instances have the class `goalkeeper`.

```html
<template id="no-available-players">
	<p>No starting players are available.</p>
</template>

<wic-picker selector="#full-team > .goalkeeper" menu-empty="no-available-players">
	None
</wic-picker>
<wic-picker selector="#full-team > *" menu-empty="no-available-players">None</wic-picker>
```

Clicking the first slot opens its menu of available selected goalkeepers. Picking Player A fills that slot and closes the menu. If Player A was also available in the second slot, that slot now omits Player A. Clicking the occupied slot releases Player A, shows `None`, and opens the menu again. Clicking `None` closes the menu and leaves the slot empty.

### Sources and configuration

Each picker requires a nonempty `selector`, a nonempty `template`, or both. A nonempty `template` determines how picking affects the source instance.

- `selector` on its own is a CSS selector for existing WIC instances. WIC resolves it using the [document selector rules for provided elements](#provided-elements). The picker offers selected matches in document order. Picking an option or clearing the slot by clicking changes only the slot assignment. The source instance continues to determine selection and [counter contributions](#contributions). Removing the picker follows the [removal rules](#removal-and-reset).
- `template` requires the saved ID of a template whose instances [retain their element](#unwrapping-instances). WIC expands an instance of that template in a detached document fragment and prepares the resulting options, including options produced by nested template expansion. An accompanying `selector` matches instances within that expansion. Omitting `selector` includes every option in the expansion. The picker offers options in their expanded order. By default, it offers unselected instances that can be selected. Picking one selects the instance through the normal [selection rules](#instance-states) and fills the slot. A picker with `repeatable` can fill its slot using an option's existing selection as described below. The [click rules](#display-and-clicks) determine when clearing the slot attempts to deselect the instance.

To supply replacements or [arguments](#template-arguments) for a template-backed source, define a named template containing an instance of the options template. Give that instance `<r!>` children for replacements and a `with` attribute for arguments. Point each picker at that named template. WIC applies the ordinary [template expansion](#template-expansion) rules to the nested instance, so the designer supplies these values once for the shared options.

For example, if `player-a` and `player-b` are templates for individual players, these pickers share the two player instances expanded from `home-starters`.

```html
<template id="starter-options">
	<player-a selectable></player-a>
	<p? for="extra-players"></p?>
</template>

<template id="home-starters">
	<starter-options>
		<r! for="extra-players">
			<player-b selectable></player-b>
		</r!>
	</starter-options>
</template>

<wic-picker template="home-starters" selector="player-a">None</wic-picker>
<wic-picker template="home-starters">None</wic-picker>
```

The picker also accepts these optional attributes.

- `repeatable` is a [bare attribute](#bare-attributes) that lets the picker offer options already picked by other pickers using the same instances.
- `independent` is a [bare attribute](#bare-attributes) for pickers that specify `template`. WIC expands the template separately for each picker with this attribute.
- `freeze` is an [expression](#expressions) that prevents the player from filling or clearing this slot when it resolves to a truthy value. A missing or invalid expression defaults to false.
- `menu-empty` names a saved template by ID. When the open menu has zero available options, WIC expands an instance of that template and displays the result inside the menu. Omitting `menu-empty` leaves the open menu empty when there are zero available options.

WIC saves the configuration and substitutes [dynamic parameters](#dynamic-parameters) in `selector`, `template`, and `menu-empty`. If the source is missing, the `selector` is malformed, or `template` names an unknown template or one that declares or inherits `unwrap`, WIC logs a configuration error, applies `.error`, and leaves the picker without available options. If `menu-empty` names an unknown template, WIC logs a configuration error and discards that attribute. A valid source with zero available options can become usable as WIC state changes.

### Sharing and availability

Each picker records which option fills its slot. A picker that specifies `selector` without `template` draws from selected instances on the page. By default, when one of those instances fills a slot, other pickers that match that instance on the page omit it from their menus. A picker with `repeatable` also offers options picked by other pickers using the same instances.

By default, pickers with the same resolved `template` ID share one expansion and its instances' selection states. A picker can use `selector` to offer a subset of the options in that expansion. Selecting an option makes it unavailable in every picker that offers options from that expansion by default. A picker with `repeatable` also offers selected options picked by other pickers that share the expansion. All slots holding a repeated option refer to the same selected instance, whose counter contributions count once.

A picker with `template` and `independent` gets its own expansion. Each option in that expansion has its own selection state and contributes independently of instances from other expansions.

WIC updates an open menu as options become available or unavailable, including when WIC creates or removes matching source instances. WIC checks availability again when an option is clicked.

### Display and clicks

The picker starts empty with its menu closed. Its authored content is the empty slot display. WIC creates a `wic-picker-options` element as a direct child of the picker for the menu. WIC manages the visibility of the menu and slot display even when the designer assigns a CSS display value. Styles apply through the normal document cascade, including selectors and inherited values from the picker.

WIC renders a copy of each available option's HTML in the open menu and displays a copy of the assigned option in a filled slot. These displays follow the [recursive copy rules](#recursive-copies) and the [`wic-show` animation rules](#animating-a-value). WIC allocates an [automatic ID](#automatic-id) for a picker that lacks an ID and uses it when applying the [mirror rules for IDs and references](#mirror-ids-and-references) to its copies. WIC excludes the copies from template preparation and provided-element selector queries. The copies represent their original instances. WIC evaluates selection and contributions on those original instances.

While the picker's `freeze` expression is truthy, WIC applies the `.frozen` class to the `wic-picker` element, closes its menu, and ignores clicks on the slot and its options. When the expression is falsy, WIC removes the `.frozen` class.

The `wic-picker` element itself is eligible to receive clicks. It also receives clicks from descendants when it is the [closest eligible target](#clicks). When the picker's `freeze` expression is falsy, clicking an empty slot opens its closed menu or closes its open menu. When any picker opens its menu, WIC closes all other picker menus.

Clicking a filled slot releases its assignment and restores the empty slot display. If the picker uses `template`, WIC then attempts to deselect the source instance under the [instance state rules](#instance-states) when the picker lacks `repeatable`, has `independent`, or no other picker holds that instance. The source instance continues contributing while it stays selected. WIC then opens the clicked picker's menu.

Clicking an available option fills the slot and closes its menu. An option click goes to that option's action for the picker under the [closest eligible target rule](#clicks). Clicking an unavailable option leaves the slot and menu as they are. When an assigned source instance becomes deselected or WIC removes it, WIC clears every slot still holding that instance and restores its empty slot display with its menu closed, including while the picker is frozen.

### Removal and reset

When WIC removes a picker that holds an option, it releases the assignment. If the picker uses only `selector`, a surviving source instance's own rules continue to determine its selection and [counter contributions](#contributions). If the picker uses `template`, WIC attempts to deselect a surviving source instance under the normal [selection rules](#instance-states). A retained source instance protected by `freeze` or `force-select` keeps its state and contributes according to the normal rules.

An independent template expansion belongs to its picker. When WIC removes that picker, it deletes the entire expansion, removes its registered behaviors, saved configurations and IDs, and withdraws the counter and tally contributions owned by its instances, increments and [`wic-roll` elements](#resetting-and-removing-wic-roll-and-wic-reroll-elements).

WIC retains each shared template expansion for the life of the document, even when its last picker is removed. A later picker with the same resolved template ID can reuse those instances.

[Resetting a picker](#wic-reset) clears its assignment, closes its menu and restores its unfrozen default, even if the picker was frozen. A global reset also resets all retained source instances through the normal instance reset rules.

During a bounded reset, WIC follows the [source deselection rules for clearing a filled slot](#display-and-clicks) and leaves the menu closed. Resetting the picker does not itself reset its source instances or the other elements in its detached template expansion.

## wic-reset

When clicked, a `wic-reset` restores default WIC state and reevaluates saved reactive configurations. An absent, bare, empty or whitespace-only `selector` requests a global reset of the whole game. A nonblank `selector` is a CSS selector that limits the reset to every matched element and its descendants.

For example, `<wic-reset selector="#gear, #supplies">Reset inventory</wic-reset>` resets both sections together. Suppose selected choices in those sections contribute a total of three to `cost` and a choice elsewhere contributes five. If the reset deselects the choices in both sections, a `wic-show` displaying `cost` outside those sections updates from eight to five.

WIC saves the selector after [dynamic-parameter substitution](#dynamic-parameters). If a nonblank selector is malformed, WIC logs a configuration error and clicking that `wic-reset` does nothing.

For a bounded reset, WIC queries the current document once per click using the saved selector and the [document selector rules for provided elements](#provided-elements). Matches can include ordinary HTML containers. WIC excludes summary mirrors, picker display copies and their descendants. If there are no eligible matches, the click does nothing.

WIC collects all matches and their descendants before changing any state. It resets each included element at most once, even when matches overlap. A bounded reset restores defaults only for the included elements and leaves global state in place. The normal rules for removal, picker assignments and reactive updates still apply throughout the game and can change counter totals and elements outside the matched subtrees.

### Reset order

WIC uses one pause and the same settling sequence as [instance initialization](#instance-states) for the entire reset.

1. Disable WIC click handling, reactive expression evaluation and freeze evaluation. Call Solid's `flush()` so the reactive computations observe the disabled phase before continuing.
2. For a global reset, remove all clones. For a bounded reset, remove all clones created by each cloner included in the reset, wherever those clones are. Use the [normal removal cleanup](#removing-a-clone) in both cases. Summaries remove the corresponding mirrors. If a matched subtree contains a clone whose cloner is outside the reset, WIC resets that clone in place if it survives cleanup.
3. For a global reset, set every counter total and tally count to zero and clear all stored previous contribution amounts. For a bounded reset, withdraw only the active contributions owned by the surviving elements included in the reset.
4. Restore the surviving instances and provided elements included in the reset to their default states, including states previously retained by freezing.
   - [Instances](#instance-states) discard selections saved by force-selection.
   - [Cloners](#wic-cloner) and [`wic-roll` elements](#wic-roll) return to their unfrozen, uncapped defaults. Both `wic-roll` and `wic-reroll` elements follow their [reset rules](#resetting-and-removing-wic-roll-and-wic-reroll-elements).
   - [Removers](#wic-cloner-remover) that remain paired lose any `.error` caused by a `count` failure.
   - [Increments](#wic-increment) return to their unfrozen state with a count of zero and their [default bounds](#evaluating-the-increment-limits). [Decrements](#wic-decrement) continue to follow their pairing rules.
   - [Pickers](#removal-and-reset) release their assignments and close their menus.
5. Reenable reactive expression evaluation while freeze evaluation remains disabled, then call `flush()` to let instance states, counter and tally contributions, colors, `wic-show` values, limits, locks, and corresponding DOM effects settle.
6. Reenable freeze evaluation and call `flush()` again to let its resulting state changes and DOM effects settle. Remaining summary mirrors automatically reflect the DOM changes caused by resetting instance state. Allow those mirror updates to settle.
7. Reenable WIC click handling. Reset is complete.

The automatic ID counter is not reset; future automatic IDs continue from its current value.
Reset does not clear exclusions recorded by summary-cycle detection. Summary elements previously excluded from mirrored HTML remain excluded.

## wic-debug

Before initial template expansion, WIC evaluates only the first `wic-debug` present in the document, in document order. If its `keep-configurations` setting is active, that evaluated element remains in the document and all other `wic-debug` elements are removed. Otherwise, all `wic-debug` elements are removed. The saved debug settings are not reevaluated during template expansion, runtime cloning, or reset.

Attributes in this element turn a feature on or off. Trim leading and trailing whitespace from each present attribute value before evaluation. A bare attribute or an empty trimmed value is true, as are the trimmed values `"true"`, `"t"` and `"1"`. An absent attribute and every other trimmed value are false. If `keep-configurations` is true, write each true setting's trimmed value back to its attribute on the retained element; leave false settings' values as authored.

### `keep-configurations`

With this setting active, WIC displays saved strings on templates and clipboards and accepted configuration on receivers. WIC ignores runtime changes to these attributes and continues using its saved configuration. Internal defaults are not written into configuration attributes.

On retained templates and clipboards, WIC shows the strings available for copying, including their dynamic parameters and copy addresses. In the [template arguments example](#template-arguments), the template retains `colors="shine: color > 0"` while the instance `first` shows `colors="shine: red > 0"`.

On each receiver, WIC writes the final accepted expression or list to its attribute after [all substitutions and validation](#preparing-expressions-and-lists), including list precedence. For example, a receiver in scope `team-blue` displays `team_blue_gold < 1` for the expression `@_gold < 1`.
Discarding an expression that occupies an entire attribute removes that attribute. Discarding an expression within a list removes only its list item, preserving the remaining accepted items.

### `state-change`

When active, WIC logs the source element, the state that changed, and its new value. For a `wic-roll`, WIC logs changes to its applied limits and active contributions. WIC also logs every [generation](#generating-a-result) with the generating `wic-roll` as the source and the number generated, even when consecutive numbers are equal. For a `wic-increment`, WIC logs changes to its applied bounds, active contributions, count, and `locked` and `frozen` states.

## wic-settings

`wic-settings` supplies document-wide WIC settings. WIC evaluates only the first `wic-settings` in document order at startup, after evaluating [`wic-debug`](#wic-debug) and before discovering templates.

When [`keep-configurations`](#keep-configurations) is active, WIC retains the evaluated element and removes all other `wic-settings` elements. When the setting is inactive, WIC removes every `wic-settings` element.

### `@` and `$` substitution

The `@` attribute sets the substitution string for [scope parameters](#scope-parameters), and `$` sets it for [index parameters](#index-parameters). The accepted index string also supplies the names of the bare attributes that control index advancement. An absent or empty attribute uses its default string. With `<wic-settings $="👩‍💻"></wic-settings>`, `👩‍💻` is the index substitution string and a bare `👩‍💻👩‍💻` selects the second-nearest index scope.

Each substitution string can contain multiple Unicode code points. WIC rejects a nonempty setting containing any of these characters because they are part of expression, copy, or selector syntax.

- ASCII letters (`a`–`z` and `A`–`Z`), ASCII digits (`0`–`9`), and `_` form identifiers such as counter labels. Digits, `.` and `_` are used in decimal literals, and `.` also introduces CSS class selectors.
- `-`, `+`, `*`, `/`, `^`, and `%` are used in arithmetic operators. `?`, `!`, `&`, `=`, `|`, `>`, and `<` are used in conditional, logical, or comparison operators.
- `(` and `)` group expressions and function arguments. `,` separates arguments and CSS selectors, `;` separates configuration list entries, and `:` separates labels from expressions and also appears in conditional expressions and CSS pseudo-selectors.
- `{` and `}` enclose [copy addresses](#copy-addresses). The colon inside the braces separates the ID from the attribute name.
- `'` and `"` quote strings, and `\` escapes characters in strings and selectors.
- `#` introduces CSS ID selectors, `[` and `]` delimit attribute selectors, and `~` is used in sibling and attribute selectors.
- Whitespace separates syntax tokens and serves as the CSS descendant combinator.

WIC logs a configuration error for each invalid setting and uses the corresponding default. It then checks the effective pair of strings, including any defaults. If the strings are equal or either is a prefix of the other, WIC logs a configuration error and uses both defaults.

# Recursive copies

A picker or summary can copy a source instance that contains another picker or summary. For example, suppose instance A contains a picker that displays B, and instance B contains a summary that mirrors A. Copying B would include the summary's mirror of A, which would include the picker displaying B again.

A `selector` match is ineligible if the matched instance contains the picker or summary that supplied the selector at any depth. WIC skips that match and continues with the other matches. For a summary, WIC applies this rule before choosing the outermost eligible sources.

Before inserting or updating a copy, WIC checks the source instances for the copies that would be present after the change, including summary mirrors, options in open menus, and filled slot displays. For each picker or summary making a copy, WIC checks which prepared pickers and summaries its source contains at any depth. WIC repeats the check with the sources being copied by each of those elements. Finding the same element twice on one chain is a cycle. WIC logs an error and prevents recursive copying.

For a cycle consisting of summaries, WIC omits every participating summary from mirrored HTML. The omissions persist if the cycle disappears and through reset.

For a cycle involving a picker, WIC omits only the copy that would complete the cycle, whether it is a menu option, a filled slot display, or a summary mirror. The picker or summary making that copy still displays its other eligible sources.

# Clicks

A template instance is eligible to receive clicks if and only if it had a `selectable` attribute after WIC applied [template defaults](#template-attribute-defaults). The instance remains eligible even if WIC discards the expression. Its current [behavior states](#instance-states) determine whether a click can change its selection.
Starting with the clicked element and proceeding through its ancestors, WIC chooses the first element eligible to receive clicks as the click’s only WIC target. That element remains the target even if it currently cannot perform its action; WIC does not try an ancestor instead.
Enable user click capture after the initial state changes and DOM effects, including those caused by freeze expressions, have settled.

# Errors

Error and warn logs must contain the actual source DOM element as `source`. When an error originates in an attribute, they should also contain the attribute name, the attribute original value. Include the offending part of the value when it can be identified. A missing attribute value is `null`; an authored empty value remains an empty string.
Every configuration error detected by WIC, including runtime errors, must be logged

Configurations whose reactive state never settles are designer errors. WIC does not implement detection of nonsettling reactive updates. Solid may provide diagnostics, but detection and reporting are not guaranteed.
