This is a technical guide on how to implement the project objectives. It defines required and permitted behavior, in terms of the technology being used in the project, including behavior necessarily implied by those definitions. Other behavior is unsupported. It also provides code ideas as examples in how to implement the objectives and the behaviors defined here. Don't take those codes as complete or exhaustive to fulfill a behavior, but a feasibility study.

# Runtime

In order to allow full artistic freedom to CYOAs, the project produces a JavaScript bundle that can be imported in a HTML page and it will read the contents of the page in order to apply recognized configuration which will only produce effects directly related to the behavior state of instances. Designers need no package manager. Nothing is exported from this project.

This project is structured as a npm project. Vite is used to compile and produce the distributed code. Vite library entry is `src/index.ts`; the output is a minified IIFE at `dist/wic.min.js` that bundles Solid 2.

Solid 2 is used as the reactivity framework as it provides a reactivity graph based on signals used inside callbacks that are run when the signals, being read inside them, change in value.

Vite serves the root [index.html](../playground/index.html) as an exercise page and builds the library. That HTML is designer markup for exercising WIC, not consumer application code. Dependency and generated-file conventions belong to the [development guide](development.md#tooling-and-code-conventions).

# Template expansion

Templates should be defined using HTML template tags with an "id" attribute. The id should be the tag name of elements that will become the template's instances. Ids should not start with `wic-` because this should be reserved for WIC provided HTML elements.

WIC discovers `template[id]` declarations throughout the document matches their IDs to browser-normalized instance tag names. Declaration order does not affect discovery, including nested templates declared after their instances.

After cloning the content of a template to become the instance's content, "place-holder" elements inside the template should be replaced by the contents of the instance's `replace-with` element that have matching value for attribute `for`. Only direct `replace-with` children of the current instance are sources for its template scope. A `replace-with` or `place-holder` without `for` attribute is ignored. If several direct `replace-with` share a `for`, the last one in DOM order wins. A template may have several same-for placeholders; each receives a deep clone of the source's content. When no replacement matches, WIC removes the placeholder wrapper and promotes its own children as default content. Thus same-for placeholders may offer different defaults while using the same supplied replacement when present.

Placeholder replacement happens before nested instances are expanded. A parent can therefore forward content by placing one of its placeholders inside a replacement intended for a nested instance:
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

`my-day` first resolves `first-title` while preserving the surrounding `replace-with for="title"`. The nested `my-choice` then reads that surviving direct replacement and resolves its own `title` placeholder. Alternating placeholder and replacement layers forward content through any nesting depth without an extra scope attribute.

Every placeholder already in a cloned template scope belongs to that template, including one inside a replacement for a nested instance. The nested expansion then establishes the nested scope from the surviving replacement elements.

Template attributes, except `id`, are copied to the instance, unless it is an attributed the instance already has, in which case the instance attribute value will remain untouched. If the instance doesn't have an id, an automatic id should be created in the format <template-id><instance counter>. Example: `my-day1`. This is to allow error logs to reference the element by an id and to allow local scopes to be defined by concatenating parent id to child id.

Templates recursion is not allowed. When found, an error is logged and the instances of all templates that participate in the recursion not expanded. Cycles must be identified in template definitions.

# Expressions

Several configurations expect expressions to return either a boolean, numeric or string value. Expressions should be defined by the designer as a valid JavaScript expression. The values that can be used in expression are numbers, true or false, strings and the following:
1. Instance state: instance states `selectable`, `locked`, `forceSelected`, `hidden`, `frozen` and `selected` can be used as function calls in the expressions. The states are to be resolved to the current state value from the target instance. The function call should expects a single parameter, the target instance id. Example: `selectable("my-day1")`. If an instance state function targets an instance that doesn't exist, the functions should return the default value for the respective state being.
2. Counter labels: they can be used as variables inside expressions. Labels are to use current counter value when resolving an expression. Counter labels cannot be any of the instance state function calls, `copy`, `round`, `ceil` and `floor`, to prevent conflicting with other features.
3. Copied expression: a copy macro can be placed inside the expression. The expression, found in the attribute of the target instance or wic-expressions, should replace the copy macro before resolving the final expression and the copied expression should be resolved locally in the receiving expression, as if it was fully defined by the designer in the original HTML.

Expressions will be evaluated using [jse-eval](https://www.npmjs.com/package/jse-eval) package. This library has two main functions, a `parse()` that reads string containing a expression returning a tree data structure and `evaluate()` that iterates over the tree structure and applies the operations between the operands. Every expression should be parsed and the data structure produced by parsing it saved, so that data structure can be used by a copy macro inside another expression and be evaluated in the expression that calls the copy. An object will be kept with all parameters that can be used inside expressions so it can be use in any expression as their accessible context.

jse-eval comes with several operators that WIC doesn't need. These are turned off:
- binary: `&`, `|`, `^`, `??`, `<<`, `>>`, `>>>`
- unary: `~`
- literal: `null`

That is how to remove syntax to jse-eval:
```javascript
import { jsep, addBinaryOp } from 'jse-eval'
jsep.removeBinaryOp('|')
jsep.removeBinaryOp('&')
jsep.removeBinaryOp('^')
jsep.removeBinaryOp('??')
jsep.removeBinaryOp('<<')
jsep.removeBinaryOp('>>')
jsep.removeBinaryOp('>>>')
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

# Counters

Counters are numeric values that can be accessed inside expressions and are the result of the sum of `selected` contributions from instances that are selected at the same time. In order for expressions to be reevaluated when a counter value changes, the counter values are implemented using solid signals and the expressions context receives the signals getter functions. A signal is read by calling its getter function but a counter is read as a variable. This difference can be resolved by passing, as an expression context, an object where each signal is a property defined using JavaScript `Object.defineProperty()` `get` attribute that becomes the signal getter function so that function will be called when that property is looked up.

Because designers don't have to declare a counter creation, any contribution to a counter creates it, with default value being the first contribution if it doesn't already exists. Access to a counter never contributed to returns zero without creating it. Counters that receive contributions but are never configured to be accessed in any expression should be logged informing so and also counters that are accessed but never configured to receive any contribution. When the value of a counter overflows, an error should be logged and the counter is allowed to hold value `infinity` or `-infinity`.

This is an example of how counters should interact with the context object to be passed to expressions.
```javascript
import { parse, evaluate } from 'jse-eval'
import { createStore } from '@solidjs/signals'
import { instances } from './otherfile'


const [counters, setCounters] = createStore({})
const rootContext = new Proxy({
	selected: (id) => instances.get(id).selected(),
	selectable: (id) => instances.get(id).selectable(),
	locked: (id) => instances.get(id).lock(),
	forceSelected: (id) => instances.get(id).forceSelect(),
	hidden: (id) => instances.get(id).hide(),
	frozen: (id) => instances.get(id).freeze(),
	copy: (id, attribute) => evaluate(instances.get(id).parsedExpressions[attribute], rootContext),
}, {
	get(target, property, receiver) {
		if (Object.hasOwn(target, property)) return Reflect.get(...arguments)
		if (typeof property === "string") return property in counters ? counters[property] : 0
	}
})

/*...*/

const exp1 = parse('gold > 5') // Instance attribute expression saved.
setCounters((draft) => {
	draft.gold = (draft.gold ?? 0) + 10 // Hypothetical contribution.
})
evaluate(exp1, rootContext) // When evaluate is called, it should return true, for the current counter value.
```

# Instance attributes

WIC configuration attributes should be saved after parsing and after having invalid expressions removed to allow for a reset to the initial state of the whole page. Then attributes are removed from final HTML so users can't see them.

## Selected

A selected instance can add a numerical contribution to labeled counters by having a list of contributions defined in the attribute `selected`. Attribute presence opts the instance into being clickable. The list separator is a semicolon `;`. One item in the list is defined by a label followed by `+=` and then followed by an expression that should always resolve to a number to contribute to the sum total of that label it is paired with. If the expression has been discarded, the contribution is discarded. If the expression is invalid or resolves to a value that isn't a finite number, the contribution should be considered zero and it should be logged as an error. When the expression resolves to a different number, while the instance remains selected, the contribution should update its counter, undoing the previous contribution (or applying the difference between the previous and the current contribution). A copy macro function can be placed as a list item to copy a whole list from an attribute of a target instance or wic-contributions. A contribution cycle that making game state not settle could happen, and it would be the designer's fault, but solid2 has its own way to inform the designer in case the state of the signals don't settle so WIC won't identify contribution cycles for now. Example:
```html
<my-day selected="gold += -2; wood += 4 + bonus; copy('my-day2', 'selected'); hoursWorked += tired ? 2 : 4"></my-day>
```

## Exclusive

The list of mutually exclusive groups is defined in attribute `exclusive`. It is a list of labels separated by semicolon `;`. When the instance becomes selected, all other instances, belonging to each mutual exclusive group in the list, are to become deselected, but it happens in a lower precedence to their own `force-selected` and `freeze` behaviors. First the other instances are attempted to become deselected, deselecting them if possible, then this instance becomes selected, in order to try to maintain a maximum of only 1 choice currently selected, because deselection has to consider higher precedence behavior states of each instance in the group. Each deselection and the selection should happen inside the same solid2 callback, so the game signal changes are all seen at once, instead of a sequence of changes. If a group name is paired with an optional expression, added after a `:` following the group name, while the expression resolves to a not truthy value, the instance does not participate in that group anymore, so when another choice in the group gets selected it doesn't deselect or when itself becomes selected the other choices don't deselect. If the expression has been discarded, the group is discarded for the instance, as if wasn't in the list. Invalid expressions should be considered false and be logged as an error. A copy macro function can be placed as a list item to copy a whole list from an attribute of a target instance or wic-exclusives. Example:
```html
<my-tool exclusive="right_hand; weapon: a > 2; tool: b == 4 && cd+2 < 5; copy('my-week1', 'exclusive')"></my-tool>
```

## Colors

The list of colors is defined in attributed `colors`. Each item is a class name, followed by `:` and then followed by an expression. The list separator is `;`. Each class is applied to the instance when its paired expression resolves to a truthy value and removed when falsy. If the expression has been discarded, the class is discarded from the list. Invalid expressions should be considered false and be logged as an error. A copy macro function can be placed as a list item to copy a whole list from an attribute of a target instance or wic-colors. 

The class names `selected`, `unselectable`, `locked`, `forceSelected`, and `frozen` are reserved for instance states and if a configured class name is ant of them, log a configuration error and skip that item.

## Instance states

Each instance behavior state is configured by an expression defined for an attribute. If the expression has been discarded, the attribute considers the expression as undefined. If the expression is invalid or undefined, or the attribute is undefined, the state assumes their default value. The attributes are: `selectable` controlling `selectable` state, `lock` controlling `locked` state, `force-select` controlling `forceSelected` state, `freeze` controlling `frozen` state and `hide` controlling `hidden` state. Another state is the `selected` state, which is not an attribute and is controlled by the player selecting, or deselecting it, through clicks, and the value of the other states. A state cycle could happen, and it would be the designer fault, but solid2 has its own way to inform the designer in case the state of the signals don't settle so WIC won't identify state cycles for now.

States should be implemented as a Solid 2 signal and their behavior should be implemented using Solid 2 `createEffect()` and `createMemo()`. Expression evaluation will happen inside these memos and effects, so their execution will be triggered by solid 2 reactivity graph.

While an instance `selected` state is true, it receives class `.selected`. Default value is false.

While `selectable` expression is falsy, `selectable` state should be false, the instance `selected` state should remain false, clicks don't toggle its selected state and it should receive class `.unselectable`.
While `selectable` expression is truthy, `selectable` state should be true, the instance can receive clicks to toggle its selected state and it should lose its `.unselectable` class. Attribute presence opts the instance into being clickable. The state is true by default if the `selectable` attribute value is present (bare, `undefined` or empty string) and false by default if the attribute is absent.

This is an example of how counters should interact with the context object to be passed to selectable expressions so the instance's own contributions are considered inside its selectable expression.
```html
<my-day id="oneday"
	selectable="gold >= 0 && copy('day1', 'selectable')"
	selected="gold += -2; wood += 4 + bonus; copy('day2', 'selected'); hoursWorked += tired ? 2 : 4"
></my-day>
```
```javascript
import { parse, evaluate } from 'jse-eval'
import { createMemo, createEffect } from '@solidjs/signals'
import { instances } from './otherfile1'
import { rootContext } from './otherfile2'

const id = "oneday"
const instance = instances.get(id)
instance.parsedExpressions = {
	selectable: parse(instances.get(id).getAttribute('selectable')),
	selected: {
		gold: parse(instances.get(id).getAttribute('selected').split(';')[0].split('+=')[1]),
		wood: parse(instances.get(id).getAttribute('selected').split(';')[1].split('+=')[1]),
		hoursWorked: parse(instances.get(id).getAttribute('selected').split(';')[3].split('+=')[1]),
	},
}
const copiedMemoContributions = instances.get("day2").contributions;
instance.contributions = {
	...copiedMemoContributions, // Other instance's contributions copied to this instance because of macro `copy('my-day2', 'selected')"`.
	...Object.fromEntries(  // This instance's locally defined contributions, overwriting contributions to the same counter.
		Object.entries(instance.parsedExpressions.selected)
		.map(([label, expression]) => [label, createMemo((prev) => evaluate(expression, rootContext))])
	),
}

const selectableContext = new Proxy({
	copy: (id, attribute) => evaluate(instances.get(id).parsedExpressions[attribute], selectableContext),
}, {
	get: (target, property, receiver) => Reflect.get(Object.hasOwn(target, property) ? target : rootContext, property),
})
for (let label in instance.contributions) { // All instance's contributions as solid2 memos from saved evaluated expressions.
	Object.defineProperty(selectableContext, label, {
		// Redefining object getter to be solid2 memo getter, as the expressions don't define them as function calls.
		get: createMemo(() => // Sum of current total with the instance contribution, if it is still not selected.
			rootContext[label] + (instance.selected() ? 0 : instance.contributions[label]())),
		enumerable: true,
	})
}
instance.selectable = createMemo(() => evaluate(instance.parsedExpressions.selectable, selectableContext))

/*...*/

createEffect(instance.selectable, (isSelectable) => {
	// Consequences of a change in selectable state
})
```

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

Copy calls use the format `copy(id, attribute)`. When a copy is defined inside an expression, each argument could also be expressions that are evaluated in the receiving context and their current values determine the target element and attribute. When those values change, the copy uses the newly determined target. When a copy is used as a standalone list item, each argument must be a string literal.

A copy call is invalid if its target element or attribute does not hold valid content of the type required where the call is used. This should be logged as an error.

Copy cycles are prohibited. When a cycle is found, the whole cycle should be logged to the console as an error, and every copy call participating in that cycle is invalid. Cycles are identified during evaluation, by tracking the active copy chain.

If an invalid copy call is used as a standalone list item, that item is discarded. If it occurs within an expression, the entire containing expression is invalid.

# Dynamic parameters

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
If the `scope` attribute is being held by an element without an ID, an automatic ID is given to it as <tag name><incrementalNumber>. Example: `section1`.
If the amount of `@` is too big that for the amount of found parents, the replacement should use an empty id and an error should be logged to console. `scope` attribute is WIC protected and it ignores its own value but it if any value is defined for it, a warning is logged.
For non-WIC elements, an attribute called `wic-dynamic` can be provided as a list of attribute names separated by `;`.Within each listed attribute’s value, WIC replaces every sequence of one or more consecutive @ symbols according to the scope rules above.
If the designer intentionally defined duplicate IDs in their webpage or if they define an id that, after replacement, becomes duplicate or if they define a configuration parameter that unintentionally is reproduced by dynamic replacements, these are problems they would have to solve themselves.


# Execution order

1. Template expansion
2. Dynamic parameters replacement
3. Configuration parsing, validation, removal and saving
4. Reactivity setup from states expressions, contributions, mutual exclusive groups and colors
5. After all instance states have settled and their DOM effects have been applied, initialize WIC-provided elements that use CSS selectors and evaluate those selectors
6. Enable user click capture
7. When the player triggers a reset, restore the initial game state

# Error logging

Any error that came from configuration, even at runtime, should log where the error has originated from.

# Clicks

Clicks use the closest target, to element clicked that is eligibility to receive the click (even though it may not have permission to change state), as the one and only target of a click.

# Rounding divisions

Three functions should be provided, in the root context for expressions, for rounding. They receive 2 arguments, the number to be rounded and an optional integer for the amount of decimals that will remain in the rounding:
- `round(number, decimals)`
- `floor(number, decimals)`
- `ceil(number, decimals)`

Example implementing these functions:
```javascript
const genericRounding = (fn, number, decimals=0) => {
	const factor = 10**decimals
	return fn(number*factor)/factor
}
const rootContext = new Proxy({
	/*...*/
	round: (number, decimals) => genericRounding(Math.round, number, decimals),
	floor: (number, decimals) => genericRounding(Math.floor, number, decimals),
	ceil: (number, decimals) => genericRounding(Math.ceil, number, decimals),
	/*...*/
}, {
	/*...*/
})
```

# Provided elements

All WIC defined attributes, plus the id, of each element are saved and, any time WIC needs to access them, they are read from their saved values. Modifications to the HTML during runtime don't change saved values.

## wic-expressions, wic-contributions, wic-exclusives and wic-colors

These elements can store as many configurations as a designer wants, one per attribute, so they can be targeted by copy calls. All configurations inside each element have to be in the format the element expects and their formats match the instance formats.

Global HTML attributes remain metadata. Designer-invented attributes contain configurations. `scope` keep its behavior and cannot be used to define a configuration.

If wic-debug attribute `keep-configurations` is not active, after their configuration is saved, they are removed from the page and if they have any content, their content replaces them.

## wic-counter
 
This element shows the current value of a counter on its content. It expects `expression` attribute being an expression that will be evaluated to set its content value, updating it whenever the expression result value changes. If that attribute is absent, an error is logged. If the expression is invalid the content to be assigned is an empty string. It also supports the `colors` configuration, which behaves just like an instance's `colors` configuration. Example of how the content of a wic-counter could be defined:
```javascript
import { parse, evaluate } from 'jse-eval'
import { createEffect } from '@solidjs/signals'
import { rootContext } from './otherfile2'

const wicCounter = {
	expression: validateExpression(parse(element.getAttribute("expression"))),
}

if (wicCounter.expression) {
	createEffect(
		() => {
			try {
				return evaluate(wicCounter.expression, rootContext)
			} catch (e) {
				// Log error.
			}
		},
		(value) => {
			element.textContent = value ?? ""
		},
	)
} else {
	element.textContent = ""
	// Log error.
}
```

## wic-cloner

This creates instances from a template during page runtime. This element will have attribute `location` that receives a CSS selector to become the place where template instances will be placed. If the selector returns more than one node, use the first. Another attribute will be `template` that should target the template, by id. Attribute `limit` expects an integer to limit the amount of instances that can exist in the document at the same time. Invalid `limit` discards the limit and logs an error. Attribute `mode` expects either `"child"` or `"sibling"`, default is `"child"` for absent or invalid attribute, to define whether clones will be placed as child of, or sibling of, the element defined by `location`. Attribute `order` expects either `before` or `after`, default is `after` for absent or invalid attribute, to define whether clones will be placed as first or last child of the element defined by `location` when `mode` is `child` or immediately before or after the element defined by `location` when `mode` is `sibling`. When `<wic-reset>` resets the game, all instances should be removed. Instances created by this element should execute template expansion and everything after that as per [execution order](#execution-order). A user click triggers one instance creation at the defined `location`. While the amount of existing created instances is equal, or greater than, the set limit, the class `.locked` should be applied to this element.

Keep the target chosen by the first evaluation of `location` while it remains in the document. When the cloner is clicked and its current target is missing or no longer in the document, evaluate the saved selector again. If no target is found, log an error and create no clone.

When a `wic-cloner` is removed, all clones it has created are removed as well.

Instances created by a cloner, including nested instances, undergo initialization while existing instances continue normal reactivity. Evaluation of the new instances’ freeze expressions is delayed until the game state settles. After those expressions are enabled, their resulting state changes and DOM effects must also settle before initialization is complete. While initializing a clone, the cloner ignores additional clicks. It resumes accepting clicks after initialization is complete.

## wic-cloner-remover

This element has attribute `for` to target a paired `<wic-cloner>`. Attribute `order` expects either `first` or `last`, default `last` for invalid or absent attribute, that means first or last created clones to be removed when this element is clicked. Removed instances remove their registered behaviors and associated data, withdraw their active counter contributions, and allow the remaining game state to update through normal reactivity. While the amount of existing created instances is zero, the class `.locked` is be applied to this element.

Removing an instance keep their configuration saved so they could still be targeted by copy calls.

## wic-summary

Shows a summary of the selected instances. It has attribute `selector` that receives a CSS selector. All instances returned by that selector, that are not inside templates, are cloned to inside its own content and remain hidden. The order of the clones is the same order of the their targets in the document. The cloned instances are just HTML structure without instance behavior, in order to just be a visual copy of the instances. This clones are not considered instances. While an original targeted instance is selected, their respective clone is unhidden. WIC elements inside cloned instances don't have any behavior. When a `<wic-cloner>` adds instances that fits the CSS selector, this element add corresponding clones to its content, placed in the same order they would be if they where present since page load. When `<wic-cloner-remover>` removes these instances, this element removes its corresponding clone. Each cloned instance id will be: `summaryId__instanceId`, where summaryId is this element's ID and instanceId is the id from the original instance. Example:
```html
<wic-summary selector="choices"></wic-summary>
```
```javascript
document.querySelectorAll(summaryElement.getAttribute("selector")).forEach((el) => {
	const instanceId = el.getAttribute("id")
	const instance = instances.get(instanceId)
	const mirror = el.cloneNode(true)
	mirror.id = summaryElement.getAttribute("id") + "__" + instanceId

	/*
		set observable to mirror the instance HTML structure inside the mirror structure.
	*/

	createEffect(instance.selected, (selected) => {
			mirror.hidden = !selected
		},
	)
	summaryElement.appendChild(mirror)
})
```
When the content of an instance, targeted by summary select, changes, its clone should update its content to keep identical DOM structure. They are "live" clones, like mirrored images. State outside DOM mutations are ignored. The class and style attributes should also be mirrored but the WIC state classes `.frozen`, `.forceSelected`, `.locked`, `.unselectable` and `.selected` are excluded from the mirrored instance's root element.

Summaries don't accept recursion. If a summary cycle is found, an error is logged and all summary nodes participating in that cycle are omitted from the clones.

## wic-reset

When clicked, all instances and provided elements return to their initial state. Reset restores WIC state on the existing instances. Each cloner returns to zero clones, removing the instances it created. Summaries then remove the corresponding mirrors, while their remaining mirrors automatically reflect any DOM changes caused by resetting instance state.

## wic-debug

Attributes in this element turn a feature on or off. Attribute are considered true when they are bare (without a value) or when value is: `"true"`, `"t"` or `"1"`. Everything else is considered false.

When `keep-configurations` is active, WIC configuration is not removed from the HTML and remains visible for the user, changes in their values in the HTML during runtime are ignored, but as they are saved, their original values can still be accessed by WIC. For list configurations, “final accepted values” means the effective list after invalid items are discarded, list copies are expanded, and precedence rules are applied. Expressions remain expressions rather than being replaced by their current evaluated results.

# Errors

Error logs should contain the element id and attribute name where the error has originated from. If possible, the value that originated the error should also be present.
