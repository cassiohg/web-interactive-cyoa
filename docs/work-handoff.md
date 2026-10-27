# WIC task handoff

This guide owns model assignments and delegation procedures for all project
work. Read it before dividing work. [AGENTS.md](../AGENTS.md) supplies the
working agreement and verification authorization rules; the
[behavioral specification](behavior.md) owns product behavior. The
[technical feature map](technical-design.md#feature-map) locates internal designs
and current status. Implementation conventions are in the
[development guide](development.md).

## Model assignments

The main agent is the agent coordinating the user's task with the user's
selected model. Keep that agent responsible for decisions and final review.
Choose model settings according to the task's complexity and clarity across
all project work, including discussion, planning, research, analysis,
documentation, implementation, verification, and review. Use these model roles:

- **Sol:** `gpt-6.1-sol`, medium reasoning for clearly scoped analysis, research,
  drafting, implementation, and test writing. Use high reasoning when a bounded
  task requires several reasoning steps, synthesis of evidence, or careful
  treatment of interacting constraints. Low reasoning is suitable for
  straightforward file and symbol discovery.
- **Astra:** `gpt-6-astra`, high reasoning for the main agent when work involves
  ambiguous requirements, difficult design or research questions, architecture,
  conflicting evidence, complex diagnosis, or review across project areas.
- **Luna:** `gpt-6-luna`, low reasoning for established commands, result
  collection, straightforward extraction, and mechanical edits with an exact
  specification.

For delegated work, select the worker's actual model and reasoning effort
explicitly. Sol is the default for scoped substantive work; Luna is the default
for prescribed command execution and mechanical work. Keep requirements,
architecture, acceptance criteria, difficult diagnosis, and final assessment
with the main agent regardless of the worker model. A task coordinated by
Astra can still delegate suitable independent subtasks to Sol or Luna.

Task-specific plans may refine these recommendations within their own scope.
Their model recommendations do not apply automatically to unrelated project
work.

These assignments are project defaults based on
[OpenAI's model-selection guidance](https://developers.openai.com/api/docs/guides/model-selection)
and [subagent guidance](https://learn.chatgpt.com/docs/agent-configuration/subagents#choosing-models-and-reasoning),
reviewed on 2026-10-27.
Apply the scope criteria below; a clearly described task can still require
the main agent's judgment.

| Step | Default executor | Delegation rule |
| --- | --- | --- |
| Discuss goals and define requirements | Main | Keep intent, behavior, ambiguity, and non-goals with the main agent. |
| Locate relevant context | Sol | Find relevant files, documentation, symbols, dependencies, and tests; return evidence. |
| Research a bounded question | Sol | Gather relevant sources and evidence for a defined question; report uncertainty and leave project decisions to the main agent. |
| Choose design, architecture, and approach | Main | Keep interactions, compatibility, and tradeoffs with the main agent. |
| Plan work and define acceptance criteria | Main | Establish scope, dependencies, expected results, and appropriate verification. |
| Implement changes | Main | Delegate to Sol only when all scope and benefit criteria below are met. |
| Run typechecking and builds | Luna | Execute assigned commands and report results. |
| Write or update tests | Main | Delegate to Sol for established scenarios when all delegation criteria are met. |
| Execute tests | Luna | Run the assigned verification batch and collect evidence. |
| Diagnose and fix failures | Main | Delegate a clear local fix to Sol after determining the cause. |
| Write or update documentation | Main | Keep decisions about project meaning and behavior with the main agent; delegate scoped drafting or revision to Sol when the meaning is settled, and exact mechanical edits to Luna. |
| Review and conclude | Main | Review the complete change, evidence, unresolved gaps, and final report. |

The main agent retains overall responsibility regardless of who executes a step.
The table sets execution defaults; it does not prescribe a sequence of agent calls.
Follow the [requested verification stages](../AGENTS.md#verification), including
building and running before writing tests when those stages are requested
together. Keep test execution and reporting details in the
[testing guide](testing.md#delegated-verification).

## Clearly scoped delegated work

Delegate substantive analysis, research, drafting, implementation, or test
writing to Sol only when all the following conditions hold and delegation
offers useful savings or parallel progress:

- The expected result or question to answer is defined.
- The relevant area, sources, and permitted changes are clear.
- Completion can be checked against explicit requirements or evidence.
- The task can proceed without resolving decisions reserved for the main agent.

For implementation and test writing, the expected behavior must already be
defined.

If delegation criteria are unmet or uncertain, the main agent performs the
work directly. The main agent reviews delegated results, including supporting
evidence, the meaning of drafted documentation, and test assertions and
coverage.

If these conditions stop being true, the worker reports the uncertainty to
the main agent before expanding its scope. The main agent resolves it from
the available context and evidence, or clarifies unresolved requirements with
the user.

## Choosing when to delegate

Delegate independent work when its scope and expected benefit justify the
handoff. Keep short commands and small edits with the main agent when that is
simpler. Assign one coherent task or verification batch per worker rather
than creating an agent for every command or task step.

Pass a focused task brief instead of the full conversation history. Workers
should read the relevant instructions and design sections, following dependency
links only as needed. Delegation adds context and coordination costs, so using
a cheaper model does not guarantee a cheaper overall task.

Set the actual model and reasoning effort in the delegation call or supported
agent configuration. The names in this guide do not switch models by themselves.
If delegation or the requested model is unavailable, continue with a suitable
available agent, including the main agent, and disclose the fallback.

## Handoff and coordination

The main agent supplies the objective, working directory, relevant context and
source pointers, allowed changes, expected result, and authorized verification.
Workers receive only permissions and scope already available to the main agent.

Give editing workers separate file ownership. Keep files under verification
stable during a run; the main agent can review requirements or other unaffected
areas while waiting. If relevant files change, record which results need a
new run before treating them as verification of the final change.

Workers return a concise account of changes or findings, references to files,
symbols, or other sources, supporting evidence, verification status, and
unresolved questions.
Report completion to the main agent through the delegation tools. Keep full
logs accessible without copying unrelated output into the main conversation.

The main agent reviews the result before integrating it or proceeding with
dependent work. It handles ambiguous requirements, difficult or recurring
failures, and changes that cross the assigned boundaries. Routine corrections
within the user's authorized task do not require another approval pause.
