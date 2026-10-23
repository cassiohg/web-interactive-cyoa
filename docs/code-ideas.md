This is an example of how counters can interact with the context object to be passed to expressions.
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

This is an example of how counters can interact with the context object to be passed to selectable expressions so the instance's own contributions are considered inside its selectable expression.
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

This is an example of how rounding function can be implemented.
```javascript
const genericRounding = (fn, number, precision=0) => {
	const factor = 10**precision
	return fn(number*factor)/factor
}
const round = (number, precision) => genericRounding(Math.round, number, precision)
const floor = (number, precision) => genericRounding(Math.floor, number, precision)
const ceil = (number, precision) => genericRounding(Math.ceil, number, precision)
```

Example of how the content of a wic-counter could be defined:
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

Example of of how wic-summary could be defined:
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