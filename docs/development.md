# WIC development guide

## Implementation principles

- Prefer small, direct solutions. Avoid speculative abstractions.

## Before implementation

Before implementation, review execution timing and data flow. Identify existing algorithms and traversals that can perform the work. For each deferred operation, explain what dependency prevents doing it earlier. For each retained value or collection, identify its consumer and required lifetime. Flag conflicts with the governing execution order and propose any necessary specification changes before coding.

## Complex design discussions

This workflow applies only when an implementation chat encounters a decision requiring substantial discussion of ambiguous behavior, architecture, compatibility, or interacting tradeoffs.
Use a separate user-facing design chat for that discussion. A chat already devoted to design discussion keeps the discussion there.
First apply existing definitions and their necessary implications; routine implementation choices and already defined behavior do not require a design chat.
The agent coordinating the design chat owns that discussion and its agreed definitions. Further clarification of the same decision stays in that design chat. The implementation agent retains responsibility for integration and final implementation review.

1. Identify the bounded decision, relevant governing definitions, and a concrete example. Pause implementation work that depends on the answer.
2. Before creating the chat, ask: "Which model and reasoning effort should I use to create a design chat for [decision]?" Wait for an explicit choice of both.
   Recommendations from the [task handoff guide](work-handoff.md#model-assignments) may inform the question but must not replace the user's choice.
   If the user already supplied both for this particular new chat, use those settings without asking again. Do not carry a previous design chat's selection over to a new chat without the user's choice.
3. Create the chat in the same local checkout unless the user requests another environment.
   Set the actual starting model and reasoning effort in the creation settings.
   If the selected combination is unavailable, explain that and ask for another choice before creating the chat. Do not silently substitute settings or switch the implementation chat's model.
4. Supply a focused handoff: the question and example, relevant files and definitions, accepted decisions, allowed changes and verification, checkout and branch, and the implementation chat's identity and recovery-log path.
   The implementation coordinator keeps ownership of its recovery log.
5. Discuss the decision with the user. After agreement, record the rule in the governing specification and update the relevant plan and acceptance cases within the authorized documentation scope. Keep remaining questions explicit.
   Creating the chat does not authorize implementation or additional verification.
6. Return the agreed rule, changed file sections, acceptance examples, and any remaining questions to the implementation chat.
   Use cross-chat messaging only with direct user authorization; otherwise give the user a concise message to bring back.
   The implementation agent must read the changed sections, reconcile its plan and recovery log with the decision, and follow the existing approval workflow before continuing dependent work.

## Tooling and code conventions

- Use Bun for dependencies and scripts.
- Do not edit generated `dist/wic.min.js` directly.
- Use tabs for block indentation and spaces for alignment within a block.
- Keep code lines at or below 125 characters.

## Code documentation

- Document public functions, their parameters, and return values. Explain non-obvious helper behavior and implementation decisions.
- Comment the major logical steps inside functions, explaining how each step contributes to the function's objective.
- Place each comment before the relevant block of code and group related statements under one step comment. Explain the block's purpose, important ordering, and assumptions with enough detail for readers to check the explanation against the code without inferring missing actors, actions, or connections. Do not shorten comments at the expense of understanding.
- Write explanatory sentences with explicit subjects. Name who or what performs an action, which operation it performs, and what it acts on. For example, a comment about a retry should identify the caller, the operation being retried, and what changed since the previous attempt.
