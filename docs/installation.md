# Installation

## Start B

1. Download the Windows x64 archive from the [GitHub release page](https://github.com/54008/deepseek-harness-collab/releases/latest).
2. Extract the complete archive to a writable directory outside the project.
3. Edit `dsh-collab-host.config.json` when an existing project directory should be used. Set `DSH_COLLAB_ROOM_CWD` to an existing absolute or relative path.
4. Start `dsh-collab-host.exe`.
5. Allow TCP port `39875` on the trusted private network when Windows Firewall asks.

### Startup menu

The host opens a console menu before it starts listening. Use `Up` and `Down` to select a row, then press `Enter` to edit or run it.

- Enter a room code, or leave it blank to generate a new six-digit code on every start.
- Press `Enter` on `Workspace` to open the Windows folder picker.
- Use `Left`, `Right`, or `Tab` on `Permission mode` to cycle `read-only`, `workspace-write`, and `danger-full-access`.
- Choose `Start room` to begin listening and show the MCP URL, room code, workspace, and permission mode.

### Running menu

The menu remains available after the room starts. The workspace is locked because sessions are tied to it. The room code and permission mode remain editable. Choose `Save settings and restart host` to persist the changes and restart the host. A must reconnect after a restart. Press `Esc` or `Q` to stop the host.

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
