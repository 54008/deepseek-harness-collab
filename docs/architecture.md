# Architecture

The project has two roles.

- A owns the model process and its local tools.
- B owns one Harness Agent for each authenticated MCP session.
- The LAN room authenticates requests with a Bearer room code.
- Native tool definitions are projected into MCP schemas at request time.
- Calls go through `ctx.tools.execute()`, so native validation, sandboxing, authorization, cancellation, jobs, and result rendering remain in Harness.

The room does not start a second model for ordinary tool calls. B-side model credentials are used only by features that request a model, such as web search or delegated subagents.
