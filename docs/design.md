# WIC design documentation

WIC's design has two layers with separate owners:

| Layer | Owns | Start here |
| --- | --- | --- |
| Behavioral specification | Designer-visible syntax, semantics, DOM effects, lifecycle, diagnostics, and unresolved public behavior | [Behavioral specification](behavior.md) |
| Technical design | Internal representations, component responsibilities, algorithms, implementation constraints, source pointers, and implementation status | [Technical design](technical-design.md) |

Start with the [feature map](technical-design.md#feature-map) to find both
layers for a change. Read the behavioral owner and the technical page's
subfeature status before following dependencies relevant to the work.

Each detailed rule has one owning section. Related pages link to that section;
examples illustrate its rules without extending them. Technical designs explain
how to satisfy the behavioral specification. A technical choice that changes
observable behavior requires updating its behavioral owner first.

The behavioral specification includes requirements that are still planned.
The technical pages distinguish current implementation, planned work, and
deferred work. Their source pointers identify code to inspect; they do not
prescribe the module layout of unimplemented features. Existing technical
notes record settled decisions and current code, and do not imply that every
planned feature already has a complete implementation design.

Setup is in [README.md](../README.md). Work and verification authorization
are defined in [AGENTS.md](../AGENTS.md). Coding conventions are in the
[development guide](development.md), delegation procedures in the
[task handoff](work-handoff.md), and verification procedures in the
[testing guide](testing.md).
