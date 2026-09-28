# Delivery and runtime behavior

This page owns distribution, browser readiness, document lifetime, and the
boundary for later insertions. Internal ownership and tooling belong to the
[runtime technical design](../technical/runtime.md).

## Runtime and distribution

The library is delivered as one self-contained browser script,
`dist/wic.min.js`. A consuming page needs no separate reactivity installation,
package manager, or application JavaScript. WIC enhances the designer's
existing HTML and CSS.

## Browser startup and runtime ownership

WIC starts one runtime for the current document once the document is ready.
If the bundle loads after readiness, startup is immediate. Refreshing the page
creates a new document and runtime. There is no public restart, dispose, or
manual `initialize(root)` API.

Startup follows the [observable initialization order](initialization.md#initialization-order).
Clicks are handled after configuration initialization, without waiting for
live queries to reach a stable state. [Reset](state.md#reset) operates within
this document lifetime.

## Later insertions

Automatic discovery, expansion, initialization, and final-ID assignment for
instances and definitions inserted after startup are planned. The activation
and detection mechanism remains [unresolved](open-decisions.md#later-insertions).
Current support is recorded in [runtime status](../technical/runtime.md#feature-status).

Click eligibility for later elements follows [click selection](state.md#click-selection).
Handling a click does not expand an element or initialize its configuration.
