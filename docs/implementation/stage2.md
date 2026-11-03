# Stage 2: Template expansion and dynamic parameters

This is the detailed plan for [stage 2 of the implementation plan](plan.md#2-template-expansion-and-dynamic-parameters). It describes planned implementation and verification, not completed runtime behavior. Use the coordinating model and reasoning recommendation in the macro plan.

## Purpose and outcome

WIC lets a designer define a reusable HTML structure once and place instances of it throughout a page. Each instance supplies its own replacement content and can override the template's default attributes. Dynamic parameters let the same structure refer to different IDs, counters, and groups according to its position within a scope.

This stage turns that authored markup into expanded instance content and resolved attribute values. It also records which elements became instances and the attribute presence that later determines their click eligibility. Expression parsing, counter changes, and player interaction are implemented in subsequent stages.

The governing definitions are [objectives.md](../design/objectives.md) and [behaviors.md](../design/behaviors.md), especially [Template expansion](../design/behaviors.md#template-expansion), [Dynamic parameters](../design/behaviors.md#dynamic-parameters), [Automatic ID](../design/behaviors.md#automatic-id), [Execution order](../design/behaviors.md#execution-order), and [Clicks](../design/behaviors.md#clicks). The specification and its necessary implications remain authoritative when a requirement is only summarized here.

## Example: reuse one choice in two scopes

```html
<template id="gear-choice" selected="@gold += -2">
  <h2><placeholder for="title">Equipment</placeholder></h2>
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
2. Discover and save template definitions.
3. Expand eligible instances within the shared template nesting limit and resolve dynamic parameters in the same traversal. Apply each instance's template attributes and resolve its placeholders before substituting its attributes and visiting its descendants.
4. Supply the collected elements, resolved raw configuration, and instance metadata to subsequent configuration processing.

Initial document processing runs once. Later runtime cloning must be able to invoke expansion and substitution for an explicitly supplied new subtree using saved templates. Ordinary runtime DOM insertion does not trigger discovery. Summary mirrors remain inert and must not enter this initialization path.

Stage 2 applies the removal or retention rules to the `scope` and ordinary `wic-dynamic` directives it processes. It preserves other configuration for stage 4 parsing, validation and cleanup, including accepted-value retention under `keep-configurations`. Cloner controls and removal lifecycle belong to stage 7.

## Implementation steps

### 1. Establish the processing inputs and handoff records

Inspect the current foundation and choose internal module boundaries that fit the repository. Keep the distributed library without a public export API.

Introduce the records this stage actually needs:

- A saved template definition containing its ID, copied attributes, and unexpanded content.
- An instance record identifying the element and saved template used, plus the original presence of `selectable` and `selected` after template defaults were applied.
- Source context for diagnostics and a way to identify which elements and attributes were processed during the current initialization operation.
- A result describing the new instances and relevant elements handed to later configuration processing. An explicit subtree operation must distinguish its new records from existing document records so later clone ownership and cleanup can be connected.

These raw records precede parsed, accepted configuration. Reuse the shared ID allocator and diagnostics instead of creating separate counters or logging conventions.

**Deliverable:** internal inputs, outputs, and records for document preparation and explicit subtree preparation.

**Focused verification:** confirm that records preserve attribute presence independently of later DOM edits and that preparing a new subtree can return its own results without replacing existing instance records.

### 2. Discover and snapshot template definitions

Capture the initial `template[id]` declarations with the Document as the selector root and save them in one document-level lookup before expansion. Do not recurse into native template content. Match saved template IDs to browser-normalized instance tag names. Declaration order must not affect recognition, including when the template used by a nested instance is declared later in the page.

On first reading a definition, save its ID, attributes, and unexpanded content. Subsequent expansion must use that snapshot even if the original declaration's DOM attributes or content change or the declaration is removed. Every expansion starts with a fresh copy; instance replacements and dynamic substitution must never rewrite the saved definition.

Keep WIC's reserved `wic-` namespace separate from designer template names. Apply the specification's requirements without adding a general HTML validator or repairing designer-supplied duplicate IDs.

Distinguish reading a declaration from expanding an instance. Stored template content is a source for future copies, not a live instance subtree. Later expansion and cloning reuse the saved lookup; copied declaration nodes must not replace saved definitions.

**Deliverable:** one document-level template lookup that supplies stable definitions independently of declaration order and later DOM mutations.

**Focused verification:**

- Move a template declaration before and after its instances, and resolve a nested instance whose definition appears later.
- Discover definitions inside ordinary document containers and replacement markup, even when that replacement content is not inserted during expansion.
- Do not discover declarations inside native template content, including through native templates without IDs. Confirm that copying them into the document during expansion does not add them to the saved lookup.
- Expand the same saved definition more than once after modifying or removing its original declaration. Confirm that its saved content remains unexpanded and unchanged and that later copies do not replace it.

### 3. Enforce the template nesting limit

Track the total active template invocations during depth-first expansion, regardless of their saved definitions. Retain the most recent active instance as diagnostic context for the current expansion path.

Before starting an invocation, check the shared active count. If the count is already 100, report a nesting-limit error using the last active invocation's actual element as its source, and include the refused invocation's saved template ID. The source may use a different template from the refused invocation. Leave the refused invocation unexpanded and unregistered, without processing its descendants or assigning it an ID for this diagnostic.

Otherwise, increment the count before expanding the instance. Keep that occurrence counted while expanding its descendants, then decrement the count and restore the preceding instance context when the subtree finishes or throws. A completed expansion operation must leave no active count or instance context behind.

Retain expansions already started when the limit is exceeded. Keep saved definitions reusable and continue processing other eligible instances. Check only invocations reached after placeholder resolution; do not build a dependency graph or scan unused definitions for cycles. Native template content remains outside expansion.

**Deliverable:** an expansion guard that enforces the shared nesting limit, preserves started work, reports the specified source and template, and releases the active count and context after success or failure.

**Focused verification:** cover finite nesting from saved defaults and supplied content, including forwarding that terminates within the limit. Check exactly 100 and 101 active invocations across repeated, alternating and distinct templates, direct and indirect recursion, and recursion with growing replacement content. Confirm that only the would-be 101st invocation is skipped, started expansions remain registered, and the diagnostic retains the 100th active element and the refused invocation's saved template ID. Exercise source elements with authored and automatic IDs, sibling branches beneath an active ancestor, later independent subtree preparation, and count/context cleanup after success and failure. Ordinary containers, unused definitions, discarded defaults, and native template content must not consume the allowance or produce nesting-limit errors.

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

- A template's `body` placeholder receives `<placeholder for="title">Fallback title</placeholder>` from a supplied replacement, while the instance also supplies a direct `title` replacement containing `Tent`. The inserted placeholder retains its wrapper and fallback content; it does not receive `Tent`.
- Repeat without the instance's `title` replacement. The inserted placeholder still retains its wrapper and content rather than undergoing default-content promotion.
- Supply a placeholder whose `for` matches its containing replacement's `for`. The inserted placeholder remains unchanged and does not start a replacement chain.

### 5. Expand nested instances in the required order

Finish the current template's placeholder resolution before expanding nested instances in the resulting content. Every placeholder already in the current cloned template scope belongs to that template, including placeholders inside a replacement intended for a nested instance.

Preserve the surrounding replacement intended for the nested instance. When the nested expansion begins, its surviving direct replacements become its own sources. This must support the [forwarding example](../design/behaviors.md#template-expansion), where a parent supplies `Tent` through an intermediate replacement to a nested choice's title.

Traverse the resulting content rather than initializing nodes that have been discarded by replacement. Continue expansion within the shared nesting limit using fresh copies of saved definitions. Keep the current invocation counted and its instance context available until its nested expansion finishes, using the guard from step 3.

Initial traversal may discover nested instances exposed by expansion and supplied replacement content. It must not become a general observer that initializes arbitrary nodes added later during runtime. Explicit clone preparation reuses this expansion operation for its own root and descendants.

**Deliverable:** nested expansion that preserves replacement ownership and forwarding while keeping saved definitions reusable.

**Focused verification:** cover parent-to-child forwarding, forwarding through more than one nesting level, valid instances introduced by replacement content, and a default branch replaced before its nested instances could be expanded. Check that separate instances never share mutable replacement nodes.

### 6. Resolve scopes and dynamic parameters

Resolve dynamic parameters during the expansion traversal, after expanding the current instance and before visiting its descendants. Process the scope hierarchy from ancestors toward descendants so a child's prefix uses its scope ancestor's resolved ID. Configuration parsing follows the completed traversal.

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

Collect expanded instances and recognized WIC-provided elements during the shared traversal. Supply these records, resolved strings, and source context to later configuration processing so it can process the identified elements directly. Retain the captured attribute-presence metadata when invalid configuration is discarded or attributes are removed.

Retain resolved scope identities for descendant substitution and later subtree preparation. Remove each processed `scope` or ordinary `wic-dynamic` attribute during preparation unless the saved `keep-configurations` setting is active. Leave other configuration attributes available for stage 4 parsing and cleanup; this stage must not remove information that later parsing still needs.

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
| Finite same-template nesting within the limit, in defaults or supplied content | Every reached instance expands normally, including nesting terminated by forwarded replacements; no nesting-limit error is reported. |
| Finite nesting with exactly 100 and 101 active invocations, including distinct templates | All 100 invocations expand; the would-be 101st is left unexpanded and unregistered. The error retains the 100th active element as its source and includes the refused invocation's saved template ID. |
| Direct recursion or recursion with growing replacement content | The first 100 active invocations expand; the next invocation is stopped and reported at the same boundary. |
| Alternating invocations of templates A and B | The shared count allows 100 active invocations in total; the next invocation is refused, with the last active instance as its source regardless of template. |
| Sibling branches beneath an active ancestor | Each branch uses the shared ancestor count without accumulating completed sibling invocations, and diagnostic context is restored when a sibling finishes. |
| Reordered declarations and an exceeded nesting limit alongside other instances | Declaration order does not change recognition; only the invocation exceeding the limit is stopped, started expansions remain, and other instances are tried independently. |
| Later independent expansion after an earlier operation reached the limit or threw | No stale count or instance context affects the later operation; the same saved templates remain usable. |
| Unused cyclic definitions or default branches discarded by replacement | No separate scan or nesting-limit diagnostic; only invocations actually reached during expansion are counted. |
| Declarations in ordinary document containers or unused replacement markup | The initial document query finds and saves them before expansion. |
| Declarations and instance markup inside nested native template content | Nested declarations are absent from the saved lookup; inert content is not expanded or counted toward the nesting limit. |
| Explicit empty or invalid configuration overriding a template default | The override survives this preparation stage and click eligibility records its presence before later validation. |
| Reusing a saved definition after changing or removing the authored template | Later preparation uses the original saved attributes and unexpanded content. |
| Explicit new-subtree preparation within an existing scope | Only the new subtree is prepared; the outer scope supplies the expected prefix and existing instances remain unchanged. |
| Scope errors and ordinary HTML opt-in in the same page | Required diagnostics are emitted while valid substitutions and unrelated markup remain usable. |

Run the relevant foundation checks when integration changes its startup or shared services. Verify supported behavior in Chrome 132 without experimental flags, using the generated distribution. Record which checks ran, their results, and any unavailable verification environment. Cases depending on an unresolved decision remain pending until that decision is recorded in the specification.

## Open decisions

None currently identified. Record and clarify actual behavioral gaps before implementing affected cases. Do not treat behavior necessarily implied by the governing definitions, designer-authored duplicate IDs, or general invalid HTML as new decisions or validation requirements.

## Completion and handoff

Stage 2 is complete when the supported expansion and substitution behavior passes the required verification, applicable open decisions are resolved, and subsequent stages can consume:

- Stable saved template definitions.
- Expanded instance content with resolved dynamic IDs and configuration strings.
- Instance records preserving the original attribute presence used for click eligibility and selectable defaults.
- Diagnostic context that survives subsequent configuration removal.
- A reusable preparation path for explicitly initialized new subtrees, with results that can be assigned to clone ownership later.

[Stage 3](plan.md#3-configuration-capture-parsing-and-saved-configuration) captures and parses the prepared configuration, resolves list copies, saves accepted values, and applies debug-dependent cleanup. [Stage 4](plan.md#4-live-game-state-expression-evaluation-and-settled-effects) then evaluates that saved configuration against live game state. Stage 7 later connects the same preparation operation to runtime cloner controls and removal.
