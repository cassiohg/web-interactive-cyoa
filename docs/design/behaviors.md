This is a technical guide on how to implement the project objectives. It defines required and permitted behavior, in terms of the technology being used in the project, including behavior necessarily implied by those definitions. Other behavior is unsupported.
[code ideas](code-ideas.md) provides code ideas as examples in how to implement the behaviors defined here. Don't take those codes as complete or exhaustive to fulfill a behavior, but a feasibility study.

# Runtime

In order to allow full artistic freedom to CYOAs, the project produces a JavaScript bundle that can be imported in a HTML page and it will read the contents of the page in order to apply recognized configuration which will only produce effects directly related to the behavior state of instances. Designers need no package manager. Nothing is exported from this project.

This project is structured as a npm project. Vite is used to compile and produce the distributed code. Vite library entry is `src/index.ts`; the output is a minified IIFE at `dist/wic.min.js` that bundles Solid 2.

Solidjs v2 is used as the reactivity framework as it provides a reactivity graph based on signals used inside callbacks that are run when the signals, being read inside them, change in value.
[jse-eval](https://www.npmjs.com/package/jse-eval) provides expression parsing and evaluation. This pacakge has two main functions, a `parse()` that reads string containing a expression returning a tree data structure and `evaluate()` that iterates over the tree structure and applies the operations between the operands.

WIC’s minimum supported Google Chrome version is 132, released in January 2025. All required WIC behavior must work in that version without experimental browser flags.
WIC uses the latest available versions of its dependencies compatible with the framework and browser requirements defined here, including Solid 2 and support for Chrome 132.

Vite serves the root [index.html](../playground/index.html) as an exercise page and builds the library. That HTML is designer markup for exercising WIC, not consumer application code. Dependency and generated-file conventions belong to the [development guide](development.md#tooling-and-code-conventions).

# Template expansion

Templates should be defined using HTML template tags with an "id" attribute. The id should be the tag name of elements that will become the template's instances. Ids should not start with `wic-` because this should be reserved for WIC provided HTML elements.

WIC discovers template definitions once before initial expansion, using `document.querySelectorAll('template[id]')` and saving the results in one document-level lookup. Definitions may be nested inside ordinary document elements, including replacement markup, but must be reachable by that query. The query does not enter native template content, and expansion does not trigger further definition discovery. WIC matches the saved IDs to browser-normalized instance tag names; declaration order does not affect recognition.

When WIC first reads a template, it saves its ID, attributes, and unexpanded content. All subsequent expansions, including runtime cloning, use that saved definition. Placeholder replacement and dynamic-parameter substitution operate on copies, preserving the saved template.

After cloning the content of a template to become the instance's content, "placeholder" elements inside the template should be replaced by the contents of the instance's `replacement` element that have matching value for attribute `for`. Only direct `replacement` children of the current instance are sources for its template scope.
A `replacement` or `placeholder` without `for` attribute is ignored. If several direct `replacement` share a `for`, the last one in DOM order wins. A template may have several same-for placeholders, each receives a deep clone of the source's content. When no replacement matches, WIC removes the placeholder wrapper and promotes its own children as default content. Thus same-for placeholders may offer different defaults while using the same supplied replacement when present.

Placeholder replacement happens before nested instances are expanded. A parent can therefore forward content by placing one of its placeholders inside a replacement intended for a nested instance:
```html
<template id="my-day">
	<my-choice>
		<replacement for="title">
			<placeholder for="first-title">Rope</placeholder>
		</replacement>
	</my-choice>
</template>

<template id="my-choice">
	<h2><placeholder for="title">Untitled choice</placeholder></h2>
</template>

<my-day>
	<replacement for="first-title">Tent</replacement>
</my-day>
```

`my-day` first resolves `first-title` while preserving the surrounding `replacement for="title"`. The nested `my-choice` then reads that surviving direct replacement and resolves its own `title` placeholder. Alternating placeholder and replacement layers forward content through nested template scopes without an extra scope attribute.

Every placeholder already in a cloned template scope belongs to that template, including one inside a replacement for a nested instance. The nested expansion then establishes the nested scope from the surviving replacement elements.
Template attributes, except `id`, are copied to the instance, unless it is an attributed the instance already has, in which case the instance attribute value will remain untouched.
If the instance doesn't have an id, an automatic id should be given to it. This supplies an instance identity and allows local scopes to be defined by concatenating parent id to child id.

In order to prevent infinite expansions, WIC limits the current expansion path to 100 active template invocations in total, shared by all saved templates and counting the first instance as 1. This is because predicting whether an expansion would be infinite is too complex.
An invocation remains active until expansion of its descendants finishes. The limit applies to direct and indirect nesting, including instances introduced through supplied replacement content. Ordinary HTML containers do not count toward the limit.
If starting an invocation would exceed this limit, WIC logs an error stating that the template nesting limit was exceeded. Its source is the element of the 100th active invocation, regardless of its template; the error also contains the saved template ID of the refused 101st invocation. The refused invocation remains unexpanded and unregistered. The limit applies even when the expansion would otherwise finish.
Expansions already started are retained. Completed sibling branches do not consume each other's allowance, and later independent expansions, including runtime cloning, are checked against their own active paths. Exceeding the limit does not invalidate saved definitions.
WIC performs no separate search for template cycles. Only invocations reached during expansion count toward the limit: unused definitions, defaults discarded by replacement, and nested native template content do not trigger nesting-limit errors.

# Expressions

Several configurations expect expressions to return either a boolean, numeric or string value. Expressions should be defined by the designer as a valid JavaScript expression. The values that can be used in expression are numbers, true or false, strings and the following:
1. Instance state: instance states `selectable`, `locked`, `forceSelected`, `hidden`, `frozen` and `selected` can be used as function calls in the expressions. The states are to be resolved to the current state value from the target instance. The function call should expects a single parameter, the target instance id. Example: `selectable("my-day1")`. Instance-state calls are validated whenever they are evaluated. If the target instance does not exist, WIC logs an error identifying the function, its resolved target ID and the reason for failure, and makes the containing expression invalid for that evaluation, as for an invalid [expression copy](#copying-expressions). The configuration using that expression follows its defined invalid-expression behavior.
2. Counter labels: they can be used as variables inside expressions. Labels are to use current counter value when resolving an expression. Counter labels cannot be any of the instance state function calls, `copy`, `round`, `ceil` and `floor`, to prevent conflicting with other features.
3. Copied expression: a copy macro can be placed inside the expression. The copied expression should be resolved locally in the receiving expression.

The target ID argument of instance-state functions and both arguments of copy(id, attribute) are converted to strings using JavaScript String(value) after evaluation and before target lookup.

Every expression should be parsed and the data structure, produced by parsing it, saved, so that data structure can be used by a copy macro inside another expression and be evaluated in the expression that calls the copy. An object will be kept with all parameters that can be used inside expressions so it can be use in any expression as their accessible context.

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
And it needs exponential added to it. Designers can use either `**` or `^` in the syntax. A single `&` and `|` binary operators are added as a duplicate form of logical AND and OR. Adding operations that use symbols of operations that jse-eval already have must be done last. This is how to add syntax to jse-eval:
```javascript
import { jsep, addBinaryOp } from 'jse-eval'
addBinaryOp('**', 11, true, (a, b) => a ** b)
addBinaryOp('^', 11, true, (a, b) => a ** b)
addBinaryOp('|', 1, true, (a, b) => a || b)
addBinaryOp('&', 2, true, (a, b) => a && b)
```

The parsed tree data structure nodes are all objects. If a node that is not allowed is found, the node is logged as an error and the expression is considered with an error. Therefore, a tree search has to be execute in the data structure. The only allowed nodes are:
1. with attribute `type` being `"Literal"`, `"Identifier"`, `"BinaryExpression"`, `"UnaryExpression` or `"ConditionalExpression"`.
2. with attribute `type` being `"CallExpression"` and `callee` node having attribute `type` being `"Identifier"` and attribute `name` being any of `"selected`, `"selectable"`, `"locked"`, `"forceSelected"`, `"frozen"`, `"hidden"`, `"copy"`, `"round"`, `"floor"` or `"ceil"`.
   - If `callee.name` is `"copy"` then `arguments` array must be of length 2.
   - If `callee.name` is `"round"`, `"floor"` or `"ceil"`, then `arguments` array must be of length 1 or 2.
If an error happens when parsing an expression, or if the parsed expression tree is invalid, the whole expression is unusable, therefore, the whole expression is discard.
An expression can be considered invalid if it makes a function call that is not part of WIC or if the function returns an error.
When an expression is found invalid, WIC logs an error showing the element, the attribute, the whole expression string including the list item if it belongs to one, and the reason why it became invalid.

# Rounding divisions

3 rounding functions are provided in the root context for expressions. They receive 2 arguments, the number to be rounded and an optional integer, greater then or equal to zero, defaulting to zero, for the decimal precision where rounding happens:
- `round(number, precision)`
- `floor(number, precision)`
- `ceil(number, precision)`

For precision d, each rounding function multiplies the number by 10 ** d, applies the corresponding JavaScript function (Math.round, Math.floor, or Math.ceil), and divides the result by 10 ** d. JavaScript floating-point effects are preserved.
Invalid arguments invalidates the expression they are in.

# Counters

Counters are numeric values that can be accessed inside expressions and are the result of the sum of `selected` contributions from instances that are selected at the same time.
In order for expressions to be reevaluated when a counter value changes, the counter values are implemented using solid signals and the expressions context receives the signals getter functions. A signal is read by calling its getter function but a counter is read as a variable. This difference can be resolved by passing, as an expression context, an object where each signal is a property defined using JavaScript `Object.defineProperty()` `get` attribute that becomes the signal getter function so that function will be called when that property is looked up.

Because designers don't have to declare a counter creation, any contribution to a counter creates it, with default value being the first contribution if it doesn't already exists. Access to a counter never contributed to returns zero without creating it.
When the value of a counter overflows, an error is logged and the counter is allowed to hold value `infinity` or `-infinity`.

# Instance attributes

WIC configuration attributes should be saved after parsing, and after having invalid expressions removed, to allow for a reset to the initial state of the whole page. Then attributes are removed from final HTML so users can't see them.

## List attributes

These attributes are a list of items separated by semicolon `;`. If an item is invalid it is removed from the list.
If a quoted string is not closed before the end of the attribute value, the current list item—including all remaining text—is invalid and discarded, and an error is logged. Semicolons within that unterminated string are not list separators. Previously completed valid list items are preserved.

### Selected

A selected instance can add a numerical contribution to labeled counters by having a list of contributions defined in the attribute `selected`.
One item in the list is defined by a counter label followed by `+=` and then followed by an expression that should always resolve to a number to contribute to the sum total of that label it is paired with.
A counter label must be a valid javascript identifier.
If the expression has been discarded, the contribution is discarded.
If the expression is invalid or resolves to a value that isn't a finite number, the contribution should be considered zero and an error is logged showing the source element, attribute, item label where it happened and the resolved value, if it had one.
When the expression resolves to a different number, while the instance remains selected, the contribution should update its counter, undoing the previous contribution (or applying the difference between the previous and the current contribution).

Example:
```html
<my-day selected="gold += -2; wood += 4 + bonus; copy('my-day2', 'selected'); hoursWorked += tired ? 2 : 4"></my-day>
```

### Exclusive

The list of mutually exclusive groups is defined in attribute `exclusive`.
Each item is a group name the instance in participating. A group name must be a valid javascript identifier.
When the instance becomes selected, all other instances, belonging to each mutual exclusive group in the list, are to become deselected, but it happens in a lower precedence to their own `force-selected` and `freeze` behaviors. First the other instances are attempted to become deselected, deselecting them if possible, then this instance becomes selected, in order to try to maintain a maximum of only 1 choice currently selected, because deselection has to consider higher precedence behavior states of each instance in the group.
Each deselection and the selection should happen inside the same solid2 callback, so the game signal changes are all seen at once, instead of a sequence of changes.
If a group name is paired with an optional expression, added after a `:` following the group name, while the expression resolves to a not truthy value, the instance does not participate in that group anymore, so when another choice in the group gets selected it doesn't deselect or when itself becomes selected the other choices don't deselect.
If the expression has been discarded, the group is discarded for the instance, as if wasn't in the list. Invalid or discarded expressions should be considered false.

Example:
```html
<my-tool exclusive="right_hand; weapon : a > 2; tool : b == 4 && cd+2 < 5; copy('my-week1', 'exclusive')"></my-tool>
```

### Colors

The list of colors is defined in attributed `colors`.
Each item is a class name, followed by `:` and then followed by an expression. Class names containing `:`, `;`, or quotation marks must be quoted. Quoted names use single or double quotes, with JavaScript string-literal escaping. The first unquoted `:` separates the name from its expression. Semicolons inside quoted strings do not separate list items.
Each class is applied to the instance when its paired expression resolves to a truthy value and removed when falsy. If the expression has been discarded, the class is discarded from the list. Invalid or discard expressions should be considered false.

The class names `selected`, `unselectable`, `locked`, `forceSelected`, and `frozen` are reserved for instance states and if a configured class name is ant of them, log a configuration error and skip that item.

## Instance states

Each instance behavior state is configured by an expression defined for an attribute.
The attributes are: `selectable` controlling `selectable` state, `lock` controlling `locked` state, `force-select` controlling `forceSelected` state, `freeze` controlling `frozen` state and `hide` controlling `hidden` state.
Another state is the `selected` state, which is not an attribute and is controlled by the player selecting, or deselecting it, through clicks, and the value of the other states.
If the expression is invalid, discarded, an empty string, the attribute is undefined or attribute value is undefined, the state assumes their default value.

States should be implemented as a Solid 2 signal and their behavior should be implemented using Solid 2 `createEffect()` and `createMemo()`. Expression evaluation will happen inside these memos and effects, so their execution will be triggered by solid 2 reactivity graph.

While an instance `selected` state is true, it receives class `.selected`. Default value is false.

While `selectable` expression is falsy, `selectable` state should be false, the instance `selected` state should remain false, clicks don't toggle its selected state and it should receive class `.unselectable`.
While `selectable` expression is truthy, `selectable` state should be true, the instance can receive clicks to toggle its selected state and it should lose its `.unselectable` class. The selectable state defaults to false only when both `selectable` and `selected` attributes were absent after template attributes were applied and before configuration validation. Otherwise, it defaults to true. This attribute presence is saved for the instance's lifetime; discarding an invalid expression or removing configuration attributes does not change the default. Higher-precedence states still apply.
For example, an instance with `id="choice1" selectable="("` remains eligible for clicks even though its invalid expression is discarded. Its selectable default is true, so `selectable("choice1")` returns true unless a higher-precedence state makes it false. The discarded expression is unavailable to `copy("choice1", "selectable")`, so that copy call is invalid.

While `lock` is truthy, `locked` state should be true, the instance selected state should remain false, even if `selectable` is truthy, clicks don't toggle its selected state and it should receive class `.locked`. `selectable` state should resolve to false.
While `lock` is falsy, the instance can receive clicks to toggle its selected state and it should lose its `.locked` class. Default value is false when attribute is absent.

While `force-select` is truthy, `forceSelected` state should be true, the instance selected state should remain true, even if `lock` is truthy or `selectable` is falsy, clicks can not toggle its selected state and it should receive class `.forceSelected`. `selectable` state should resolve to false.
While `force-select` is falsy, `forceSelected` state should be false. the instance can receive clicks to toggle its selected state and it should lose its `.forceSelected` class. Default value is false when attribute is absent.

While `freeze` is truthy, `frozen` state should be true, the instance receives class `.frozen`, its `selected`, `locked`, and `forceSelected` states retain their current values and their corresponding `.selected`, `.unselectable`, `.locked`, and `.forceSelected` classes remain unchanged. The `colors` configuration cannot add, remove, or replace its class while frozen. Clicks cannot toggle selection while frozen. `selectable` state should resolve to false.
While `freeze` is falsy, `frozen` state should be false, `.frozen` is removed and state and colors behavior resume using the current game state. Default value is false when attribute is absent.

While `hide` is truthy, `hidden` state should be true, the instance element should receive attribute `hidden`.
While `hide` is falsy, `hidden` attribute should be omitted. Default value is false when attribute is absent.

State precedence order is `frozen` > `forceSelected` > `locked` > `selectable`. `hidden` is independent from any other state. State expressions are considered true whenever they resolve to a truthy value. During instance initialization, the initial `locked`, `forceSelected`, `selectable`, and `selected` states, and their effects, and `color` classes should be calculated and applied until the initial game state settles before evaluating any `freeze` from any instance. After the required pre-freeze settling phase, freeze expressions participate in normal Solid reactivity.

WIC does not guarantee an evaluation order across instances or choose between otherwise-valid settled outcomes.

# Copying

A copy macro function can be placed inside expressions or as standalone list items. Copy calls use the format `copy(id, attribute)`.
Copy cycles are prohibited. When a cycle is found, the whole cycle should be logged to the console as an error, and every copy call participating in that cycle is invalid. Cycles are identified during evaluation, by tracking the active copy chain.
Invalid copy calls log an error showing its resolved arguments and the reason why it became invalid.
A copy call is invalid if its target element or attribute does not hold valid content of the type required where the call is used, if the target is not found or if the target is invalid.

## Copying expressions

When a copy is defined inside an expression, each argument could also be expressions that are evaluated in the receiving context and their current values determine the target element and attribute.
The call copies an expression from an attribute of a target instance that is an expression or from a wic-clipboard attribute whose name starts with `expression-`.
State defaults do not supply expressions for copying. A discarded expression is unavailable as a copy target even if the corresponding state has a default value.
Copy calls are validated whenever they are evaluated. An invalid copy makes the containing expression invalid for that evaluation. Reevaluation follows normal Solid dependency tracking. WIC does not schedule reevaluation because a copy failed or because its target appeared. If the copy is evaluated again, its current arguments and the available target configuration determine whether it is valid.

## Copying lists

When a copy is used as a standalone list item, each argument must be a string literal. The call copies a whole list from a WIC list attribute of a target instance or wic-clipboard attribute whose name corresponds to the list item type the call was made.
If a copied item is also defined locally in the list, the locally defined item takes precedence over the copied one. If there are more than one copies that return the same item, the last copied item takes precedence.
If a copy is invalid, the item is invalid and removed from the list, therefore copy validation happens during list item validation.

# Reactivity

Counter and instance-state reads establish dependencies when performed during tracked evaluation.
A copy’s arguments and copied expression execute in the receiving expression’s tracking context. Their reactive reads therefore become dependencies of the receiver.
Dependencies follow the reads actually performed during evaluation, including conditional branches.
Ordinary saved-configuration storage and DOM operations do not automatically become reactive.
Solid’s batching and settling govern when resulting state changes and DOM effects become observable.
Target availability for expression copies and instance-state functions is not a reactive dependency. A target appearing or being removed does not itself schedule reevaluation, and a failed call does not schedule a retry. Changes to tracked counters or instance states caused by those operations can still trigger reevaluation. Whenever reevaluation occurs, each call is validated using its current arguments and the instances and configuration then available.

# Dynamic parameters

`wic-debug` does not participate in dynamic-parameter substitution.
Attributes that expect a WIC-defined set of values do not participate in dynamic-parameter substitution. The `wic-cloner` `limit` attribute is also excluded.

WIC attribute values, and the `id` attribute, in wic elements and instances, may contain dynamic parameters that start with `@`. That symbol should be replaced by the ID of the closest parent element, not considering itself, that has an attribute called `scope`, replacing each `-` by a `_`, followed by the separator `__`. This is to try to make these parameters unique in the whole webpage, creating the appearance that they only existing in a local scope, when in reality they are being elongated to become more specific. Example:
```html
<my-month id="month1" scope>
	<my-week id="@week1" scope>
		<my-day id="@day1" selected="@hours += 2"></my-day>
		<my-day id="@day2" selected="@hours += 2"></my-day>
		<my-day id="@day3" selected="@hours += 2"></my-day>
	</my-week>
</my-month>
```
Should become:

```html
<my-month id="month1" scope>
	<my-week id="month1__week1" scope>
		<my-day id="month1__week1__day1" selected="month1__week1__hours += 2"></my-day>
		<my-day id="month1__week1__day2" selected="month1__week1__hours += 2"></my-day>
		<my-day id="month1__week1__day3" selected="month1__week1__hours += 2"></my-day>
	</my-week>
</my-month>
```
Scopes can be nested and for a dynamic parameter to be unique in the outer scope, it should start with as many `@` symbols as the height of the target outer scope. Example:
```html
<my-month id="month1" scope>
	<my-week id="@week1" scope>
		<my-day id="@@day1" selected="@@hours += 2"></my-day>
		<my-day id="@@day2" selected="@@hours += 2"></my-day>
		<my-day id="@@day3" selected="@@hours += 2"></my-day>
	</my-week>
</my-month>
```
Should become:
```html
<my-month id="month1"scope>
	<my-week id="month1__week1" scope>
		<my-day id="month1__day1" selected="month1__hours += 2"></my-day>
		<my-day id="month1__day2" selected="month1__hours += 2"></my-day>
		<my-day id="month1__day3" selected="month1__hours += 2"></my-day>
	</my-week>
</my-month>
```
This substitution should run before parsing expressions, contributions and mutual exclusion groups.
If the `scope` attribute is being held by an element without an ID, an automatic ID is given to it.
If the amount of `@` is too big that for the amount of found parents, the replacement should use an empty id and an error should be logged to console. `scope` attribute is WIC protected and it ignores its own value but it if any value is defined for it, a warning is logged.
For non-WIC elements, an attribute called `wic-dynamic` can be provided as a list of attribute names separated by `;`.Within each listed attribute’s value, WIC replaces every sequence of one or more consecutive @ symbols according to the scope rules above.
If the designer intentionally defined duplicate IDs in their webpage or if they define an id that, after replacement, becomes duplicate or if they define a configuration parameter that unintentionally is reproduced by dynamic replacements, these are problems they would have to solve themselves.

# Automatic ID

Automatic ID are in the format `<tag name>_<incrementalNumber>`, where incrementalNumber is shared across all tag names. Examples: `section_1`, `my-choice_2`, `h_3`.

# Execution order

1. Read `wic-debug` configuration and apply the removal rules defined in [wic-debug](#wic-debug).
2. Perform template expansion and dynamic parameters replacement. Expand each instance before substituting its attributes, and resolve its scope ID before processing descendants. Collect the reached instances and WIC-provided elements for subsequent configuration processing. Remove each processed `scope` or `wic-dynamic` attribute during this step unless the saved `keep-configurations` setting is active.
3. Read and parse configuration from the collected elements. Validate configuration syntax and make parsed configurations available for cross-element validation, including standalone list copies. Save accepted configuration and apply the configuration removal or `keep-configurations` rules. Validation that depends on expression evaluation happens when the expression is evaluated, according to its defined rules.
4. Prepare the shared counter state and create and register the state signals for every instance being initialized. Complete configuration and instance-state registration before evaluating reactive expressions, so references to other instances and configurations can find their targets.
5. Set up reactivity for instance states, counter contributions, mutual exclusion groups, colors, and reactive WIC-provided elements. Evaluate saved parsed configuration inside Solid’s reactive computations. Counter and instance-state reads establish reactive dependencies. Later evaluations use saved configuration without rereading configuration attributes or reparsing expressions. Keep freeze expressions for instances being initialized disabled during this step.
6. Allow the initial instance states, counter contributions, colors, and corresponding DOM effects to settle before evaluating any freeze expression from the instances being initialized. Then enable those freeze expressions and allow their resulting state changes and DOM effects to settle.
7. Initialize WIC-provided elements that use CSS selectors and evaluate those selectors after instance states and their DOM effects have settled. Summary initialization additionally waits for the window’s `load` event.
8. After initial setup and all resulting state changes and DOM effects have settled, including those caused by freeze expressions, record the original settled WIC state as the reset baseline. Record it only once; clone initialization and resets must not replace it.
9. Enable user click capture.
10. When the player triggers a reset, restore the recorded baseline according to the [wic-reset](#wic-reset) procedure.

WIC begins initial template expansion after `DOMContentLoaded`. If a required native event has already occurred, initialization proceeds without waiting for it again. Initial document setup runs only once.
Runtime cloning applies steps 2–7 to the new subtree, reusing the saved template definitions and shared runtime state. Existing instances continue normal reactivity, and the delayed freeze initialization applies only to the new instances. Clone initialization does not reevaluate debug settings or replace the original reset baseline.

# Clicks

WIC determines an template instance’s click eligibility after template attributes have been applied and before configuration validation. A template instance with a selectable or selected attribute remains eligible even if validation later discards the attribute or its contents. This eligibility is saved for the instance’s lifetime. The same saved attribute presence determines the selectable default described in [Instance states](#instance-states). The instance’s current behavior states determine whether a click can change its selection.
Starting with the clicked element and proceeding through its ancestors, WIC chooses the first element eligible to receive clicks as the click’s only WIC target. That element remains the target even if it currently cannot perform its action; WIC does not try an ancestor instead.

# Provided elements

All WIC defined attributes, plus the id, of each element are saved and any time WIC needs to access them they are read from their saved values. After saving, WIC configuration attributes are removed from the final HTML. The id attribute and other non-configuration attributes remain in the DOM. Modifications to the HTML during runtime don't change saved values. 

## wic-clipboard

This elements can store as many configurations as a designer wants, one per attribute, so they can be targeted by copy calls. This element is inert, producing no behavior.
Attributes that hold configuration are recognized by name. Attribute names starting with:
- `expression-`: hold a WIC expression like an instance's state expression attribute.
- `selected-`: hold a list of contributions like an instance's `selected` attribute.
- `exclusive-`: hold a list of mutual exclusion groups like an instance's `exclusive` attribute.
- `colors-`: hold a list of class/expression pairs like an instance's `colors` attribute.

Unless `<wic-debug>` has `keep-configurations` enabled, WIC removes the wic-clipboard element after parsing and saving its configurations. Its child nodes, if any, replace it at the same position in the document. The saved configurations remain available to copy calls after the element is removed.
If an attribute value is not in the format the attribute name expects, the attribute and the value are discarded.

## wic-counter
 
This element shows the current value of a counter on its content. It expects `expression` attribute being an expression that will be evaluated to set its content value, updating it whenever the expression result value changes. If that attribute is absent, an error is logged. If the expression is invalid, or resolved to undefined, the content to be assigned is an empty string. It also supports the `colors` configuration, which behaves just like an instance's `colors` configuration. Example of how the content of a wic-counter could be defined:
```javascript
element.textContent = value ?? ""
```

## wic-cloner

This creates instances from a template during page runtime. This element will have attribute:
- `location` that receives a CSS selector to become the place where template instances will be placed. If the selector returns more than one node, use the first. If no target is found, the selector is invalid.
- `template` that should target a saved template, by id. If it doesn't target one it is considered invalid.
- `limit` expects an integer to limit the amount of template clones, created by it, that can exist in the document at the same time.
- `mode` expects either `"child"` or `"sibling"`, default is `"child"` for absent or invalid attribute, to define whether clones will be placed as child of, or sibling of, the element defined by `location`.
- `order` expects either `before` or `after`, default is `after` for absent or invalid attribute, to define whether clones will be placed as first or last child of the element defined by `location` when `mode` is `child` or immediately before or after the element defined by `location` when `mode` is `sibling`.

A user click triggers one instance creation at the defined `location`. Instances created by this element, including nested instances, should execute template expansion and everything after that as per [execution order](#execution-order) while existing instances continue normal reactivity.
A clone is the root instance created by one successful cloner action. Nested instances belong to that clone and do not count separately toward the cloner’s limit. Removing a clone also removes its nested instances.
While initializing a clone, the cloner ignores additional clicks. It resumes accepting clicks after initialization is complete.
Evaluation of the new instances’ freeze expressions is delayed until the game state settles. After those expressions are enabled, their resulting state changes and DOM effects must also settle before initialization is complete.
Keep the target chosen by the first evaluation of `location` while it remains in the document. When the cloner is clicked and its current target is missing or is no longer in the document, evaluate the saved selector again. While `location` is invalid, every click reevaluates it.
Invalid `location` or `template` creates no clones and class `.locked` is added to this element. If `location` becomes valid and `template` is valid, `.locked` is removed and cloner is ready to work. Invalid `template` logs an error.
If limit is present, convert its value using Number(). Accept the result if Number.isInteger() returns true; otherwise, log an error and discard the limit. Without a limit, the cloner can create infinite clones.
While the amount of existing created clones is equal, or greater than, the set limit, the class `.locked` should be applied to this element.
When `<wic-reset>` resets the game, all clones should be removed and the limit counter should return to 0.
WIC performs removal cleanup only for removals it initiates. When WIC removes a cloner, directly or as part of a removed subtree, it also removes all clones created by that cloner. External DOM removals do not trigger WIC cleanup.
Cloners must not insert clones into a summary’s shadow tree, including its authored content and mirrors. Validate the actual insertion point for both child and sibling modes, including when reusing a retained location target.

## wic-cloner-remover

This element has attribute `for` to target a paired `<wic-cloner>`. Target is evaluated at element initialization.
If it has no target, the target doesn't exist or is not a  wic-cloner, it remains unpaired and it gets the class `.locked`.
Attribute `order` expects either `first` or `last`, default `last` for invalid or absent attribute, that means first or last created clones to be removed when this element is clicked.
Removed instances remove their registered behaviors and associated data, withdraw their active counter contributions, and allow the remaining game state to update through normal reactivity. If the instance has already been removed by something external to WIC, it cleans up that retained clone before removing one still in the document.
While there are no retained clones, the class .locked is applied to this element.
Saved wic-clipboard configurations created inside a clone belong to that clone. When WIC removes the clone, it also deletes those configurations, even if their clipboard elements were already removed during initialization. Later expression-copy evaluations targeting those configurations follow the normal missing-target rules.

## wic-summary

Displays live HTML copies of selected instances.
Its `selector` attribute receives a CSS selector that identifies instances to include. Each included instance is called a source instance, and its copy is called a mirror. The selector is evaluated at element initialization. The selector search root is the document. Missing or invalid selector logs an error and selects no instances, so the wic-summary will initialize with nothing to mirror.
Authored content inside a wic-summary is preserved and displayed before its mirrors.
During summary initialization, WIC attaches a shadow root to the wic-summary element and moves its authored child nodes into it. Mirrors are appended to that shadow root, after the authored content.
At summary initialization, WIC records the document-level CSSStyleSheet objects from document.styleSheets followed by document.adoptedStyleSheets, preserving the order within each collection, and creates an independent snapshot of each stylesheet’s rules and stylesheet-level settings for use in the summary. The recorded set and all snapshot data remain fixed for the lifetime of the summary. Later changes to the recorded objects do not update the captured snapshots. A replacement stylesheet object is not added to the recorded set, even if it belongs to the same `<style>` or `<link>` element. Removing the originating element does not remove the corresponding stylesheet snapshot from the summary. These restrictions apply only to the separately captured stylesheets. `<style>` and `<link rel="stylesheet">` elements within mirrored content follow the normal attribute and content synchronization rules; their styling effects follow normal browser behavior and may change independently of the captured snapshots. CSS is evaluated within the summary’s shadow tree according to normal Shadow DOM scoping. Captured data remains fixed while CSS continues to respond normally to changes in the rendering environment. WIC does not wait for pending stylesheets. If WIC cannot read or reproduce a stylesheet included in the recorded set, it logs an error, skips that stylesheet, and continues initializing or updating the summary using the remaining snapshots.
Mirrored instances and WIC-provided elements remain inert: their contents are synchronized without initializing their own WIC behavior.
Only matching instances outside templates and outside wic-summary are eligible. If both a parent instance and a nested instance match, only the outermost matching instance receives a separate mirror, because that mirror already includes its descendants.
Mirrors appear in the same document order as their source instances.
Mirrors include the source instance’s content, including nested wic-summary.
Changes to source instance’s attributes and content must propagate to every affected mirror, including through nested summaries. The hidden attribute and the WIC state classes `.frozen`, `.forceSelected`, `.locked`, `.unselectable`, and `.selected` are not copied to the mirror’s root element. Summary propagation starts immediately upon detecting a change, allowing the natural time needed for detection and propagation.
Synchronization applies regardless of what caused the source DOM change. State changes that produce no DOM changes are not mirrored.
Each mirror is hidden while its source instance is deselected and unhidden while that instance is selected. This controls visibility of the entire mirrored subtree. Selecting a nested instance does not independently reveal the mirror while its source instance remains deselected.
When a `<wic-cloner>` adds matching instances, the summary applies the same eligibility and ancestor-filtering rules to them. Any new mirrors are inserted in document order. Additions inside an existing mirrored subtree are reflected through its normal content updates.
When `<wic-cloner-remover>` removes a source instance, its corresponding mirror is removed.
Recursive mirroring is not allowed. If a summary cycle is found, an error is logged and all summary elements participating in that cycle are omitted from the mirrored HTML. Summary elements omitted from mirrored HTML because of a cycle remain omitted even if the cycle later disappears. A reset does not clear exclusions recorded by summary-cycle detection. Summary elements previously omitted from mirrored HTML remain omitted.

## wic-reset

When clicked, this element restores the original settled WIC state of the remaining instances and provided elements, including values retained by freezing, subject to the reset rules below. This baseline is recorded once after initial setup and all resulting state changes and DOM effects have settled, including those caused by freeze expressions. Runtime changes and subsequent resets do not replace the baseline.

Reset proceeds in this order:
1. Remove all instances created by cloners, including their nested instances, following the normal removal cleanup rules. Remove their registered behaviors, associated data, saved configurations and IDs, and withdraw their active counter contributions. Summaries remove the corresponding mirrors. Each remaining cloner's clone count returns to zero.
2. Restore the recorded original settled WIC state of the remaining instances and provided elements, including values retained by freezing.
3. Allow the resulting game-state changes and DOM effects to settle. Summaries remove the corresponding mirrors, while their remaining mirrors automatically reflect any DOM changes caused by resetting instance state.
4. Reevaluate each remaining cloner's saved `location` selector against the resulting document. Replace its previously retained target, even if that target remains in the document. Apply the normal location validation and locking rules. Reset is complete after the resulting DOM effects and mirror updates have settled.

The automatic ID counter is not reset; future automatic IDs continue from its current value.
Reset does not clear exclusions recorded by summary-cycle detection. Summary elements previously excluded from mirrored HTML remain excluded.

## wic-debug

Before initial template expansion, WIC evaluates only the first `wic-debug` present in the document, in document order. If its `keep-configurations` setting is active, that evaluated element remains in the document and all other `wic-debug` elements are removed. Otherwise, all `wic-debug` elements are removed. The saved debug settings are not reevaluated during template expansion, runtime cloning, or reset.

Attributes in this element turn a feature on or off. Trim leading and trailing whitespace from each present attribute value before evaluation. A bare attribute or an empty trimmed value is true, as are the trimmed values `"true"`, `"t"` and `"1"`. An absent attribute and every other trimmed value are false. If `keep-configurations` is true, write each true setting's trimmed value back to its attribute on the retained element; leave false settings' values as authored.

### `keep-configurations`

When active, WIC displays only accepted designer-supplied configuration in the HTML. Runtime changes to these attributes are ignored; WIC continues using its saved configuration. Internal defaults are not written into configuration attributes.
For list configurations, "final accepted values" means the effective list after invalid items are discarded, list copies are expanded, and precedence rules are applied. Expressions remain expressions rather than being replaced by their evaluated results.
Discarding an expression that occupies an entire attribute removes that attribute. Discarding an expression within a list removes only its list item, preserving the remaining accepted items.

### `state-change`

When active, when a instance state changes, logs instance id, the state that changed and the new value it has assumed.

# Errors

Error and warn logs must contain the actual source DOM element as `source`. When an error originates in an attribute, they should also contain the attribute name, the attribute original value. Include the offending part of the value when it can be identified. A missing attribute value is `null`; an authored empty value remains an empty string.
Every configuration error detected by WIC, including runtime errors, must be logged

Configurations whose reactive state never settles are designer errors. WIC does not implement detection of nonsettling reactive updates. Solid may provide diagnostics, but detection and reporting are not guaranteed.
