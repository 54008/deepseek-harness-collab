# LAN collaboration project

This repository packages a DeepSeek Harness collaboration MCP. A runs the model and MCP client. B runs the Windows LAN room and the native Harness tools.

## Layout

- `packages/experimental/agent-collab-mcp` contains the LAN room, MCP projection, and profile patches.
- `apps/cli` supplies the `dsh` launcher used by the Windows host bundle.
- `scripts/build-lan-host-exe.ts` builds the Windows host executable.
- `scripts/check-lan-mcp.mjs` runs the LAN MCP smoke checks.
- `docs` contains project documentation. `website` contains the static GitHub Pages site.
- `dist-exe` is a local build output and is not source.

## Commands

```powershell
pnpm install
pnpm run build:lan-host-exe -- --compress GZip
node scripts/check-lan-mcp.mjs
node scripts/check-lan-mcp.mjs --read-only
```

Keep the native Harness tool packages used by `cordis.lan-host.patch.yml`. The LAN adapter calls the native registry and execution services directly.

Use `workspace-write` for normal B-side development. Use `read-only` for a read-only room. `danger-full-access` requires an explicit local decision on B.

Do not commit room codes, API keys, local paths, generated EXEs, or extracted workspaces.
