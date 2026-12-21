# Native tools

The room exposes the native tools registered by the B profile. The exact list can change when a skill or optional component is activated.

- PowerShell and persistent PowerShell sessions
- Files, patches, image reads, glob, and grep
- Background jobs and job cancellation
- Interactive terminals
- Sessions, worktrees, todos, goals, teams, and subagents
- Scheduling, skills, web fetch, and plugin inspection
- Office document rendering, conversion, and recalculation after loading the `office` skill
- LSP, web search, and Computer Use when B provides the required configuration and authorization

Every MCP name is prefixed by the client with `mcp__collab__`. For example, `pwsh` becomes `mcp__collab__pwsh`.
