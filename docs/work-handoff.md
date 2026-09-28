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
Use these worker settings explicitly when spawning a delegated agent:

- **Terra:** `gpt-5.6-terra`, medium reasoning for implementation and analysis;
  low reasoning is suitable for straightforward file and symbol discovery.
- **Luna:** `gpt-5.6-luna`, low reasoning for established commands, result
  collection, and mechanical edits with an exact specification.

These assignments are project defaults based on
[OpenAI's model guidance](https://learn.chatgpt.com/docs/agent-configuration/subagents#choosing-models-and-reasoning).
Apply the scope criteria below; a clearly described task can still require
the main agent's judgment.

| Step | Default executor | Delegation rule |
| --- | --- | --- |
| Define requirements | Main | Keep behavior, ambiguity, and non-goals with the main agent. |
| Locate relevant context | Terra | Find relevant files, symbols, dependencies, and tests; return evidence. |
| Choose architecture and approach | Main | Keep feature interactions, compatibility, and tradeoffs with the main agent. |
| Define acceptance criteria | Main | Establish expected results and important test scenarios. |
| Implement changes | Main | Delegate to Terra only when all scope and benefit criteria below are met. |
| Run typechecking and builds | Luna | Execute assigned commands and report results. |
| Write or update tests | Main | Delegate to Terra for established scenarios when all delegation criteria are met. |
| Execute tests | Luna | Run the assigned verification batch and collect evidence. |
| Diagnose and fix failures | Main | Delegate a clear local fix to Terra after determining the cause. |
| Update documentation | Main | Describe settled behavior; Luna can perform exact mechanical edits. |
| Review and conclude | Main | Review the complete change, evidence, unresolved gaps, and final report. |

The main agent retains overall responsibility regardless of who executes a step.
The table sets execution defaults; it does not prescribe a sequence of agent calls.
Follow the [requested verification stages](../AGENTS.md#verification), including
building and running before writing tests when those stages are requested
together. Keep test execution and reporting details in the
[testing guide](testing.md#delegated-verification).

## Clearly scoped implementation tasks

Delegate implementation or test writing to Terra only when all the following
conditions hold and delegation offers useful savings or parallel progress:

- The expected behavior is defined.
- The affected area and permitted changes are clear.
- Completion can be checked against explicit requirements.
- The task can proceed without unresolved product or architecture decisions.

If delegation criteria are unmet or uncertain, the main agent performs the
work directly. The main agent reviews delegated test assertions and coverage.

If these conditions stop being true, the worker reports the uncertainty to
the main agent before expanding its scope. The main agent resolves it from
the design and code, or clarifies unresolved public behavior with the user.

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

The main agent supplies the objective, working directory, relevant design and
source pointers, allowed changes, expected result, and authorized verification.
Workers receive only permissions and scope already available to the main agent.

Give editing workers separate file ownership. Keep files under verification
stable during a run; the main agent can review requirements or other unaffected
areas while waiting. If relevant files change, record which results need a
new run before treating them as verification of the final change.

Workers return a concise account of changes or findings, file and symbol
references, supporting evidence, verification status, and unresolved questions.
Report completion to the main agent through the delegation tools. Keep full
logs accessible without copying unrelated output into the main conversation.

The main agent reviews the result before integrating it or proceeding with
dependent work. It handles ambiguous requirements, difficult or recurring
failures, and changes that cross the assigned boundaries. Routine corrections
within the user's authorized task do not require another approval pause.
