# Agent guide

Web interactive CYOA (WIC) enhances designer-authored HTML to provided user interactivity. Solid 2 supplies internal reactivity.

## Working agreement

- Treat design questions and proposals as discussion.
- Clarify unresolved public behavior when the task depends on it.

## Delegation

- Before dividing any work, read [docs/work-handoff.md](docs/work-handoff.md)
  and use its model assignments and handoff rules.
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
- Define required and permitted behavior explicitly. Behavior necessarily
  implied by those definitions is also part of the specification.
- Record an open decision when an explicitly required or planned feature
  leaves a behavioral choice that existing definitions cannot resolve.
- Check project discussions and proposed changes against the relevant design
  definitions and their necessary implications.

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
