# WIC agent guide

Web interactive CYOA (WIC) enhances designer-authored HTML. Solid 2 supplies internal reactivity.

## Working agreement

- Treat design questions and proposals as discussion. Implement requests for
  changes without routine approval pauses between steps.
- Clarify unresolved public behavior when the task depends on it. Choose
  routine implementation details using the existing design and code.
- Keep implementation, documentation, and verification in focused steps.
- Prefer small, direct solutions. Avoid speculative abstractions and validation
  infrastructure; represent declarative formats with TypeScript types.

## Working conventions

- Use Bun for dependencies and scripts.
- Do not edit generated `dist/wic.min.js` directly.
- Use tabs and keep code lines at or below 125 characters.

## Delegation

- For substantial development work, read [docs/development.md](docs/development.md)
  before dividing the work. Use its model assignments and handoff rules.
- Delegate suitable, independent subtasks to cheaper models when delegation
  offers useful savings or parallel progress. Handle small tasks directly.
- Keep requirements, architecture, acceptance criteria, difficult diagnosis,
  and final assessment with the main agent.
- Select the worker's model and reasoning effort explicitly.
- Delegate only work already authorized by the user. Existing verification
  rules still apply.
- Review delegated results before relying on them or reporting completion.

## Context and documentation

- Use `README.md` for setup and usage.
- Before changing a feature, use `docs/design.md#feature-status` to find its
  design file. Read that file's subfeature status table and relevant sections;
  follow dependency links only as needed for the task.
- Treat documented status as authoritative. Planned behavior is not implemented.
- Define required and permitted behavior explicitly. Behavior necessarily
  implied by those definitions is also part of the specification.
- Do not restate consequences of existing definitions as separate rules.
- Behavior neither explicitly defined nor necessarily implied is unsupported.
  Missing definitions alone do not create open design decisions.
- Record an open decision when an explicitly required or planned feature
  leaves a behavioral choice that existing definitions cannot resolve.
- Check project discussions and proposed changes against the relevant design
  definitions and their necessary implications.
- Before updating design docs, bring up any inconsistencies between the
  discussion and the existing design, citing the owning sections and explaining
  the affected behavior.
- Resolve unclear intent before editing. For a clearly requested rule change,
  explain which existing rule it replaces and proceed.
- Update the owning definition and affected references together, then review
  the affected design pages for consistency.
- Update the owning feature file and its subfeature status when behavior or
  implementation status changes. Keep the overview and terminology in
  `docs/design.md` current, with implemented and planned behavior distinct.
- Keep each detailed rule in one owning section and link to it from related
  features. Maintain implementation pointers using source paths and symbol names.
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
