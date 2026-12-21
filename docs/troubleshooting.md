# Troubleshooting

## B cannot run commands

Use the new Windows archive and keep `dsh-collab-host-rg.exe`, `cordis.lan-host.patch.yml`, and the `office` directory beside the executable. Windows uses PowerShell. The POSIX-only `bash` tool is not available on a Windows host.

## A cannot connect

Check that both computers are on the same private network, use B's actual LAN address, allow TCP `39875`, and send `Authorization: Bearer <room-code>`. The `/room` endpoint checks network reachability. The `/mcp` endpoint requires the room code.

## Tools are missing

Refresh the A MCP connection after loading a skill. Optional tools require their B-side program, environment variable, or local approval.
