# Implementation plan

WIC enhances designer-authored HTML with reusable templates, configurable choice behavior, and interactive controls. Implementation proceeds from the browser runtime and template expansion through configuration processing, reactive game state, interaction, reset, summaries, and cloning.

The roadmap has eight stages. Detailed plans belong in separate files and are linked from their corresponding stages below.

The governing definitions are [objectives.md](../design/objectives.md) and [behaviors.md](../design/behaviors.md), including their necessary implications. Development stages are distinct from the required [runtime execution order](../design/behaviors.md#execution-order).

## First working milestone

Consider this designer-authored page:

```html
<template id="gear-choice">
  <h2><placeholder for="title">Equipment</placeholder></h2>
</template>

<gear-choice id="rope" selected="gold += -2">
  <replacement for="title">Rope</replacement>
</gear-choice>
<gear-choice id="tent" selected="gold += -3">
  <replacement for="title">Tent</replacement>
</gear-choice>
<wic-counter expression="gold"></wic-counter>
<wic-reset>Reset</wic-reset>
```

1. Stage 2 expands both choices and records their original configuration presence.
2. Stage 3 reads the prepared elements, captures source context for diagnostics, parses expressions, resolves list copies, and saves accepted configuration before removing attributes.
3. Stage 4 creates counter and instance-state storage, evaluates the saved expressions through it, and settles state and DOM effects. The counter initially displays zero.
4. Stage 5 records that settled initial state, implements its restoration, and enables choice and reset clicks. Selecting Rope changes `gold` to -2; deselecting it returns the total to zero. Reset after selecting both choices restores their original deselected state and the zero total.

This establishes configuration capture, evaluation, state, display, interaction, and reset together through the generated bundle. Summaries and cloning extend that working system in stages 6 and 7.

## Planning and verification

Each detailed plan identifies its governing requirements, inputs, ordered work, data ownership, and completion checks. Follow the [development guide](../development.md#before-implementation) to establish execution timing and the lifetime of retained values. Implement data capture or creation before the processing that uses its results, and verify the connected path as well as its individual components.

A stage is complete after its implementation and required focused and integration checks pass. Detailed plans record any unresolved behavior that affects their work. The full feature set is complete after the final integration stage.

Model recommendations follow the [task handoff guide](../work-handoff.md#model-assignments). Use its scope and delegation rules for individual tasks.

## Runtime initialization

Configuration is captured and saved before cleanup and before reactive evaluation. All instance-state and configuration registration completes before computations run. New state and DOM effects settle with new freezes disabled, then settle again after those freezes are enabled. Selector-dependent initialization follows; summaries additionally wait for window load. The original baseline is captured once after complete initial setup, and only then are clicks enabled.

Summary and cloner initialization must finish before baseline capture. Cloning reuses the prescribed subtree phases while existing instances remain reactive and never replaces the original baseline.

## Stages

### 1. Runtime foundation

**Status: Completed (2026-10-31).**

Verification passed: TypeScript/Vite build, focused Bun helper/component suites,
Chrome 132 bundle/startup/playground checks, and automatic browser download/cache reuse.

Detailed plan: [Stage 1: Runtime foundation](stage1.md).

Recommended model: **GPT-6.1 Sol** (`gpt-6.1-sol`), **medium** reasoning.

Establish the specified TypeScript/Vite build, minified IIFE distribution, bundled Solid 2, and Chrome 132 compatibility. Implement one-time startup, automatic ID allocation, contextual diagnostics, and initial debug configuration handling. Provide the shared runtime services that subsequent stages need.

Completion: the generated script loads into a designer's HTML page, starts at the required time, saves debug settings, and provides consistent IDs and diagnostics.

### 2. Template expansion and dynamic parameters

Detailed plan: [Stage 2: Template expansion and dynamic parameters](stage2.md).

Recommended model: **GPT-6.1 Sol** (`gpt-6.1-sol`), **high** reasoning.

Discover and save template definitions, apply attribute defaults, and resolve placeholders and replacements before expanding nested instances. Enforce the limit of 100 active template invocations on an expansion path, shared by all templates. Stop only the invocation that would exceed the limit, retain expansions already started, and check sibling branches and later independent invocations against their current active paths. Resolve scoped dynamic parameters, including `wic-dynamic`. Preserve the attribute presence that determines click eligibility and selectable defaults before configuration validation.

Completion: eligible templates expand with the specified replacement, nesting-limit, scope, and ID behavior; nesting-limit violations are reported without a separate definition scan or persistent template invalidation; saved definitions remain reusable for later cloning.

### 3. Configuration capture, parsing, and saved configuration

Detailed plan: [Stage 3: Configuration capture, parsing, and saved configuration](stage3.md).

Recommended model: **GPT-6.1 Sol** (`gpt-6.1-sol`), **high** reasoning.

**Prerequisites:** the runtime services from stage 1, including diagnostics and saved debug settings, and stage 2's prepared elements, resolved attribute values, captured substitution originals, and prevalidation attribute-presence metadata.

Read configuration from the elements collected by preparation. Implement the following work in order:

1. Capture configuration attributes and their original complete values, using stage 2's substitution originals where available and the current value otherwise. Identify scalar expressions and extract list items, labels, and expression text while respecting quoting and escapes. Preserve the required error isolation for malformed list structure, including unterminated strings. Associate extracted text with its source element, attribute, original value, and item.
2. Implement WIC expression parsing and whole-tree validation using the specified library. Configure the permitted syntax and operator meanings; validate node kinds, function shape, and argument counts. Parse the scalar and item expressions produced by the preceding step without evaluating them. Retain validated trees and captured source context with their owning configuration.
3. Complete local configuration validation using those parsed expressions: state and clipboard expressions, counter-display configuration, contribution/group/color item rules, optional group conditions, identifier restrictions, and reserved color names. Preserve valid items when another expression is discarded.
4. Make all parsed targets in the initialization batch available before resolving standalone list copies. Implement compatible target lookup, literal arguments, nested copying, precedence, and complete cycle diagnostics with invalidation of participating calls. Defaults do not supply copyable expressions.
5. Save accepted expressions, effective lists, and their source context independently of the DOM. Preserve the prevalidation presence metadata. Apply configuration cleanup or accepted-value retention, including clipboard removal and child promotion, using the saved debug settings.

This stage handles the expression/list configuration used by instances, clipboards, and counter displays. Control and summary configuration is implemented with those features in stages 5–7 and joins the same runtime configuration phase. Expression-copy evaluation belongs to stage 4, where its arguments and target expressions use the live receiving context.

**Completion:** production startup processes prepared configuration through capture, parsing, saved target lookup, list resolution, and cleanup. Saved records preserve accepted trees, effective lists, and the source context needed for evaluation and diagnostics after DOM changes.

**Critical verification:** use prepared markup with dynamic values, malformed list items, forward references, conflicting copied/local labels, cycles, and both debug modes. Check capture and diagnostics together and inspect saved configuration after attribute or clipboard removal, alongside the focused parser suites.

### 4. Live game state, expression evaluation, and settled effects

Recommended model: **GPT-6 Astra** (`gpt-6-astra`), **high** reasoning.

**Prerequisites:** accepted configuration and source context from stage 3, plus the reactive owner and shared runtime services.

Create counter storage and instance-state records with their defined defaults and saved identities. Register every instance and its configuration before evaluating reactive expressions. Implement state reads and updates, then connect the evaluator to the counter getters, instance-state accessors, and saved-configuration lookup.

Implement expression evaluation using the saved trees: arithmetic and logical behavior, branch-dependent reads, rounding, instance-state calls, argument string conversion, and expression copies into the saved-configuration lookup. Preserve the receiving context through copy arguments and copied expressions. Validate evaluated targets each time, track active copy chains, and propagate failures to the owning configuration. Target availability does not schedule reevaluation or retries.

Connect evaluation results to contributions, instance states, colors, conditional group membership, and `wic-counter` display. Apply their distinct invalid-result rules, including zero for every contribution result that is not a finite number. Implement contribution replacement, zero reads without counter creation, counter-overflow diagnostics, state precedence, freezing, and atomic exclusive-selection transitions. Deselected selectable checks use prospective own contributions evaluated against current game state.

Integrate registration, computation setup, and both settling phases into startup: settle with new freezes disabled, enable those freezes, then settle their effects. Include state-change logging and the corresponding DOM effects. Stage 5 uses this settled state for baseline capture and connects user clicks and restoration.

**Completion:** saved configuration drives reactive state and the displayed page. Evaluation reads registered counter and instance state, resolves expression copies from saved configuration, and applies the specified result rules. Registration and settling occur in the specified order.

**Critical verification:** exercise real reactive reads and branch changes, copied expressions under receiving contexts, prospective selectable values, changing selected contributions, state precedence, frozen values/classes, exclusivity, display errors, and both initialization settling phases. Verify original diagnostics after cleanup. WIC must not add nonsettling-update detection or promise a cross-instance evaluation order or a particular otherwise-valid settled outcome.

### 5. Choice interaction and reset of the initial page

Recommended model: **GPT-6 Astra** (`gpt-6-astra`), **high** reasoning.

**Prerequisites:** settled state, DOM effects, and state-transition operations from stage 4.

Implement baseline capture and restoration. Capture the original settled WIC state once after complete initial setup. Save the state required for restoration, including values retained by freezing. Restore that state on reset and allow resulting state and DOM effects to settle.

Connect choice clicks to the existing state transitions and implement `wic-reset` capture and behavior. Enable clicks only after initial setup and baseline recording. Select the nearest eligible target using saved attribute-presence metadata; an eligible target that cannot act still prevents fallthrough to an ancestor. Reset and repeated interactions use saved configuration, preserve the automatic-ID sequence, and never replace the original baseline.

This stage completes the first working milestone with choice interaction and reset. Summary and cloner initialization and reset behavior are integrated in stages 6 and 7.

**Completion:** choices, counter display, and reset work together through the generated bundle. Repeated resets restore the settled initial state. Click handling respects initialization timing, target selection, and state restrictions.

**Critical verification:** select and deselect the example choices, reset after multiple changes, and repeat. Include frozen initial state, invalid selectable configuration with retained click eligibility, nested eligible targets, and a page loaded after native readiness events have already occurred.

### 6. Live summaries and their initialization/reset integration

Recommended model: **GPT-6 Astra** (`gpt-6-astra`), **high** reasoning.

**Prerequisites:** registered instances and settled DOM effects, source selection state, native readiness, and the working initialization and reset paths.

Add summary configuration capture and saving to the configuration phase. After state settling and window load, resolve the saved selector against the document and initialize summaries from real source instances. Implement eligibility, outermost matching ancestor filtering, document order, preservation of authored content in a shadow root, and independent fixed stylesheet snapshots with the specified error isolation.

Create and synchronize mirrors while keeping them inert. Apply the root attribute/class exclusions and selection-driven visibility. Propagate source DOM changes, including nested summaries and changes made outside WIC. Detect summary cycles, report them, and retain their exclusions for the summary lifetime and across reset.

Integrate summary initialization before baseline capture and click enabling. Extend reset completion to include resulting mirror updates, while preserving stylesheet snapshots and cycle exclusions as specified. Clone-driven mirror additions and removals are implemented in stage 7.

**Completion:** initial-page summaries render and remain synchronized with their sources, survive reset correctly, and follow the prescribed startup order. Their source membership and synchronization operations support clone integration in stage 7.

**Critical verification:** nested source filtering, authored summary content, load timing, unavailable stylesheets, fixed snapshots, independent mirror visibility, external source DOM edits, nested propagation, and cycle exclusions surviving both changed conditions and reset.

### 7. Clone creation, ownership, removal, and integration

Recommended model: **GPT-6 Astra** (`gpt-6-astra`), **high** reasoning.

**Prerequisites:** saved templates and reusable preparation, the connected configuration/state initialization path, working summaries, and working reset.

Capture and save cloner/remover configuration, then initialize the controls from those saved values. Implement template targeting, placement modes/order, integer limits, retained location targets and requery rules, remover pairing, and temporary click suppression during clone initialization. Evaluate selector-dependent behavior at the required settled runtime phase. Check the actual insertion point against summary shadow trees, including retained targets and sibling placement.

Implement clone creation and disposal. Record each root clone's nested instances, saved configurations, reactive resources, and nested cloners during initialization, including clipboard records before their wrappers are removed. Removal uses these ownership records to dispose of resources, withdraw contributions, and delete associated registrations and configuration. A root clone counts once toward the limit; removing a cloner also removes the clones it owns elsewhere.

Reuse the initialization phases for only the new subtree: register all new configuration and state before evaluation, keep existing instances reactive, and apply the two settling phases to the new instances' freezes. Do not repeat debug evaluation, rediscover templates, or replace the original baseline. External DOM removal does not itself perform WIC cleanup; apply the specified retained-clone cleanup when a remover acts.

Connect clone additions/removals to summary membership and mirror updates. Extend reset to remove all clones and their owned resources before restoring remaining baseline state, settle, then reevaluate and replace cloner location targets and finish resulting DOM/mirror updates. Initialize controls before the one-time baseline capture. Preserve the automatic-ID sequence and summary-cycle exclusions.

**Completion:** clone creation and removal use the recorded ownership and cleanup paths, summaries track added/removed instances, and reset removes all clone-owned state before restoring the original page state.

**Critical verification:** nested clones, cloners whose clones are elsewhere, clipboard targets removed with their clone, externally detached retained clones, limits, invalid/replaced locations, insertion into summary shadow trees, summary membership changes, active existing reactivity during initialization, and repeated resets.

### 8. Complete integration and distribution verification

Recommended model: **GPT-6 Astra** (`gpt-6-astra`), **high** reasoning.

**Prerequisites:** the connected feature paths and focused verification from stages 1–7.

Verify complete scenarios combining templates, scopes, copied configuration, counters, states, freezing, exclusivity, clicks, cloning, summaries, and repeated resets. Exercise the full initialization order, missing or changing targets, errors after configuration removal, ownership cleanup, and native readiness. Check retained data through creation, use, and disposal or page lifetime.

Use the generated minified IIFE in Chrome 132 without experimental flags and the applicable checks in [docs/test.md](../test.md). Confirm bundled dependencies, no added application export API, source/playground behavior, and distribution behavior. Address integration failures within the owning feature path rather than silently changing the specification.

**Completion:** the distributed library satisfies the full behavioral and browser requirements. Startup, state updates, error handling, resource cleanup, and reset pass the combined acceptance cases.

## Feature coverage

| Feature | Implementation stages |
| --- | --- |
| Expression engine | Syntax/tree validation and source-context integration in stage 3; evaluation against live state and saved targets in stage 4. |
| Configuration parsing and copying | Capture, lists, saved lookup, list copies, and cleanup in stage 3; expression-copy evaluation in stage 4. Control and summary configuration is implemented in stages 5–7. |
| Reactive game model | State storage, expression evaluation, updates, and settling in stage 4. |
| Initial setup and interaction | Connected progressively in every stage; reactive setup/display in stage 4 and baseline-aware click handling in stage 5. |
| Runtime cloning and removal | Stage 7, after summaries and reset are available for direct integration. |
| Live summaries | Stage 6 for initial sources and reset integration; clone additions/removals in stage 7. |
| Reset | Capture and restoration together in stage 5, extended with each new feature in stages 6 and 7. |
| Integration/distribution verification | Focused integration in each stage and complete verification in stage 8. |
