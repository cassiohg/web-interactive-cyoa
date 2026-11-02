# Implementation plan

Web Interactive CYOA (WIC) enhances designer-authored HTML with interactive choices, counters, and behaviors while preserving the designer's control over the page layout. Designers supply HTML, CSS, and WIC configuration; the distributed JavaScript bundle supplies the interactivity.

This document divides implementation into ten stages, ordered by their dependencies. Detailed plans belong in separate files in this directory and should be linked from their corresponding stages when written.

The behavioral specification remains [objectives.md](../design/objectives.md) and [behaviors.md](../design/behaviors.md), including behavior necessarily implied by their definitions. Runtime initialization must follow the specified [execution order](../design/behaviors.md#execution-order).

## First working milestone

A useful first milestone is a page containing two instances of a choice template and a `wic-counter` displaying their `gold` total. WIC expands the template, saves each choice's configuration, and enables selection. Selecting a choice with `gold += -2` changes the total from zero to negative two and updates the display. Deselecting it removes that contribution and returns the total to zero.

This example connects the foundations, template expansion, configuration processing, reactive model, and interaction work in stages 1 through 6. Later stages extend that working system with cloning, summaries, and reset.

## Work within each stage

Requirements analysis and acceptance planning are part of each stage. Before implementing a stage, identify its relevant requirements and implications, record unresolved behavioral decisions, and clarify any that block the work. Its detailed plan should define focused acceptance cases and verification appropriate to that stage. A stage is complete after its implementation and required verification have produced the expected results.

Introduce feature-specific data structures and registry contents in the stages that use them. Shared lifecycle requirements, such as saved configuration, initialization timing, resource ownership, and cleanup, must remain consistent across stages.

Each stage recommends a model and reasoning effort for its coordinating coding agent. Focused delegated work follows the [task handoff guide](../work-handoff.md#model-assignments). These are starting recommendations based on the work involved; the same behavioral requirements and verification apply with any model. Model names in a plan do not change the active model or its settings.

The recommendations apply [OpenAI's model-selection guidance](https://developers.openai.com/api/docs/guides/model-selection) to WIC and were reviewed on 2026-10-27.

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

### 3. Expression engine

Recommended model: **GPT-6.1 Sol** (`gpt-6.1-sol`), **medium** reasoning.

Configure the expression syntax, validate parsed trees, implement rounding functions, and establish evaluation through a supplied context for counter reads, instance-state calls, and copies. Apply the specified parsing and evaluation error rules. Subsequent stages connect saved configuration and reactive state to this engine.

Completion: permitted expressions can be parsed, saved, validated, and evaluated with the required operators, function validation, and diagnostics.

### 4. Configuration parsing and copying

Recommended model: **GPT-6.1 Sol** (`gpt-6.1-sol`), **high** reasoning.

Parse contribution, exclusive-group, and color lists with their quoting and error-isolation rules. Implement clipboard storage, list-copy expansion and precedence, and expression copies with runtime validation and cycle detection. Save accepted configuration independently of the DOM and apply configuration removal or retention according to debug settings.

Completion: accepted configuration remains usable after its DOM attributes are removed or changed, copying follows the specified rules, and invalid configuration preserves as much valid content as required.

### 5. Reactive game model

Recommended model: **GPT-6 Astra** (`gpt-6-astra`), **high** reasoning.

Connect counters, contributions, instance states, colors, and conditional exclusive-group membership through Solid's dependency tracking. Implement state precedence, selectable checks using prospective contributions, contribution updates while selected, and atomic exclusive selection. Preserve the specified defaults and invalid-result behavior.

Completion: state and counter changes propagate correctly across instances, including freezing and higher-precedence exceptions to exclusivity. WIC does not add detection of nonsettling reactive updates, which the specification explicitly excludes.

### 6. Initial setup and basic interaction

Recommended model: **GPT-6 Astra** (`gpt-6-astra`), **high** reasoning.

Connect the preceding stages through the initialization sequence. Settle initial state and DOM effects before enabling freeze expressions, then settle their effects. Implement `wic-counter`, state-change logging, and click routing to the nearest eligible target. Provide initialization points for selector-dependent elements and baseline capture as those features are added.

Completion: the first working milestone operates through the generated bundle, initialization respects the required settling phases, and user clicks are enabled only after setup completes.

### 7. Runtime cloning and removal

Recommended model: **GPT-6 Astra** (`gpt-6-astra`), **high** reasoning.

Implement cloners and removers using the initialization pipeline for new subtrees while existing instances remain reactive. Support placement, limits, retained location targets, remover pairing, and temporary click suppression during clone initialization. Track ownership and perform cleanup for nested instances, contributions, saved configurations, and clones owned by removed cloners.

Completion: WIC can create and remove clones with the specified initialization, targeting, and cleanup behavior, including restrictions on insertion into summary shadow trees. External DOM removal does not itself trigger WIC cleanup.

### 8. Live summaries

Recommended model: **GPT-6 Astra** (`gpt-6-astra`), **high** reasoning.

Implement source selection, ancestor filtering, document ordering, shadow-tree rendering, and stylesheet snapshots. Synchronize source DOM changes and nested summaries while keeping mirrored WIC elements inert and avoiding document ID conflicts. Integrate clone additions and removals, selection-controlled visibility, and persistent summary-cycle exclusions.

Completion: summaries initialize at the required time and mirror eligible instances with the specified content, styling, visibility, synchronization, and cycle behavior.

### 9. Reset from the original settled baseline

Recommended model: **GPT-6 Astra** (`gpt-6-astra`), **high** reasoning.

Capture the baseline once after complete initial setup and all resulting state and DOM effects have settled. Implement reset in the specified order: remove clones, restore remaining WIC state including frozen values, settle resulting changes, and reevaluate cloner locations. Preserve the automatic-ID sequence and summary-cycle exclusions.

Completion: repeated resets restore the recorded baseline under the defined reset rules and finish after the resulting DOM effects and mirror updates have settled.

### 10. Integration and distribution verification

Recommended model: **GPT-6 Astra** (`gpt-6-astra`), **high** reasoning.

Verify complete scenarios combining templates, copied configuration, counters, freezing, exclusivity, cloning, summaries, and repeated resets. Check initialization timing, error isolation, and operation in Chrome 132 using the generated bundle. Address integration failures without changing specified behavior implicitly.

Completion: the distributed bundle satisfies the cross-feature acceptance cases and browser requirements, supported by the focused verification completed within preceding stages.
