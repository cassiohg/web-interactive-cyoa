# WIC development guide

## Implementation principles

- Prefer small, direct solutions. Avoid speculative abstractions.
- Minimize object instantiation and prefer updating existing values when they need to pass through transformations and their previous versions will not be consumed.
- Sequentially executed steps should be invoked in the same scope in a file. The end of a step's execution scope should not be where the invocation of the next is made. This is to provide a view of code sequence while reading without having to read every function called. But given set sequential steps, it is ok slice them into functions that are called sequentially. This is to allow slicing the project into macro steps.
- Things needing to exist during the whole WIC lifetime should not be saved inside closures. They should live in a global data structure that could be accessed in every function call through out WIC.
- Design definitions govern requirements. The implementation map summarizes implementation, and actual source resolves stale or incomplete map entries. Historical plans, earlier code, and old test results do not establish current implementation.

## TypeScript standards

- Do not add runtime operations or change data structures solely to satisfy TypeScript. When the required object is already available and its runtime shape is established by the code, use type narrowing or a local type assertion instead of additional lookups, copies, transformations, or restructuring. Preserve runtime checks needed to distinguish record kinds or validate uncertain data. A type assertion must describe existing data, not assume that missing data exists.

## Code documentation

- Document public functions, their parameters, and return values. Explain non-obvious helper behavior and implementation decisions.
- Comment the major logical steps inside functions, explaining how each step contributes to the function's objective.
- Place each comment before the relevant block of code and group related statements under one step comment. Explain the block's purpose, important ordering, and assumptions with enough detail for readers to check the explanation against the code without inferring missing actors, actions, or connections. Do not shorten comments at the expense of understanding.
- Write explanatory sentences with explicit subjects. Name who or what performs an action, which operation it performs, and what it acts on. For example, a comment about a retry should identify the caller, the operation being retried, and what changed since the previous attempt.
- Do not refer to behavior defined in the design docs using expressions, adjectives, verbs or nouns that the design docs are not already using.
- File names are a very important decision that should not be taken lightly. File names should reflect the responsibility of the functions defined inside of it and be named with enough specificity that other parts of the code, and future code, should not be able to live inside it respecting this rule, or its name should be changed.
- Function names are a very important decision that should not be taken lightly. Function names should reflect the type of work and the type of data being produced by it. If there is more than one function with the same characteristics, the data it is meant to work should also be taken into consideration when naming.
- Variable and attribute names are a very important decision that should not be taken lightly. They should reflect the data they reference or are assigned to. If other attributes and variable could receive the same name, they both should also reflect the reason they exist so they can be differentiated.

## Tooling and code formatting conventions

- Use Bun for dependencies and scripts.
- Do not edit generated `dist/wic.min.js` directly.
- Use tabs for block indentation and spaces for alignment within a block.
- Keep code lines at or below 125 characters.

## Before proposing or implementing a change

Establish the current state from the design docs, implementation map, branch/status, and relevant working changes. Assess what code exists, how it is connected to production, and what verification covers it separately, including partial or unconnected implementations.

Inspect the relevant source, callers, and tests to confirm the required changes and their placement. Use the map to localize reading. Trace actual producers and consumers, data availability, existing traversals, and ownership/lifetime requirements. Base contracts on actual inputs and callers, and identify required creation/capture work before proposing its consumers.

Review execution timing and data flow. Identify existing algorithms and traversals that can perform the work. For each deferred operation, explain what dependency prevents doing it earlier. For each retained value or collection, identify its consumer and required lifetime. Flag conflicts with the governing execution order and propose any necessary specification changes before coding.

## Finding and proposing a missing capability

When asked to find a missing capability and propose its implementation:

1. Follow the [preparation guidance](#before-proposing-or-implementing-a-change) to establish the current state. A discovery request does not automatically resume unfinished work.
2. Compare required behavior with implemented coverage.
3. Select a bounded, useful capability whose prerequisites are available or included in the proposed scope. Explain the choice when several candidates are reasonable, distinguishing necessary dependencies from a preferred implementation sequence.
4. Take your time analyze where to best introduce new code, making it keep a small surface with the rest of the code but you are allowed to introduce it in the middle of existing workflows. Confirm the gap and proposed placement by inspecting the relevant source, callers, and tests.
5. Present a concrete proposal: governing requirements, the confirmed gap, bounded behavior and scope, implementation placement and reuse, affected files, data ownership, acceptance cases, and exact proposed validation with expected evidence. Apply existing definitions and their necessary implications before raising unresolved behavioral questions.
6. Stop at the proposal when that is what the user requested. The discovery/proposal request authorizes investigation and a proposal, not implementation or execution of the proposed checks. Existing implementation and verification authorizations remain valid within their recorded scope.

## After implementation

When mapped code or its verification coverage changes, update the implementation map using its [maintenance rules](implementation-map.md#how-to-write-and-maintain-this-file). Record only the current state, keeping implementation, production integration, and verification status separate. Keep task selection, proposals, revision history, superseded verification results, and unresolved implementation decisions in discussions or task records rather than the map.

Update the [Authoring Guide for Agents](authoring-guide-for-agents.md) in the same change whenever WIC changes how designers load or configure it, what HTML elements, attributes, or expression syntax it supports, what CSS classes it applies, or what happens when a game loads or a player acts. Describe the affected syntax or behavior, including changes to defaults, limits, and error handling, and revise affected examples.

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
