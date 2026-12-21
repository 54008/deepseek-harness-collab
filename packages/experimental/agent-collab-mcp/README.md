---
description: "Expose DeepSeek Harness native execution-host tools through MCP stdio or a private LAN room."
kind: "package-bundle"
---

# @deepseek-ai/dsh-agent-collab-mcp

English | [中文](README.zh.md)

## Summary

The `collab-mcp` profile gives an external Agent access to another machine through SSH or a private LAN room. The local machine is excluded from the A process deliberately. The A process that owns the external Agent already has its own local DeepSeek Harness tools, so this MCP server supplies only the remote side of a two machine workflow.

## Use this package

```sh
pnpm run build
dsh --profile collab-mcp
```

The profile discovers SSH aliases from `~/.ssh/config`. Set `DSH_COLLAB_SSH_HOSTS` to a comma separated allowlist or `DSH_COLLAB_SSH_CONFIG` to another SSH config file. `DSH_COLLAB_PERMISSION_MODE` accepts the native `read-only`, `workspace-write`, or `danger-full-access` modes and defaults to `workspace-write`.

### Private LAN room

On the B machine, run the profile with the LAN host overlay. The overlay starts a stateful Streamable HTTP MCP room and prints a LAN URL and a room code.

```powershell
$env:DSH_COLLAB_ROOM_CODE = '123456'
pnpm dsh --profile collab-mcp --patch packages/experimental/agent-collab-mcp/cordis.lan-host.patch.yml
```

On the A machine, set the URL and code printed by B, then add the client overlay to the profile that runs the model.

```powershell
$env:DSH_COLLAB_ROOM_URL = 'http://192.168.1.20:39875/mcp'
$env:DSH_COLLAB_ROOM_CODE = '123456'
pnpm dsh --profile web --patch packages/experimental/agent-collab-mcp/cordis.lan-client.patch.yml
```

The room endpoint requires `Authorization: Bearer <room-code>`. Each MCP session on B owns its own native DSH Agent and is disposed when the client disconnects. This room mode is intended for a trusted private LAN while the project is being tested.

The MCP server projects every live DSH registration that declares an execution-host mode. That includes the native `list_host`, `change_host`, file, search, Bash, and job tools in this profile. New Harness tools with a host mode become visible without a second adapter allowlist. Tools with no host mode remain in the caller's A process.

The external client receives the native schemas, including optional Bash sandbox fields, argument validation, file semantics, shell result format, host routing, cancellation, and reconnect behavior. The adapter calls `ctx.tools.execute()` and does not reimplement a shell, file, or job protocol. PowerShell is not listed because the current native `pwsh` tool has no execution-host binding.

## Remote only policy

The profile contains no `dsh-exec-host-local` row. At connection startup it reads the registered SSH hosts, records only those hosts with `ctx.execHostPolicy.setAllowedHosts`, and selects the first remote host. The native `exec-host-policy` switch style handles `list_host`, `change_host`, and host binding for every remote-capable tool. A local target is absent from the Session policy and is rejected by the native policy before a tool body runs.

## Understand the implementation

One MCP stdio connection owns one model free DSH Agent. The Agent owns a Session and the native tool scope only. `tools/list` reads the live native registry and projects its definitions into MCP. `tools/call` sends the arguments unchanged to `ctx.tools.execute()`, preserving native sandbox, working directory, filesystem version guards, output rendering, and errors. The connection is disposed only after the MCP server and all native calls have settled.

## Limitations

- Remote machines need OpenSSH access and trusted host keys.
- `bash` is supported on POSIX execution hosts. The native bash executor reports an unsupported platform on remote Windows hosts.
- Remote command sandbox enforcement depends on the execution host daemon's available runner. `danger-full-access` is required when a Windows remote host cannot provide a process sandbox runner.
- Sandbox escalation follows the native Harness approval path. This stdio server has no human approval UI, so a call that requests a wider mode is denied when no approval provider grants it. Set `DSH_COLLAB_PERMISSION_MODE=danger-full-access` when the remote workflow must run without a standing sandbox.

## Further exploration

- [Execution host policy](../exec-host-policy/README.md)
- [Execution host registry](../exec-host/README.md)
- [SSH execution host](../exec-host-ssh/README.md)
- [SSH configuration discovery](../exec-host-ssh-config/README.md)
