# WIC development guide

## Tooling and code formatting conventions

- Use Bun for dependencies and scripts.
- Do not edit generated `dist/wic.min.js` directly.
- Use tabs for block indentation and spaces for alignment within a block.
- Keep code lines at or below 125 characters.

## Implementation principles

- Prefer small, direct solutions. Avoid speculative abstractions.
- Minimize object instantiation and prefer updating existing values when they need to pass through transformations and their previous versions will not be consumed.
- Sequentially executed steps should be invoked in the same scope in a file. The end of a step's execution scope should not be where the invocation of the next is made. This is to provide a view of code sequence while reading without having to read every function being called. But given a set of sequential steps, it is ok to slice them into functions that are called sequentially. This is to allow slicing a task into macro steps.
- Things needing to exist during the whole WIC lifetime should not be saved inside closures. They should live in a global data structure that could be accessed in every function call through out WIC.
- Design definitions govern requirements. The implementation map summarizes implementation, and actual source resolves stale or incomplete map entries. Historical plans, earlier code, and old test results do not establish current implementation.

## TypeScript standards

- Do not add runtime operations or change data structures solely to satisfy TypeScript. When the required object is already available and its runtime shape is established by the code, use type narrowing or a local type assertion instead of additional lookups, copies, transformations, or restructuring. Preserve runtime checks needed to distinguish record kinds or validate uncertain data. A type assertion must describe existing data, not assume that missing data exists.

## HTML standards

- Do not escape characters inside element's attribute values.

## Code documentation

- Document public functions, their parameters, and return values. Explain non-obvious helper behavior and implementation decisions.
- Comment the major logical steps inside functions, explaining how each step contributes to the function's objective.
- Place each comment before the relevant block of code and group related statements under one step comment. Explain the block's purpose, important ordering, and assumptions with enough detail for readers to check the explanation against the code without inferring missing actors, actions, or connections. Do not shorten comments at the expense of understanding.
- Write explanatory sentences with explicit subjects. Name who or what performs an action, which operation it performs, and what it acts on. For example, a comment about a retry should identify the caller, the operation being retried, and what changed since the previous attempt.
- Do not refer to behavior defined in the design docs using expressions, adjectives, verbs or nouns that the design docs are not already using.
- File names are a very important decision that should not be taken lightly. File names should reflect the responsibility of the functions defined inside of it and be named with enough specificity that other parts of the code, and future code, should not be able to live inside it respecting this rule, or its name should be changed.
- Function names are a very important decision that should not be taken lightly. Function names should reflect the type of work and the type of data being produced by it. If there is more than one function with the same characteristics, the data it is meant to work should also be taken into consideration when naming.
- Variable and attribute names are a very important decision that should not be taken lightly. They should reflect the data they reference or are assigned to. If other attributes and variable could receive the same name, they both should also reflect the reason they exist so they can be differentiated.

## Before proposing or implementing a change

- Establish the current state from the design docs, implementation map, branch/status, and relevant working changes. Assess what code exists, how it is connected to production, and what verification covers it separately, including partial or unconnected implementations.
- Inspect the relevant source, callers, and tests to confirm the required changes and their placement. Use the map to localize reading. Trace actual producers and consumers, data availability, existing traversals, and ownership/lifetime requirements. Base contracts on actual inputs and callers, and identify required creation/capture work before proposing its consumers.
- Review execution timing and data flow. Identify existing algorithms and traversals that can perform the work. For each deferred operation, explain what dependency prevents doing it earlier. For each retained value or collection, identify its consumer and required lifetime. Flag conflicts with the governing execution order and propose any necessary specification changes before coding.

## After implementation

- When mapped code or its verification coverage changes, update the implementation map using its [maintenance rules](implementation-map.md#how-to-write-and-maintain-this-file). Record only the current state, keeping implementation, production integration, and verification status separate. Keep task selection, proposals, revision history, superseded verification results, and unresolved implementation decisions in discussions or task records rather than the map.
- Update the [Authoring Guide for Agents](authoring-guide-for-agents.md) and the [API reference](../learn/index.html) in the same change whenever it affects how designers use WIC or what designers and players can expect WIC to do. Revise the affected explanations and examples to match. They should be written as WIC is specified, independently of how WIC design has evolved. In the API reference, do not add information that is not part of the implementation only because it is missing.
