If you are the main agent, read AGENTSmain.md located in the same directory as this AGENTS.md.

Subagents must not read that file unless explicitly instructed by their parent agent.

## Working agreement

- **Keep file paths portable.** In code, scripts, configuration, and documentation, reference project files using paths relative to the repository root or to the file containing the reference, depending on how the path is resolved. If a tool requires an absolute path, compute it at runtime from the current checkout location.