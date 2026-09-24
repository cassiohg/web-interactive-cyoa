# Dynamic scopes, IDs, and counter names

This page owns scope ancestry and name generation. [Templates](templates.md)
owns content placement; [initialization](initialization.md#initialization-order)
owns phase ordering. [Targets](targets.md) owns target lookup after names exist.

## Feature status

| Subfeature | Status |
| --- | --- |
| Instance scope levels and dynamic counter names | Planned |
| Automatic instance IDs and dynamic element IDs | Planned |
| Missing-depth substitution and receiver-context binding | Planned |

Inspect [src/templates.ts](../../src/templates.ts), `expandTemplates()` and
`expandInstance()`, and [src/index.ts](../../src/index.ts), `start()`, for integration
points. They do not currently assign these IDs or bind dynamic names.

## Scope lookup

`dynamic-scope` can be declared on a template and passed to its instances, or
directly on an instance. Only instances bearing the attribute establish levels.

For an element's own dynamic ID and configuration, start at its parent,
excluding itself:

- `@` chooses the closest ancestor instance bearing `dynamic-scope`.
- `@@` chooses the second such ancestor; each extra `@` goes one level outward.
- Unmarked instances and ordinary ancestors do not count as levels.
- Use the chosen owner's complete final ID, whether authored or automatic.

A marked instance provides scope to descendants; its own declarations use
enclosing scopes. Copies bind dynamic references from the receiver's ancestors.
For a native-attribute helper, use the helper's enclosing scopes as specified
in [dynamic-id.md](dynamic-id.md).

## Final IDs

First establish the completed containing DOM, including content moved through
replacements. Resolve outer scope owners' final IDs before descendants need
them. Detached clone ancestry is not the final binding context.

| Declaration | Final name |
| --- | --- |
| Counter `@label` | `<scope-final-id>__<label>` |
| Element `id="@name"` | `<name>__<scope-final-id>` |
| Entire target `#@name` | Exact ID `<name>__<scope-final-id>` |

For deeper prefixes, first choose the requested scope, then apply the same
join. The separator is `__`; counters put scope first, element IDs put name
first. Dynamic counters apply wherever labels occur: contribution destinations,
reference values, arithmetic, and query comparisons. Plain labels stay global.

Only authored IDs starting with `@` are substituted. Other authored IDs stay
unchanged, including IDs repeated inside cloned template content. Cloning or
forwarding alone does not justify a suffix.

An instance without an ID receives its instance tag name followed by an
incrementing number, such as `my-week1`. An instance with an ID does not get a
second automatic identity. Ordinary elements can have dynamic authored IDs;
automatic instance naming does not promise automatic IDs for ordinary elements.

Use these same final IDs to identify instances in
[state-transition logs](diagnostics.md#state-transition-logging). Assignment
precedes reactive evaluation under the
[initialization order](initialization.md#initialization-order), including for
instances that have no authored ID.

## Missing scopes and collisions

When the requested depth does not exist, use an empty scope ID. Do not fall
back to a nearer level or omit the reference solely for missing scope. Keep
the separator:

```text
@slot       -> __slot
id="@task1" -> task1__
#@task1     -> exact ID task1__
```

Duplicate authored IDs, automatic/authored ID collisions, cloned replacement
IDs, concatenation collisions, and generated/global counter-name collisions
are the designer's responsibility. Generation must be deterministic; it does
not promise collision repair or uniqueness validation. The winner when labels
collapse to the same effective name is [not settled](open-decisions.md#duplicate-declarations).

## Nested example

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

For a week named `my-week1`, Monday is `monday__my-week1` and its first task is
`task1__monday__my-week1`. The task's resolved contributions are:

```text
"monday__my-week1__slot" += 1;
"my-week1__slot" += 1;
hours += 5
```

Tasks share daily slots within a day and weekly slots across days in one
week. Different weeks have different daily/weekly counters. `hours` is global.
Template contributions survive the task's extra instance contribution through
[configuration merging](configuration.md#contributions).

On a task, `@` means day and `@@` means week. On a day, `@` means week. On a
top-level week there is no enclosing scope. From Monday's task, `#@task1`
reconstructs that task's ID and `#@@monday` reconstructs Monday's ID. Counter
names containing template-name hyphens remain single quoted
[counter references](expressions.md#counter-labels).
