# Agent guide

Web interactive CYOA (WIC) enhances designer-authored HTML to provided user interactivity.

## Context

- Use `README.md` for setup and usage.
- Use the design docs [objectives](docs/design/objectives.md) and [behaviors](docs/design/behaviors.md) to understand the project and as context for design workflows where project behaviors and definitions are being discussed.
- Use the [implementation map](docs/implementation-map.md) as the primary reference for current implementation coverage, execution/data flow, records, and source/test pointers.
- Use [development guide](docs/development.md) for implementation workflows and code conventions, including [finding and proposing a missing capability](docs/development.md#finding-and-proposing-a-missing-capability).
- Use the [testing guide](docs/test.md) for verification procedures and test conventions.

## Working agreement

- **Keep file paths portable.** In code, scripts, configuration, and documentation, reference project files using paths relative to the repository root or to the file containing the reference, depending on how the path is resolved. If a tool requires an absolute path, compute it at runtime from the current checkout location.
- Project terminology is the set of vocabulary used in the design docs. When a new terminology is needed, in the documentation or in the code, to refer to something not yet named in the design docs, it should be asked, through a prompt, giving the reason for the new terminology and what it is refers to, using already existing terminology.
- Define required and permitted behavior explicitly. Behavior necessarily implied by those definitions is also part of the specification.
- Keep specifications and implementation plans focused on their purpose. Do not expand them merely to restate inferred behavior or describe implementation mechanics; let the code and concise comments explain those details. Change the governing definitions only when an actual behavioral gap or requested change requires it.
- Record an open decision when an explicitly required or planned feature leaves a behavioral choice that existing definitions cannot resolve.
- Check project discussions and proposed changes against the relevant design definitions and their necessary implications.

## Documentation style

Write for both humans and agents encountering the project for the first time. Prioritize understanding and precision over minimizing word count.

- Do not insert manual line breaks to wrap prose; let the editor or renderer wrap the text. Keep each prose paragraph on one source line. Start each list item on its own line and keep its prose on that line. Preserve line breaks required by markup, including between list items and within code blocks, tables, and nested lists.
- Establish the big picture first: explain the problem, the purpose of the system, its main concepts, and how those concepts interact. Introduce terms before relying on them.
- For substantial guides and specifications, progress from overview → concrete example → detailed behavior → implementation details. Readers should understand what the system does before learning its internal machinery.
- Include a small example early and explain what happens step by step. Use it to connect concepts rather than merely demonstrate syntax.
- Preserve useful code examples. Condense repetitive examples instead of removing implementation guidance solely to shorten the document.
- State required behavior explicitly, including defaults, precedence, exceptions, lifecycle rules, and error handling. Implementation examples must agree with those rules. When a snippet is incomplete, explain what it omits; omitted behavior remains required.
- Use plain, concrete language. Explain what an action accomplishes rather than relying on abstract shorthand or unexplained jargon.
- Write definitions as they are specified, independently of how their design has evolved.
- Keep detailed rules easy to locate through descriptive headings, focused tables, and cross-references. Avoid repeating complete definitions in multiple places.
- When rewriting documentation, preserve its meaning and requirements. Do not silently invent behavior or resolve ambiguities.
- Do no use `’` as apostrophe, use `'`.

Before finishing, check whether a new reader can explain the system’s purpose, main parts, and basic operation from the opening sections without reading the entire document. Scale the introduction and examples to the document's scope.
