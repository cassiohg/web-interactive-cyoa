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

## Task recovery

- For long-running or substantial multi-step tasks, maintain a recovery log
  at `agents/<task-id>.md`, relative to the repository root.
- Generate the task ID once using `YYYYMMDD-<short-description>-<random-suffix>`.
  Record it inside the file and report it to the user when creating the log.
  Keep the same ID and file when resuming.
- Before starting work, record the objective, requested scope, constraints,
  accepted decisions, authorized verification stages, workspace and branch,
  relevant files, and ordered steps with completion criteria.
- Track each step as `pending`, `in_progress`, `completed`, or `blocked`. Save
  `in_progress` before executing a step. Mark it completed only after observing
  its result, recording the changes, relevant outputs, and verification status.
- Update the log after meaningful progress within a long step and whenever
  the user changes the scope or a decision. Keep an explicit next action and
  enough context to continue without the original conversation.
- Write checkpoints through a temporary file and atomic replacement so an
  interrupted write preserves the previous checkpoint. The coordinating agent
  owns the log and records delegated work and its results.
- When asked to continue, locate the log by the supplied ID or match unfinished
  logs against the task context. Ask which task only when the match is ambiguous.
- Before resuming, read current project instructions and reconcile the log with
  the actual workspace, running commands, and recorded external actions.
  Determine whether the interrupted step already completed or partly succeeded.
  Continue or safely rerun unfinished work without duplicating completed effects.
- Existing authorization and verification rules apply during recovery.
  Keep completed steps unless changes or new evidence invalidate their results.
- Keep the log concise, preserve important decisions and completion evidence,
  and mark the task completed when the requested scope is finished.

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
