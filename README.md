# DeepSeek Harness LAN Collaboration

This repository is a focused LAN collaboration distribution built from DeepSeek Harness. A runs the model and keeps its local tools. B runs a Windows Harness host and exposes the native Harness tools to A through a Streamable HTTP MCP room.

The collaboration layer dispatches calls into the original Harness services. It does not replace the file, shell, job, search, permission, or persistent shell implementations.

## Native capabilities on B

- `read`, `write`, `edit`, `apply_patch`, and image reading
- `glob` and `grep` through the packaged ripgrep helper
- `pwsh` and `pwsh_persistent` on Windows
- `bash` and `bash_persistent` on POSIX hosts
- jobs, job output, and job cancellation
- permissions, user questions, LSP, Office skills, web search, subagents, teams, and schedules when their profile dependencies are enabled

## Quick start

1. Download the [Windows x64 release](https://github.com/54008/deepseek-harness-collab/releases/latest) and extract the complete archive on B.
2. Start `dsh-collab-host.exe`. Use the arrow keys to select a row and press `Enter`.
3. Select the workspace, permission mode, and room code. The workspace must be outside the extracted program directory.
4. Choose **Start room**. B prints the MCP URL and room code.
5. Configure A with the Streamable HTTP URL and this header.

```text
Authorization: Bearer <room-code>
```

The menu remains available after startup. The workspace is locked for the running session. The room code and permission mode can be changed, then saved with a host restart.

The full procedure is in [docs/installation.md](docs/installation.md). Chinese instructions are in [docs/installation.zh.md](docs/installation.zh.md).

## Build

```powershell
pnpm install
pnpm typecheck
pnpm run build:lib
pnpm run build:lan-host-exe -- --compress GZip
node scripts/check-lan-mcp.mjs .\dist-exe\dsh-collab-host.exe
```

The build keeps the original Harness package boundaries and native tool implementations. The removed desktop shell, SDK server, connector, goal, plan, todo, telemetry, and unrelated experimental modules are no longer part of this collaboration distribution.

## Documentation

- [Architecture](docs/architecture.md)
- [Native tools](docs/tools.md)
- [Configuration](docs/configuration.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Security](docs/security.md)
- [中文说明](README.zh.md)
