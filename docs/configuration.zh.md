# 配置

Windows 发行包内的 `dsh-collab-host.config.json` 可以保存房间设置。菜单保存时会保留文件中的其他字段。

| 设置 | 默认值 | 说明 |
| --- | --- | --- |
| `DSH_COLLAB_ROOM_CODE` | 每次启动生成六位数字 | 房间共享凭据 |
| `DSH_COLLAB_ROOM_BIND` | `0.0.0.0` | 监听地址 |
| `DSH_COLLAB_ROOM_PORT` | `39875` | 监听 TCP 端口 |
| `DSH_COLLAB_ROOM_CWD` | EXE 旁的 `workspace` | B 端固定工作目录 |
| `DSH_COLLAB_PERMISSION_MODE` | `workspace-write` | `read-only`、`workspace-write` 或 `danger-full-access` |
| `DSH_COLLAB_CUA` | `0` | 设置为 `1` 时启用可选 Windows Computer Use |
| `DSH_COLLAB_LSP_SERVERS` | 未设置 | LSP 服务器 JSON 配置 |
| `DEEPSEEK_API_KEY` | 未设置 | Web 搜索或 B 端模型功能使用 |

示例。

```json
{
  "DSH_COLLAB_ROOM_CODE": "397880",
  "DSH_COLLAB_ROOM_BIND": "0.0.0.0",
  "DSH_COLLAB_ROOM_PORT": 39875,
  "DSH_COLLAB_ROOM_CWD": "D:/projects/demo",
  "DSH_COLLAB_PERMISSION_MODE": "workspace-write"
}
```

工作目录在房间启动后锁定。房间码和权限模式可以通过运行中菜单修改，保存后 B 端会重启。压缩包中的 EXE、`dsh-collab-host-rg.exe`、补丁 YAML 和 `office` 目录要放在同一目录。
