# Configuration

The Windows archive includes `dsh-collab-host.config.json`.

| Setting | Default | Purpose |
| --- | --- | --- |
| `DSH_COLLAB_ROOM_CODE` | generated six digit code | Shared room credential |
| `DSH_COLLAB_ROOM_BIND` | `0.0.0.0` | Listening address |
| `DSH_COLLAB_ROOM_PORT` | `39875` | Listening TCP port |
| `DSH_COLLAB_ROOM_CWD` | archive-side `workspace` | B project directory |
| `DSH_COLLAB_PERMISSION_MODE` | `workspace-write` | Native sandbox mode |
| `DSH_COLLAB_CUA` | `0` | Enable optional desktop tools with `1` |

Use `read-only` for a room that must not write project files. Use `danger-full-access` only after the person at B has reviewed the risk.

The Windows host menu can change these settings before startup. After startup, the workspace is locked because sessions use that workspace. The room code and permission mode can still be edited. Saving the settings restarts the host.

The archive keeps the native room runtime and ripgrep helper beside the executable. Keep those files together when moving or upgrading the host.
