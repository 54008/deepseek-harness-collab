---
description: "Connect an AI on A to native DeepSeek Harness tools on B over a private LAN or SSH."
kind: "package-bundle"
---

# @deepseek-ai/dsh-collab-host

English | [中文](README.zh.md)

## Summary

A runs your AI and keeps its own local tools. B hosts the room and runs each `mcp__collab__*` call in its own Harness session. The Windows x64 package includes the session host and ripgrep. Commands and file operations use the native Harness tools on B.

## Table of Contents

- [Use this package](#use-this-package)
- [Remote only policy](#remote-only-policy)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

### Start B on Windows

1. Download the Windows x64 ZIP from [Releases](https://github.com/54008/deepseek-harness-collab/releases) and extract the entire archive to a writable directory. Keep the EXE, both YAML files, the configuration, the search binary and the runtime directories together.
2. For an existing project, edit `dsh-collab-host.config.json` and set `DSH_COLLAB_ROOM_CWD` to an existing folder such as `D:/projects/demo`. An empty value creates `workspace` beside the EXE. Relative paths start at the EXE directory. Keep the program outside the project.
3. Double-click `dsh-collab-host.exe`. In the startup menu, use the arrow keys to select a row, press `Enter` to edit or run it, use the folder picker for the workspace, and use `Left`, `Right`, or `Tab` to cycle permissions. Enter a room code if desired, then choose `Start room`. Check the working directory, MCP URL and room code in the window. Allow TCP 39875 on the trusted private network only. Keep the window open.
4. The menu remains visible after startup. The workspace is locked because sessions are tied to it. The room code and permission mode can be changed. Choose `Save settings and restart host` to apply the changes, then reconnect A.
5. When upgrading, extract to a new folder and point it at your existing project. Reconnect A using the new code. A client with a cached list should refresh tools or restart.

To launch B from this checkout instead, use PowerShell at the repository root after installing workspace dependencies. With a source launch the default directory is the current directory.

```powershell
$env:DSH_COLLAB_ROOM_CWD = 'D:/projects/demo'
pnpm dsh --profile collab-mcp --patch packages/collab-host/cordis.lan-host.patch.yml
```

### Connect A

Run these commands from a checkout with dependencies installed on A. Replace the URL and code with the values printed by B.

```powershell
$env:DSH_COLLAB_ROOM_URL = 'http://192.168.1.20:39875/mcp'
$env:DSH_COLLAB_ROOM_CODE = '<room-code>'
pnpm dsh --profile web --patch packages/collab-host/cordis.lan-client.patch.yml
```

Other clients can use Streamable HTTP with the same URL and the header `Authorization: Bearer <room-code>`. Test connectivity at `http://<B-IP>:39875/room`. Only authenticated requests reach `/mcp`. If the displayed IP belongs to a virtual adapter, substitute B's physical LAN IP.

Ask the AI to run `Get-Location` and `$PSVersionTable.PSVersion` with `mcp__collab__pwsh`, then create a test file and search for its contents with `mcp__collab__grep`. Check the path and file on B. Ordinary unprefixed commands still run on A.

### Native tools and prerequisites

| Capability | How it works on B |
| --- | --- |
| Shell and search | Windows selects `pwsh`, preferring PowerShell 7 and falling back to Windows PowerShell 5.1. POSIX selects `bash`. Keep `dsh-collab-host-rg.exe` next to the EXE for `glob` and `grep`. |
| Long commands | Set `run_in_background` or collect the job ID returned on foreground timeout. Use `job_list`, `job_output` and `job_kill` in the same MCP session. Install the project's compiler and SDK on B. |
| Persistent state | `pwsh_persistent` or `bash_persistent` retains variables. For an interactive shell, call `terminal_open` with `{"type":"shell"}` and use its session ID with `terminal_send`, `terminal_read`, `terminal_signal` and `terminal_close`. |
| Web | `web_fetch` uses the native HTTP provider. Set `DEEPSEEK_API_KEY` on B for `web_search` and other model-backed web features. |
| Shared files | Configure A-side shares with `DSH_COLLAB_SHARED_FS_SHARES`. B exposes `shared_fs_*` MCP tools and a loopback WebDAV address. |
| Optional providers | Set `DSH_COLLAB_LSP_SERVERS` to the [native language server map](../lsp/lsp-stdio/README.md) as JSON. Set `DSH_COLLAB_CUA` to `"1"` to enable native Computer Use on supported hosts. B confirms application permissions. |
| Human interaction | Questions, goal changes and requests for broader privileges go to B's console. Verify the full request before typing `YES`. Without a human answer, the native authorization policy denies the operation. |

<a id="remote-only-policy"></a>
## Remote only policy

The room uses plain HTTP and a bearer code. Use a trusted private network, keep the port off the public internet and share the code privately. A blank `DSH_COLLAB_ROOM_CODE` generates six digits on startup. Choose a longer random value for a persistent code. `DSH_COLLAB_ROOM_BIND` and `DSH_COLLAB_ROOM_PORT` control the listener.

`DSH_COLLAB_PERMISSION_MODE` defaults to `workspace-write`. The native Windows ACL runner restricts process writes. Harness may also allow writes to temporary locations. Reads and network access can extend outside the project. Use `read-only` to limit writes. `danger-full-access` disables confinement. The EXE keeps its own profile under `~/.dsh-collab` unless you set `DSH_HOME`.

Running `pnpm dsh --profile collab-mcp` without the LAN patch starts the separate SSH stdio adapter. It discovers aliases in `~/.ssh/config`. Set `DSH_COLLAB_SSH_CONFIG` for another file or `DSH_COLLAB_SSH_HOSTS` for a comma-separated allowlist. Only SSH execution hosts are selectable. The stdio adapter offers host-aware tools, including Bash for POSIX. Use the LAN host for native Windows PowerShell.

<a id="understand-the-implementation"></a>
## Understand the implementation

The LAN client uses the existing Harness MCP client. Each authenticated connection owns an Agent on B. The server projects the live registry into `tools/list`, reports changes after skill activation and dispatches ordinary calls with `ctx.tools.execute()`. The native tools own schemas, validation, job handling, cancellation and rendering. Computer Use shares the standalone MCP projection and preserves its consent and reset behavior. Closing an MCP session releases its Agent.

### Build and verify

Run on Windows x64. To include the optional upstream desktop helper, set `DSH_COLLAB_CUA_DIRECTORY` to the matching version's `native/bin/win-x64` directory containing `cua-helper.json`. Alternatively supply an installed helper via `DSH_COLLAB_CUA_HELPER` at runtime.

```powershell
pnpm run build:collab-host -- --compress GZip
node scripts/check-lan-mcp.mjs
node scripts/check-lan-mcp.mjs --read-only
```

The test launches B on a loopback port, checks real MCP calls and removes its isolated test project. Add `--source` to exercise the source launcher. With the helper installed, `--read-only --extras` checks conditional registration and runs an arithmetic expression in the Computer Use runtime without controlling the desktop.

### A-side shared directory

Set `DSH_COLLAB_SHARED_FS_SHARES` on A to a JSON array, for example `[{'id':'repo','alias':'repo','rootPath':'D:/projects/demo','mode':'read-write'}]`. Also set `DSH_COLLAB_SHARED_FS_BIND`, `DSH_COLLAB_SHARED_FS_PORT` and a `DSH_COLLAB_SHARED_FS_TOKEN` with at least 32 characters. A prints the shared RPC URL after startup.

Enter that URL and token in B's menu, then restart the room to use `shared_fs_list_drives`, `shared_fs_list`, `shared_fs_read`, `shared_fs_write`, `shared_fs_mkdir`, `shared_fs_unlink` and `shared_fs_rename`. A performs the permission checks for every operation and limits each chunk to 512 KiB. B also starts a loopback-only WebDAV address.

## Further exploration

- [Windows sandbox](../sandbox/sandbox-windows-acl/README.md)
- [Native PowerShell](../shell/tool-pwsh/README.md)
- [Execution host policy](../experimental/exec-host/README.md)
- [SSH configuration discovery](../experimental/exec-host-ssh-config/README.md)

<a id="model-experience"></a>
## Model Experience

### External harness model

#### What the model sees

The AI on A sees the room's registered schemas under the client prefix, including `mcp__collab__pwsh` on Windows. Native results include the working directory, job IDs, text and image blocks. Loading the Office skill adds its three tools for that session.

#### Token effect

Every tool schema consumes context when the client includes it in a model request. Large command results and document images also consume context. Use bounded searches and select document pages to limit the result size.

#### KV Cache effect

Within a session the list is stable until a plugin or credential changes tool availability. Clients that include the entire list in their prompt may lose prefix reuse after loading an Office skill.

## Known Limitations and Deferred Work

- LAN HTTP carries room codes and tool results in clear text. Use a trusted private network.
- Windows PowerShell 5.1 can enter Constrained Language Mode under `read-only`, causing encoding warnings or garbled non-ASCII output.
- The SSH daemon lacks a Windows process sandbox. Run the Windows LAN host on B for native ACL enforcement.
- Model tasks, language servers and desktop access require the corresponding credentials, programs or operator consent. Computer Use is disabled by default.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The Windows release includes the native room runtime and ripgrep helper on disk. Test the extracted directory with `node scripts/check-lan-mcp.mjs <path-to-dsh-collab-host.exe>` before distributing it.

</details>
