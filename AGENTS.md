# WIC agent guide

WIC enhances designer-authored HTML. Solid 2 supplies internal reactivity.

## Working agreement

- Treat design questions and proposals as discussion. Implement requests for
  changes without routine approval pauses between steps.
- Clarify unresolved public behavior when the task depends on it. Choose
  routine implementation details using the existing design and code.
- Keep implementation, documentation, and verification in focused steps.
- Prefer small, direct solutions. Avoid speculative abstractions and validation
  infrastructure; represent declarative formats with TypeScript types.

## Project constraints

- Enhance existing DOM. Do not introduce JSX or Solid-rendered components.
- Preserve browser auto-start through `src/index.ts`.
- Preserve `dist/wic.min.js` as a self-contained IIFE with Solid bundled.
  It is generated output; do not edit it directly.
- `index.html` is an exercise page, not part of the distributed product.
- Use Bun for dependencies and scripts.
- Use tabs and keep code lines at or below 125 characters.

## Context and documentation

- Use `README.md` for setup and usage.
- Before changing public markup, terminology, expansion, or reactivity, read
  the feature-status table and relevant sections of `docs/design.md`.
- Treat documented status as authoritative. Planned behavior is not implemented.
- Update `docs/design.md` with public behavior or terminology changes;
  keep implemented and planned behavior distinct.
- Document public functions, their parameters, and return values, referencing
  the relevant design section. Explain non-obvious helper behavior and
  implementation decisions.
- Comment the major logical steps inside functions, explaining how each step
  contributes to the function's objective.
- Place each comment before the relevant block of code. Explain the block's
  purpose, important ordering, and assumptions. Keep comments concise and
  group related statements under one step comment.

## Verification

- Wait for the user to request typechecking, building, running the application,
  or writing and running tests. Source inspection and formatting checks may
  accompany implementation.
- When build/run and test-writing stages are requested together, build and run
  before writing tests. Complete requested stages without routine approval pauses.
- At the requested verification stage, run `bun run typecheck` and
  `bun run build` for TypeScript changes.
- Use `docs/testing.md` for test work and browser verification. At the requested
  test stage, add or update behavioral tests where the harness covers the change.
- Report completed stages and outstanding work. Changes awaiting required
  verification are implemented but unverified.
