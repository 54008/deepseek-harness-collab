# Installation

## Start B

1. Download the Windows x64 archive from the [GitHub release page](https://github.com/54008/deepseek-harness-collab/releases/latest).
2. Extract the complete archive to a writable directory outside the project.
3. Edit `dsh-collab-host.config.json` when an existing project directory should be used. Set `DSH_COLLAB_ROOM_CWD` to an existing absolute or relative path.
4. Start `dsh-collab-host.exe`.
5. Allow TCP port `39875` on the trusted private network when Windows Firewall asks.

The window prints the MCP URL, room code, workspace, and permission mode.

## Connect A

Configure a Streamable HTTP MCP server with the URL printed by B. Add this header:

```text
Authorization: Bearer <room-code>
```

The repository client overlay uses these variables:

```powershell
$env:DSH_COLLAB_ROOM_URL = 'http://<B-LAN-IP>:39875/mcp'
$env:DSH_COLLAB_ROOM_CODE = '<room-code>'
pnpm dsh --profile web --patch packages/experimental/agent-collab-mcp/cordis.lan-client.patch.yml
```

After B restarts, use the new room code and refresh the A tool list.

## Verify

Ask A to call `mcp__collab__pwsh` with `Get-Location`, then call `mcp__collab__grep` on a small test file. The paths and file contents must appear in B's workspace.
