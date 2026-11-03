# Stage 1: Runtime foundation

This is the detailed plan for [stage 1 of the implementation plan](plan.md#1-runtime-foundation). It describes planned work and verification; it does not report completed implementation.

## Purpose and outcome

WIC runs inside a designer's HTML page. Its foundation must load without requiring the designer to write JavaScript, begin initialization at the required time, and supply consistent services to the features implemented in later stages.

At the end of this stage, the generated bundle will start once, save the initial debug settings, allocate automatic IDs when requested, and report errors with enough configuration context to diagnose them. A small internal runtime context will make these services available to subsequent initialization work.

The governing requirements are in [objectives.md](../design/objectives.md) and [behaviors.md](../design/behaviors.md), especially [Runtime](../design/behaviors.md#runtime), [Automatic ID](../design/behaviors.md#automatic-id), [Execution order](../design/behaviors.md#execution-order), [wic-debug](../design/behaviors.md#wic-debug), and [Errors](../design/behaviors.md#errors).

## Example: loading a page with debug configuration

A designer might load the distributed bundle from a page containing:

```html
<wic-debug keep-configurations state-change></wic-debug>
<wic-debug keep-configurations="false"></wic-debug>
<script src="wic.min.js"></script>
```

The two debug elements demonstrate the rule that only the first one determines the settings:

1. The bundle begins initial setup after `DOMContentLoaded`. If that event has already occurred, setup proceeds immediately.
2. WIC reads the first debug element and saves both settings as enabled.
3. WIC keeps that evaluated element because `keep-configurations` is enabled and removes the second debug element.
4. Later initialization receives the saved settings. Editing the retained element does not change those settings.

The next implementation stage will add template expansion after this preparation. Actual configuration retention and state transitions are implemented by the later features that use these settings.

## Scope and implementation boundaries

This stage owns the build and loading contract, document readiness, one-time startup, automatic ID allocation, diagnostic reporting, and initial debug configuration handling.

Template definitions, parsed configurations, and reactive instance records acquire their data structures in the stages that implement those features. The runtime context should accept those additions as needed. Resource ownership and disposal behavior are developed with the features that create those resources.

When implementation begins, reconcile this plan with the existing package, source, build, and verification setup. Preserve useful existing work and follow applicable project instructions. Record and clarify any unresolved public behavior that blocks implementation before choosing its behavior.

## Implementation steps

### 1. Establish the build and loading contract

Inspect the current setup and make the changes needed to satisfy the specified distribution requirements:

- Use the npm project and Vite build arrangement defined by the specification.
- Use `src/index.ts` as the library entry and produce the minified IIFE `dist/wic.min.js`.
- Bundle Solid 2 and the runtime dependencies used by WIC. The designer must not need to install packages or supply dependency globals.
- Select the latest dependency versions compatible with the required framework and Chrome 132. Verify the available package APIs when implementing their integration.
- Keep the distributed library without a public export API.
- Preserve the exercise page's role as designer-authored HTML served by Vite.
- Configure generated syntax for the supported browser and account for browser APIs used by the foundation. A build target alone does not establish API compatibility.

The entry module should connect the startup implementation to script loading. Domain behavior will be added through later stages.

**Deliverable:** a reproducible build and a generated script that can be loaded from an ordinary HTML page.

**Focused verification:** build the distribution and load the generated artifact in a minimal browser fixture. Confirm that loading does not require module imports, dependency globals, or consumer JavaScript. Verify the foundation in Chrome 132 without experimental flags.

### 2. Implement automatic ID allocation

Provide one allocator for the document's WIC runtime. Other features request an ID through this service when they need one for an element that lacks one.

Required behavior:

- Preserve an ID already supplied by the designer.
- Generate IDs in the format `<tag name>_<incrementalNumber>` using the browser-normalized element name.
- Share the numeric sequence across all tag names.
- Check whether a candidate ID already exists in the document and advance the sequence until an available candidate is found.
- Assign the chosen ID to the element so subsequent requests preserve it.
- Retain the sequence throughout the runtime's lifetime. Later reset implementation must preserve its current value.

Designer-supplied duplicate IDs and collisions caused by designer configuration remain subject to the specification's designer-responsibility rules. Automatic allocation must avoid introducing an existing document ID itself.

**Deliverable:** a shared, on-demand ID service independent of template expansion and configuration parsing.

**Focused verification:** request IDs for different element types, include an occupied candidate in the document, request an ID again for an already identified element, and verify that existing designer IDs remain intact. Check that the sequence continues across calls made by different consumers of the service.

### 3. Implement contextual diagnostics

Provide common reporting functions for configuration errors, configuration warnings, and optional state-change messages. Function and module names are internal implementation choices.

A configuration diagnostic must carry:

- The actual source DOM element in `source`, retained by reference.
- The attribute name where the error originated.
- The attribute value being processed.
- The reason for the error.
- The offending portion of the value, when it can be identified.
- Additional relevant details when supplied, such as evaluated arguments or the participants in a cycle.

Keep `attributeName` and the original `attributeValue` as saved fields alongside `reason`, independently of later DOM reads. Retain the source element itself by reference so authors can inspect it in the console, including after it changes or is removed. Parsing and evaluation stages retain both the element reference and captured attribute context for later diagnostics.

Configuration errors must be reported independently of debug settings. Debug settings control the optional state-change messages. Do not suppress required errors through a debug flag or an error-deduplication policy.

Each feature owns detection and the specified handling of its errors. The common reporting service formats and emits the supplied diagnostic. Warnings must also be available for requirements such as reporting a value on the `scope` attribute.

**Deliverable:** reporting functions and a source-context representation usable by both initialization and later runtime evaluation.

**Focused verification:** capture console output and confirm that the required source information remains available after the original attribute is changed or removed. Verify that missing optional detail does not prevent reporting and that configuration errors remain visible with debug settings disabled.

### 4. Read and save the initial debug settings

Before template expansion, find the `wic-debug` elements present in the document and evaluate only the first in document order.

For each recognized setting, trim leading and trailing whitespace from its present attribute value, then use the specified interpretation:

| Attribute value after trimming | Saved setting |
| --- | --- |
| Attribute absent | Disabled |
| Empty value, including a bare or whitespace-only attribute | Enabled |
| Value `true`, `t`, or `1` | Enabled |
| Any other value | Disabled |

Apply this to `keep-configurations` and `state-change`. If there is no debug element, both settings are disabled.

After reading the settings:

- If `keep-configurations` is enabled, retain the evaluated element and remove all other debug elements found in the document.
  On the retained element, replace each true setting's attribute value with its trimmed value; leave false settings' values as authored.
- Otherwise, remove all debug elements found in the document.
- Save the two resulting booleans independently of the DOM.
- Use those saved settings throughout the runtime. Template expansion, cloning, reset, and later DOM edits must not cause them to be reevaluated.

Connect the saved `state-change` setting to the diagnostic service. When enabled, its state-change reporting function emits the instance ID, changed state, and new value. The reactive-model implementation will call that function when state changes occur.

Configuration parsing will later use `keep-configurations` to implement attribute retention and accepted-value presentation. This stage establishes the setting and its initial debug-element removal behavior.

**Deliverable:** saved debug settings and the initial debug-element processing operation.

**Focused verification:** cover each value category, no debug element, and multiple elements with conflicting settings. Verify the retained element, conditional replacement with trimmed values, and removals. Change the retained element afterward and confirm that the saved settings and logging behavior remain unchanged.

### 5. Assemble the runtime context and one-time startup

Connect the preceding services through a small internal runtime context containing the document reference, ID allocator, diagnostic services, saved debug settings, and readiness coordination.

Implement the startup sequence:

1. Establish readiness coordination when the bundle executes.
2. Begin initial document setup after `DOMContentLoaded`, proceeding immediately if that event has already occurred.
3. Guard setup before doing its work so repeated startup requests cannot create another initialization, including while the first request is pending.
4. Read, save, and apply the initial debug configuration.
5. Make the prepared runtime available at the point where stage 2 will begin template expansion.

Provide separate coordination for the window's `load` event. Summary initialization will use it in addition to its state-settling requirements. If `load` has already occurred, the readiness operation must complete immediately. Waiting for `load` must not delay the start of template expansion beyond its own document-readiness requirement.

Readiness handling must preserve the specified event boundaries for early and late script execution. Implement and verify these boundaries using browser lifecycle information and events, without relying on arbitrary delays.

The later initial-setup stage will coordinate reactive settling, selector-dependent initialization, baseline capture, and click activation. The foundation supplies readiness and the single startup boundary those operations need.

**Deliverable:** one startup path and an internal runtime context usable by subsequent stages, without adding a public runtime API.

**Focused verification:** load the bundle before `DOMContentLoaded`, after that event but before `load`, and after both events. Confirm that setup runs once at the required time in every case. Exercise repeated startup requests both while pending and after completion. Verify that initial setup and the separate load readiness operation observe their respective event requirements.

### 6. Verify the integrated foundation

Run the focused checks above through the project's applicable verification setup, then exercise the generated bundle in browser fixtures that combine readiness, debug configuration, IDs, and diagnostics.

The integrated verification must establish that:

- Script loading starts the foundation through the intended entry point.
- Debug settings are saved before subsequent initialization work can consume them.
- All consumers share the same ID sequence and saved debug settings.
- Optional state-change messages follow the saved setting, while required error reports remain enabled.
- Attribute changes preserve captured attribute context and the source element reference in later diagnostics.
- Repeated startup requests do not repeat debug processing or create another runtime initialization.
- The generated artifact runs in Chrome 132 without experimental flags or designer-supplied dependency code.

Use the generated distribution for the browser verification so the checks cover bundling as well as source behavior. Record the verification performed and its results. If a required browser or other verification environment is unavailable, leave that check explicitly pending and report the limitation.

**Deliverable:** observed verification results for the foundation and the distributed artifact.

## Completion and handoff

Stage 1 is complete when its build, startup, ID, diagnostic, and debug requirements pass the required verification. Its implementation should provide the following to [stage 2](plan.md#2-template-expansion-and-dynamic-parameters):

- A working distributed entry and a single initialization boundary after document readiness.
- Saved debug settings already applied to the initial debug elements.
- A shared automatic-ID allocator.
- Diagnostic reporting that retains source elements and preserves original attribute context independently of later DOM edits.
- A separate load-readiness operation available for later summary initialization.

Template expansion can then be implemented at the prepared initialization boundary, using these services and following the specification's runtime execution order.
