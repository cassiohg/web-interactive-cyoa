# WIC development guide

This guide owns implementation principles, tooling conventions, and code
documentation requirements. Read it before writing or modifying code.
The [behavioral specification](behavior.md) owns product behavior; the
[technical design](technical-design.md#architecture-boundaries) owns internal
architecture and implementation boundaries. [AGENTS.md](../AGENTS.md) defines work
and verification authorization; the [task handoff](work-handoff.md)
defines model assignments and delegation procedures.

## Implementation principles

- Prefer small, direct solutions. Avoid speculative abstractions.

## Tooling and code conventions

- Use Bun for dependencies and scripts.
- Do not edit generated `dist/wic.min.js` directly.
- Use tabs and keep code lines at or below 125 characters.

## Code documentation

- Document public functions, their parameters, and return values, referencing
  the relevant behavioral contract or technical design. For code that still
  implements an earlier format, link to its current-code technical description
  without claiming support for planned behavior. Explain non-obvious helper
  behavior and implementation decisions.
- Comment the major logical steps inside functions, explaining how each step
  contributes to the function's objective.
- Place each comment before the relevant block of code. Explain the block's
  purpose, important ordering, and assumptions. Keep comments concise and
  group related statements under one step comment.
