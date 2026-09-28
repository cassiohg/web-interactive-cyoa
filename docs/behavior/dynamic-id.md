# Native attribute assignment

This page owns `wic-dynamic-id`. Read [targets](targets.md) for lookup,
[scopes](scopes.md#scope-lookup) for dynamic names, and
[initialization](initialization.md#initialization-order) for binding/write order.

## Attributes and result

`wic-dynamic-id` assigns a source element's complete final ID to one attribute
on an ordinary, non-WIC-controlled receiving element:

```html
<input class="name-input" id="@name">
<label class="name-label">Name</label>

<wic-dynamic-id
	for=".name-label"
	attribute="for"
	from=".name-input"
></wic-dynamic-id>
```

Place these elements inside a dynamic scope whose final ID is `card1`. The
input becomes `name__card1`; the helper assigns that exact ID as the label's
`for` attribute:

```html
<label class="name-label" for="name__card1">Name</label>
```

| Attribute | Role |
| --- | --- |
| `for` | Select the receiving ordinary HTML element |
| `attribute` | Name the receiving attribute |
| `from` | Select the element supplying its final ID |

Each helper changes one receiving element. The assignment neither appends a
suffix to its previous value, prepends `#`, expands markers in that value,
nor composes a list of IDs. It writes the complete source ID.

## Target context and restrictions

Both targets use the [shared lookup and suitability contract](targets.md#shared-lookup-contract).
Dynamic targets use the helper's own enclosing dynamic-scope ancestry.
Resolving `from` does not change the context used for `for`.

The destination attribute cannot be `id`. Invalid assignments follow
[logged omission](diagnostics.md), with no invented replacement value.

Repeated `.name-label` selectors can repeatedly choose the first label in the
document. Designers must use selectors or standalone dynamic ID targets that
identify the intended elements; helpers do not introduce local selector scope.

## Assignment order

Binding and writing follow the shared [initialization order](initialization.md#initialization-order).

When helpers assign the same destination attribute, apply them in document
order with the last assignment winning.
