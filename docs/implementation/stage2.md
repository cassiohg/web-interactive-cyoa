# Stage 2: Template expansion and dynamic parameters

This is the detailed plan for [stage 2 of the implementation plan](plan.md#2-template-expansion-and-dynamic-parameters). It describes planned implementation and verification, not completed runtime behavior. Use the coordinating model and reasoning recommendation in the macro plan.

## Purpose and outcome

WIC lets a designer define a reusable HTML structure once and place instances of it throughout a page. Each instance supplies its own replacement content and can override the template's default attributes. Dynamic parameters let the same structure refer to different IDs, counters, and groups according to its position within a scope.

This stage turns that authored markup into expanded instance content and resolved attribute values. It also records which elements became instances and the attribute presence that later determines their click eligibility. Expression parsing, counter changes, and player interaction are implemented in subsequent stages.

The governing definitions are [objectives.md](../design/objectives.md) and [behaviors.md](../design/behaviors.md), especially [Template expansion](../design/behaviors.md#template-expansion), [Dynamic parameters](../design/behaviors.md#dynamic-parameters), [Automatic ID](../design/behaviors.md#automatic-id), [Execution order](../design/behaviors.md#execution-order), and [Clicks](../design/behaviors.md#clicks). The specification and its necessary implications remain authoritative when a requirement is only summarized here.

## Example: reuse one choice in two scopes

```html
<template id="gear-choice" selected="@gold += -2">
  <h2><place-holder for="title">Equipment</place-holder></h2>
  <a href="#@notes" wic-dynamic="href">Read notes</a>
</template>

<section id="trip-a" scope>
  <gear-choice id="@rope">
    <replacement for="title">Rope</replacement>
  </gear-choice>
  <p id="@notes" wic-dynamic="id">Notes for trip A.</p>
</section>

<section id="trip-b" scope>
  <gear-choice id="@rope">
    <replacement for="title">Cord</replacement>
  </gear-choice>
  <p id="@notes" wic-dynamic="id">Notes for trip B.</p>
</section>
```

Processing connects the concepts as follows:

1. Save the `gear-choice` definition with its attributes and unexpanded content. Each expansion uses a fresh copy.
2. Copy the default `selected` attribute to each instance because neither instance supplies it. Record its presence before any later validation or removal.
3. Replace each copied `title` placeholder with a deep copy of that instance's matching replacement content. The headings become `Rope` and `Cord`.
4. Resolve dynamic parameters using the nearest parent carrying `scope`. The scope IDs remain `trip-a` and `trip-b`; their hyphens become underscores in the prefixes used for substitution.
5. Pass the expanded elements and resolved configuration strings to later stages.

The relevant results are:

| Attribute | In `trip-a` | In `trip-b` |
| --- | --- | --- |
| Choice `id` | `trip_a__rope` | `trip_b__rope` |
| Choice `selected` | `trip_a__gold += -2` | `trip_b__gold += -2` |
| Link `href` | `#trip_a__notes` | `#trip_b__notes` |
| Notes paragraph `id` | `trip_a__notes` | `trip_b__notes` |

The link and paragraph use `wic-dynamic` because they are ordinary HTML elements. The contribution is still an expression string at this stage. Parsing it, evaluating it, and changing the displayed game state belong to later stages.

## Prerequisites and boundaries

Use the [stage 1 foundation](stage1.md#completion-and-handoff): one-time initialization after document readiness, saved debug settings, the shared automatic-ID allocator, and contextual diagnostics. Confirm those services are available when implementation begins; the existence of the stage 1 plan does not establish that its implementation is complete.

The stage's processing boundary is:

1. Initial debug processing has completed.
2. Discover and save template definitions, establish their dependencies, and identify recursive definitions.
3. Expand eligible instances, applying template attributes and resolving placeholders before expanding nested instances.
4. Resolve dynamic parameters against the resulting scope hierarchy.
5. Supply expanded elements, resolved raw configuration, and instance metadata to subsequent configuration processing.

Initial document processing runs once. Later runtime cloning must be able to invoke expansion and substitution for an explicitly supplied new subtree using saved templates. Ordinary runtime DOM insertion does not trigger discovery. Summary mirrors remain inert and must not enter this initialization path.

Stage 2 preserves the information needed for later parsing and cleanup. Final configuration validation, accepted-value retention under `keep-configurations`, and configuration-attribute removal belong to stage 4. Cloner controls and removal lifecycle belong to stage 7.

## Implementation steps

### 1. Establish the processing inputs and handoff records

Inspect the current foundation and choose internal module boundaries that fit the repository. Keep the distributed library without a public export API.

Introduce the records this stage actually needs:

- A saved template definition containing its ID, copied attributes, unexpanded content, and validity information.
- An instance record identifying the element and saved template used, plus the original presence of `selectable` and `selected` after template defaults were applied.
- Source context for diagnostics and a way to identify which elements and attributes were processed during the current initialization operation.
- A result describing the new instances and relevant elements handed to later configuration processing. An explicit subtree operation must distinguish its new records from existing document records so later clone ownership and cleanup can be connected.

These raw records precede parsed, accepted configuration. Reuse the shared ID allocator and diagnostics instead of creating separate counters or logging conventions.

**Deliverable:** internal inputs, outputs, and records for document preparation and explicit subtree preparation.

**Focused verification:** confirm that records preserve attribute presence independently of later DOM edits and that preparing a new subtree can return its own results without replacing existing instance records.

### 2. Discover and snapshot template definitions

Discover all initial `template[id]` declarations recursively, including native template content and replacement markup, and save them in one document-level lookup before expansion. This implements the specified declaration hoisting: location does not limit a definition's visibility. Match saved template IDs to browser-normalized instance tag names. Declaration order must not affect recognition, including when the template used by a nested instance is declared later in the page.

On first reading a definition, save its ID, attributes, and unexpanded content. Subsequent expansion must use that snapshot even if the original declaration's DOM attributes or content change or the declaration is removed. Every expansion starts with a fresh copy; instance replacements and dynamic substitution must never rewrite the saved definition.

Keep WIC's reserved `wic-` namespace separate from designer template names. Apply the specification's requirements without adding a general HTML validator or repairing designer-supplied duplicate IDs.

Distinguish reading a declaration from expanding an instance. Stored template content is a source for future copies, not a live instance subtree. Later expansion and cloning reuse the saved lookup; copied declaration nodes must not replace saved definitions.

**Deliverable:** one document-level template lookup that supplies stable definitions independently of declaration location, order, and later DOM mutations.

**Focused verification:**

- Move a template declaration before and after its instances, and resolve a nested instance whose definition appears later.
- Invoke a nested definition from outside its enclosing template, without ever instantiating the enclosing template. Repeat with more than one declaration nesting level and with an intervening native template without an ID.
- Discover a definition inside replacement content even when that content is not inserted during expansion.
- Expand the same saved definition, including a hoisted nested definition, more than once after modifying or removing its original declaration. Confirm that its saved content remains unexpanded and unchanged and that later copies do not replace it.

### 3. Identify template recursion before expansion

Build the template dependency information from saved definitions. Detect direct self-reference and cycles involving several templates. A graph traversal or strongly connected component algorithm is an internal implementation choice; the required outcome is to identify every template participating in each cycle.

For each detected cycle:

- Log an error identifying the participating definitions and useful source context.
- Mark every participating template invalid for expansion.
- Leave elements using those invalidated template tags unexpanded and unregistered as instances of those templates.
- Preserve expansion of unrelated valid templates.

Cycle detection applies to definitions, including recursive references in default content; it must not depend on a particular instance happening to replace that content. A template that merely depends on a cyclic template is not itself a cycle participant unless a dependency path returns to it.

Build each definition's dependencies from its own invocation markup, excluding nested declaration bodies. Analyze each nested definition separately using the same document-level lookup; declaration nesting alone creates no dependency. Store invalidation information so a later cloner can reject an invalid saved template.

**Deliverable:** saved template validity and cycle diagnostics established before expansion can recurse.

**Focused verification:** cover self-reference, a multi-template cycle, a valid template alongside a cycle, a valid caller outside a cycle, and a cycle in placeholder default content. Check that the exact cycle participants are invalidated. A nested definition that invokes its enclosing template must not create a cycle unless an invocation path leads back to that nested definition. Add the enclosing template's invocation of the nested definition and confirm that both become cycle participants.

### 4. Apply template defaults and resolve replacement content

For an instance of a valid template, collect its direct `replacement` children before replacing its content. Then apply the following rules:

- Copy every template attribute except `id` only when the instance does not already have that attribute. Attribute presence controls precedence, including an empty instance value. Apply this rule to ordinary HTML attributes as well as WIC configuration; do not introduce special class-merging behavior.
- Preserve the instance's ID or allocate one through the shared service if it lacks one. The template declaration's ID is not an instance ID.
- Capture the presence of `selectable` and `selected` after these defaults have been applied and before configuration validation. Their presence establishes lifetime click eligibility and the later selectable default, even if their values are empty or invalid.
- Use only direct replacement children as sources for the current instance. Ignore a replacement without `for`; when several direct sources have the same `for`, the last in DOM order wins.
- Resolve each applicable placeholder from the cloned template against those sources. Each matched placeholder receives an independent deep copy of the chosen source's content.
- When no source matches, remove that placeholder's wrapper and promote its own children as default content. Different same-name placeholders may therefore retain different defaults.
- Ignore a placeholder without `for` under the specified rule.

Keep original attribute values and relevant replacement context available for diagnostics. This step does not parse contribution or state expressions or infer click eligibility from their truthiness.

**Deliverable:** one-instance expansion with attribute precedence, isolated replacement copies, and saved attribute-presence metadata.

**Focused verification:** cover inherited attributes, explicit and empty overrides, missing IDs, ignored missing-`for` sources, duplicate replacement sources, repeated placeholders, distinct defaults, and independent cloned nodes. Verify the four presence combinations of `selectable` and `selected`, including an invalid expression such as `selectable="("`.

Include these cases for the boundary between template placeholders and supplied content:

- A template's `body` placeholder receives `<place-holder for="title">Fallback title</place-holder>` from a supplied replacement, while the instance also supplies a direct `title` replacement containing `Tent`. The inserted placeholder retains its wrapper and fallback content; it does not receive `Tent`.
- Repeat without the instance's `title` replacement. The inserted placeholder still retains its wrapper and content rather than undergoing default-content promotion.
- Supply a placeholder whose `for` matches its containing replacement's `for`. The inserted placeholder remains unchanged and does not start a replacement chain.

### 5. Expand nested instances in the required order

Finish the current template's placeholder resolution before expanding nested instances in the resulting content. Every placeholder already in the current cloned template scope belongs to that template, including placeholders inside a replacement intended for a nested instance.

Preserve the surrounding replacement intended for the nested instance. When the nested expansion begins, its surviving direct replacements become its own sources. This must support the [forwarding example](../design/behaviors.md#template-expansion), where a parent supplies `Tent` through an intermediate replacement to a nested choice's title.

Traverse the resulting content rather than initializing nodes that have been discarded by replacement. Continue expansion through the supported nesting depth using fresh copies of saved definitions. The definition-cycle check must be in place before this recursive work begins.

Initial traversal may discover nested instances exposed by expansion and supplied replacement content. It must not become a general observer that initializes arbitrary nodes added later during runtime. Explicit clone preparation reuses this expansion operation for its own root and descendants.

**Deliverable:** nested expansion that preserves replacement ownership and forwarding while keeping saved definitions reusable.

**Focused verification:** cover parent-to-child forwarding, forwarding through more than one nesting level, valid instances introduced by replacement content, and a default branch replaced before its nested instances could be expanded. Check that separate instances never share mutable replacement nodes.

### 6. Resolve scopes and dynamic parameters

Run substitution after expansion and before parsing expressions or lists. Process the scope hierarchy from ancestors toward descendants so a child's prefix uses its scope ancestor's resolved ID.

Apply the required scope rules:

- The nearest parent with `scope` supplies the prefix for `@`. The element itself is excluded when resolving its own attributes.
- Each additional consecutive `@` selects the next enclosing scope. Resolve each run as one reference to the requested scope depth.
- Replace hyphens in the selected scope ID with underscores and append `__` to form the prefix. This normalization affects the substituted prefix, not the scope element's own ID merely because it contains a hyphen.
- Give a scope-bearing element an automatic ID when it lacks one, using the same allocator as instances.
- If there are too few enclosing scopes, log an error and use an empty scope ID in the same prefix construction. The separator therefore remains `__`.
- Treat `scope` as a presence-based setting. Ignore a supplied value and log the required warning for a non-empty value.

Apply substitution to the supported attribute surfaces:

- WIC configuration attributes and IDs on WIC-provided elements and instances, including recognized clipboard configuration attributes.
- Each named attribute on an ordinary HTML element that opts in through the semicolon-separated `wic-dynamic` list. Substitute every consecutive run of `@` within each listed attribute's value.

Do not rewrite arbitrary ordinary HTML attributes or text nodes. An ordinary element's authored ID can opt in through `wic-dynamic="id"`; being a scope also requires automatic ID assignment when its ID is missing. Preserve designer responsibility for final ID collisions and unintended name collisions after substitution.

Do not apply instance-local substitution to saved definitions or treat their unexpanded content as live markup. Track the processed attributes within an initialization operation so overlapping traversal does not apply substitution twice.

For explicit subtree preparation, use the subtree's actual placement context, including scope ancestors outside that subtree. Existing instances must not be expanded or substituted again.

**Deliverable:** resolved IDs and raw configuration strings, ordinary-attribute opt-in processing, and scope diagnostics ready for later validation.

**Focused verification:** cover the example above, `@` and `@@` in nested scopes, a dynamic ID on a scope-bearing instance, automatic IDs for ordinary scope elements, hyphen normalization, multiple runs within an attribute, insufficient scope depth, valued `scope`, and ordinary attributes with and without opt-in. Verify that a subtree can use an enclosing scope outside its own root.

### 7. Complete the stage handoff and preserve lifecycle boundaries

Supply the expanded DOM and preparation records to expression and configuration processing. The later parsing stage must receive resolved strings and source context, and it must retain the captured attribute-presence metadata when invalid configuration is discarded or attributes are removed.

Keep scope information available until all required substitution has completed. Coordinate later removal or retention of processed WIC attributes with stage 4 so `keep-configurations` reflects accepted designer configuration and does not expose invented internal defaults. This stage must not remove information that later parsing still needs.

Prepare the shared operation for later cloning: it must reuse saved definitions, process only the new root and its descendants, and identify the new records for ownership. Its callers will perform the remaining parsing, reactive setup, settling, and provided-element initialization in the specified order.

Reuse the foundation's saved debug settings. Explicit subtree preparation must not repeat initial debug evaluation, replace the document's original reset baseline, or reset the automatic-ID sequence. Never register summary mirrors as instances. Ordinary runtime insertion does not initialize lookalike elements; new instances are prepared through supported WIC initialization, such as the later cloner operation.

**Deliverable:** a stage boundary that supports initial document setup and later cloner integration without rediscovering or rewriting existing instances.

**Focused verification:** prepare an initial document, then an explicitly supplied second subtree using the same saved template and services. Confirm that the second preparation has independent instance records and resolved names, that the first preparation remains unchanged, and that changing the original declaration does not affect the second expansion. Verify the registration boundary for ordinary runtime insertions.

### 8. Verify the integrated stage

Use the project's applicable verification setup to exercise the preceding cases, then verify the built bundle in browser fixtures. Confirm actual DOM structure, attributes, recorded instance metadata, and diagnostics; successful compilation alone is insufficient evidence for this stage's behavior.

Prioritize these combined scenarios:

| Scenario | Required observation |
| --- | --- |
| Two instances of one template under different scopes | Independent replacements and correctly scoped IDs, links, and configuration strings. |
| Nested replacement forwarding plus nested scopes | Content reaches the intended nested instance; names use the intended parent scope after expansion. |
| Supplied replacement content containing another placeholder | The template's placeholder is resolved; the inserted placeholder retains its wrapper and content, regardless of a matching source on the instance. |
| Reordered declarations and a recursive definition alongside valid definitions | Declaration order does not change valid expansion; every cycle participant is isolated and reported. |
| Hoisted declaration inside an unused template or unused replacement content | An earlier instance outside that content expands using the globally saved definition. |
| Nested declarations with invocations between their definitions | Only invocation paths create cycle dependencies; declaration nesting alone does not invalidate templates. |
| Explicit empty or invalid configuration overriding a template default | The override survives this preparation stage and click eligibility records its presence before later validation. |
| Reusing a saved definition after changing or removing the authored template | Later preparation uses the original saved attributes and unexpanded content. |
| Explicit new-subtree preparation within an existing scope | Only the new subtree is prepared; the outer scope supplies the expected prefix and existing instances remain unchanged. |
| Scope errors and ordinary HTML opt-in in the same page | Required diagnostics are emitted while valid substitutions and unrelated markup remain usable. |

Run the relevant foundation checks when integration changes its startup or shared services. Verify supported behavior in Chrome 132 without experimental flags, using the generated distribution. Record which checks ran, their results, and any unavailable verification environment. Cases depending on an unresolved decision remain pending until that decision is recorded in the specification.

## Open decisions

None currently identified. Record and clarify actual behavioral gaps before implementing affected cases. Do not treat behavior necessarily implied by the governing definitions, designer-authored duplicate IDs, or general invalid HTML as new decisions or validation requirements.

## Completion and handoff

Stage 2 is complete when the supported expansion and substitution behavior passes the required verification, applicable open decisions are resolved, and subsequent stages can consume:

- Stable saved template definitions and their validity information.
- Expanded instance content with resolved dynamic IDs and configuration strings.
- Instance records preserving the original attribute presence used for click eligibility and selectable defaults.
- Diagnostic context that survives subsequent configuration removal.
- A reusable preparation path for explicitly initialized new subtrees, with results that can be assigned to clone ownership later.

[Stage 3](plan.md#3-expression-engine) supplies expression parsing and evaluation. Stage 4 then integrates that engine with the prepared configuration, copying rules, saved accepted values, and debug-dependent cleanup. Stage 7 later connects the same preparation operation to runtime cloner controls and removal.
