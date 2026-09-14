# Agent Guide

WIC is a TypeScript browser library that adds reusable structures and
declarative reactivity to designer-authored HTML. It is built with Vite and
Bun and uses Solid 2 only as its internal fine-grained reactive runtime.

## Required context

- Read `docs/design.md` before changing public markup, terminology, template
  expansion, or reactive behavior.
- Treat the status labels in `docs/design.md` as authoritative. Planned
  behavior is not implemented behavior.

## Implementation approach

- Treat design questions and proposals as discussion. Write code when the user
  requests implementation; describing a feature does not itself request code.
- Keep implementations small and direct, proportional to the format and
  behavior being implemented.
- Avoid unnecessary abstractions, helper layers, and infrastructure for
  hypothetical future features.
- Avoid excessive defensive checks and validation. Prefer a simple evaluation
  skip and return an error when it is sufficient for the agreed behavior; do not build a validation
  framework around the small declarative format.
- Represent data shapes with TypeScript types. Do not add unused JSON Schema
  definitions or runtime schema validation.
- Discuss unresolved behavior before implementing it instead of filling gaps
  with a large speculative implementation.

## Approval checkpoints

- When coding, work in small, reviewable steps. A step may write one or more
  related files.
- After every step that writes files, show the changes and wait for the user's
  explicit approval before proceeding to the next step.
- Keep implementation, test changes, documentation changes, and verification
  that writes generated files as separate steps. Do not bundle downstream work
  into the current step or delegate it while approval is pending.
- If a step needs rework, revise that step and wait for approval again before
  continuing. These checkpoints save tokens by avoiding downstream work that
  may need to be discarded or rewritten.
- Required documentation and verification still need to be completed through
  these checkpoints before the feature is considered finished.

## Engineering constraints

- Do not introduce JSX or Solid-rendered application components.
- WIC reads and enhances existing designer-authored DOM.
- `index.html` is an exercise page, not part of the distributed product.
- `src/index.ts` is the library entry and must auto-start in the browser.
- `dist/wic.min.js` must remain a self-contained IIFE with Solid bundled.
- Use Bun for dependencies and scripts.
- Use tabs for indentation and keep code lines at or below 125 characters.

## Code documentation

- Give functions a description and explain every parameter and return value.
- Public function descriptions must reference the relevant behavior section in
  `docs/design.md`.
- Helper functions do not need a design-document reference.
- Comment the major steps within a function.
- Explain non-obvious decisions and invariants instead of restating syntax.

## Maintenance

- Update `docs/design.md` in the same change as any public behavior or
  terminology change.
- Keep implemented and planned behavior in separate sections.
- Add or update behavioral tests when a test harness covers the changed area.
- Run `bun run typecheck` and `bun run build` after TypeScript changes.
