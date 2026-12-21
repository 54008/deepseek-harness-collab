# DeepSeek Harness LAN Collaboration

This repository provides a private MCP connection between two computers.

- **A** runs the model and keeps its local tools.
- **B** runs a Windows LAN room and exposes the native DeepSeek Harness tools through Streamable HTTP.

The room keeps the existing Harness tool implementations. PowerShell, file operations, search, background jobs, persistent terminals, Office tools, LSP, subagents, teams, schedules, and optional Computer Use remain native services.

## Download

[Windows x64 preview release](https://github.com/54008/deepseek-harness-collab/releases/latest)

## Quick start

1. Download `dsh-collab-host-windows-x64.zip` on B and extract the complete archive.
2. Start `dsh-collab-host.exe`, choose the workspace, permission mode, and room code in the startup menu, then choose `Start room`.
3. Configure A with the Streamable HTTP URL and `Authorization: Bearer <room-code>`.
4. Ask the model to run `mcp__collab__pwsh` with `Get-Location` to verify the B workspace.

The menu remains available after startup. The workspace is locked, while the room code and permission mode can be changed. Saving the settings restarts the host, so A must reconnect.

The full setup is in [the installation guide](docs/installation.md). The Chinese guide is [中文接入说明](docs/installation.zh.md).

## Documentation

- [Architecture](docs/architecture.md)
- [Native tool list](docs/tools.md)
- [Configuration](docs/configuration.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Security](docs/security.md)
- [中文文档](README.zh.md)

## Build and verify

```powershell
pnpm install
pnpm run build:lan-host-exe -- --compress GZip
node scripts/check-lan-mcp.mjs
```

The Windows host needs the SDKs and compilers required by the project it builds. Ordinary commands, file operations, and Office conversion do not require a B-side model API key.

Use the room only on a trusted private network. The current transport uses plain HTTP and a Bearer room code.
