# Agent guide

Web interactive CYOA (WIC) enhances designer-authored HTML to provided user interactivity.

## Context

- Use `README.md` for setup and usage.
- Use the design docs [objectives](docs/design/objectives.md) and [behaviors](docs/design/behaviors.md) to understand the project and as context for design workflows where project behaviors and definitions are being discussed.
- Use the [implementation map](docs/implementation-map.md) as the primary reference for current implementation coverage, execution/data flow, records, and source/test pointers.
- Use the [unfinished work index](agents/index.md) to locate ongoing tasks and their recovery records.
- Use [development guide](docs/development.md) for implementation workflows and code conventions.
- Use the [testing guide](docs/test.md) for verification procedures and test conventions.

## Working agreement

- Treat design questions and proposals as discussion.
- Clarify unresolved public behavior when the task depends on it.
- For small, explicit user-reported changes to a file already read, reconstruct the working version from the previously read contents and the reported changes instead of rereading the file. Treat that version as inferred, not verified on disk. Reread only when saved contents must be verified, the change is ambiguous, or the relevant content is no longer available in context. When rereading, explain why and limit the read to the relevant section where possible.
- Infer behavior from the existing definitions and their necessary implications before asking for clarification. Do not treat details that can be inferred as new behavioral decisions requiring confirmation.
- Define required and permitted behavior explicitly. Behavior necessarily implied by those definitions is also part of the specification.
- Keep specifications and implementation plans focused on their purpose. Do not expand them merely to restate inferred behavior or describe implementation mechanics; let the code and concise comments explain those details. Change the governing definitions only when an actual behavioral gap or requested change requires it.
- Record an open decision when an explicitly required or planned feature leaves a behavioral choice that existing definitions cannot resolve.
- Check project discussions and proposed changes against the relevant design definitions and their necessary implications.

## Finding and proposing a missing capability

When asked to find a missing capability and propose its implementation:

1. Establish the current state from the design docs, implementation map, branch/status, and relevant working changes. Assess what code exists, how it is connected to production, and what verification covers it separately, including partial or unconnected implementations. Use the unfinished work index to locate relevant recovery records and read only matching records in detail; a discovery request does not automatically resume that work.
2. Compare required behavior with implemented coverage. Design definitions govern requirements; the map summarizes implementation, and actual source resolves stale or incomplete map entries. Historical plans, earlier code, and old test results do not establish current implementation.
3. Select a bounded, useful capability whose prerequisites are available or included in the proposed scope. Explain the choice when several candidates are reasonable, distinguishing necessary dependencies from a preferred implementation sequence.
4. Inspect the relevant source, callers, and tests to confirm the gap and proposed placement. Use the map to localize reading. Trace actual producers and consumers, data availability, existing traversals, and ownership/lifetime requirements as described in the [development guide](docs/development.md#before-implementation). Base contracts on actual inputs and callers, and identify required creation/capture work before proposing its consumers.
5. Present a concrete proposal: governing requirements, the confirmed gap, bounded behavior and scope, implementation placement and reuse, affected files, data ownership, acceptance cases, and exact proposed validation with expected evidence. Apply existing definitions and their necessary implications before raising unresolved behavioral questions.
6. Stop at the proposal when that is what the user requested. The discovery/proposal request authorizes investigation and a proposal, not implementation or execution of the proposed checks. Existing implementation and verification authorizations remain valid within their recorded scope.

When mapped code or its verification coverage changes, update the implementation map using its [maintenance rules](docs/implementation-map.md#how-to-write-and-maintain-this-file). Record only the current state, keeping implementation, production integration, and verification status separate. Keep task selection, proposals, revision history, superseded verification results, and unresolved implementation decisions in discussions or task records rather than the map.

## Documentation style

Write for both humans and agents encountering the project for the first time. Prioritize understanding and precision over minimizing word count.

- Do not insert manual line breaks to wrap prose; let the editor or renderer wrap the text. Keep each prose paragraph on one source line. Start each list item on its own line and keep its prose on that line. Preserve line breaks required by markup, including between list items and within code blocks, tables, and nested lists.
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
