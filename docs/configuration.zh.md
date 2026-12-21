# 配置

Windows 压缩包包含 `dsh-collab-host.config.json`。

| 设置 | 默认值 | 作用 |
| --- | --- | --- |
| `DSH_COLLAB_ROOM_CODE` | 启动时生成六位数 | 共享房间凭据 |
| `DSH_COLLAB_ROOM_BIND` | `0.0.0.0` | 监听地址 |
| `DSH_COLLAB_ROOM_PORT` | `39875` | TCP 监听端口 |
| `DSH_COLLAB_ROOM_CWD` | 压缩包旁的 `workspace` | B 端项目目录 |
| `DSH_COLLAB_PERMISSION_MODE` | `workspace-write` | 原生沙箱模式 |
| `DSH_COLLAB_CUA` | `0` | 设置为 `1` 后启用可选桌面工具 |

需要禁止项目写入时使用 `read-only`。`danger-full-access` 只应在 B 端人员确认后启用。

双击 Windows 房主后可以通过启动菜单修改这些设置。运行中工作目录会锁定，房间码和权限模式仍可修改。选择保存后房主自动重启，修改后的房间码会立即成为 A 端连接凭据。

移动或升级房主时，请保留 EXE 旁的搜索程序和 Office 运行环境。
