# Agent guide

Web interactive CYOA (WIC) enhances designer-authored HTML to provided user interactivity.

## Context

- Use `README.md` for setup and usage.
- Use the design docs [objectives](docs/design/objectives.md) and [behaviors](docs/design/behaviors.md) to understand the project and as context for design workflows where project behaviors and definitions are being discussed.
- Use [implementation plan](docs/implementation/plan.md) as roadmap for implementing the project.
- Use [development guide](docs/development.md) for implementation workflows and code conventions.
- Use [test](docs/test.md) as a guide for project tests.

## Working agreement

- Treat design questions and proposals as discussion.
- Clarify unresolved public behavior when the task depends on it.
- For small, explicit user-reported changes to a file already read, reconstruct the working version from the previously read contents and the reported changes instead of rereading the file. Treat that version as inferred, not verified on disk. Reread only when saved contents must be verified, the change is ambiguous, or the relevant content is no longer available in context. When rereading, explain why and limit the read to the relevant section where possible.
- Infer behavior from the existing definitions and their necessary implications before asking for clarification. Do not treat details that can be inferred as new behavioral decisions requiring confirmation.
- Define required and permitted behavior explicitly. Behavior necessarily implied by those definitions is also part of the specification.
- Keep specifications and implementation plans focused on their purpose. Do not expand them merely to restate inferred behavior or describe implementation mechanics; let the code and concise comments explain those details. Change the governing definitions only when an actual behavioral gap or requested change requires it.
- Record an open decision when an explicitly required or planned feature leaves a behavioral choice that existing definitions cannot resolve.
- Check project discussions and proposed changes against the relevant design definitions and their necessary implications.

## Documentation style

Write for both humans and agents encountering the project for the first time. Prioritize understanding and precision over minimizing word count.

- Establish the big picture first: explain the problem, the purpose of the system, its main concepts, and how those concepts interact. Introduce terms before relying on them.
- For substantial guides and specifications, progress from overview → concrete example → detailed behavior → implementation details. Readers should understand what the system does before learning its internal machinery.
- Include a small example early and explain what happens step by step. Use it to connect concepts rather than merely demonstrate syntax.
- Preserve useful code examples. Condense repetitive examples instead of removing implementation guidance solely to shorten the document.
- State required behavior explicitly, including defaults, precedence, exceptions, lifecycle rules, and error handling. Implementation examples must agree with those rules. When a snippet is incomplete, explain what it omits; omitted behavior remains required.
- Use plain, concrete language. Explain what an action accomplishes rather than relying on abstract shorthand or unexplained jargon.
- Keep detailed rules easy to locate through descriptive headings, focused tables, and cross-references. Avoid repeating complete definitions in multiple places.
- When rewriting documentation, preserve its meaning and requirements. Do not silently invent behavior or resolve ambiguities.

Before finishing, check whether a new reader can explain the system’s purpose, main parts, and basic operation from the opening sections without reading the entire document. Scale the introduction and examples to the document’s scope.

## Delegation

- Before dividing any work, read [docs/work-handoff.md](docs/work-handoff.md) and use its model assignments and handoff rules.
- Delegate suitable, independent subtasks to cheaper models when delegation offers useful savings or parallel progress. Handle small tasks directly.
- Keep requirements, architecture, acceptance criteria, difficult diagnosis, and final assessment with the main agent.
- Select the worker's model and reasoning effort explicitly.
- Delegate only work already authorized by the user. Existing verification rules still apply.
- Review delegated results before relying on them or reporting completion.

## Task recovery

- For long-running or substantial multi-step tasks, maintain a recovery log at `agents/<task-id>.md`, relative to the repository root.
- Generate the task ID once using `YYYYMMDD-<short-description>-<random-suffix>`. Record it inside the file and report it to the user when creating the log. Keep the same ID and file when resuming.
- Before starting work, record the objective, requested scope, constraints, accepted decisions, authorized verification stages, workspace and branch, relevant files, and ordered steps with completion criteria.
- Track each step as `pending`, `in_progress`, `completed`, or `blocked`. Save `in_progress` before executing a step. Mark it completed only after observing its result, recording the changes, relevant outputs, and verification status.
- Update the log after meaningful progress within a long step and whenever the user changes the scope or a decision. Keep an explicit next action and enough context to continue without the original conversation.
- Write checkpoints through a temporary file and atomic replacement so an interrupted write preserves the previous checkpoint. The coordinating agent owns the log and records delegated work and its results.
- When asked to continue, locate the log by the supplied ID or match unfinished logs against the task context. Ask which task only when the match is ambiguous.
- Before resuming, read current project instructions and reconcile the log with the actual workspace, running commands, and recorded external actions. Determine whether the interrupted step already completed or partly succeeded. Continue or safely rerun unfinished work without duplicating completed effects.
- Existing authorization and verification rules apply during recovery. Keep completed steps unless changes or new evidence invalidate their results.
- Keep the log concise, preserve important decisions and completion evidence, and mark the task completed when the requested scope is finished.
