# 故障排查

## B 端不能执行命令

请使用新版 Windows 压缩包，并将 `dsh-collab-host-rg.exe`、`cordis.lan-host.patch.yml` 和 `office` 目录保留在 EXE 旁。Windows 房间使用 PowerShell。POSIX 专用的 `bash` 工具不适用于 Windows 房主。

## A 端无法连接

确认两台电脑在同一个受信任的局域网，URL 使用 B 端真实局域网地址，防火墙放行 TCP `39875`，并发送 `Authorization: Bearer <房间码>`。`/room` 用于检查网络连通性，`/mcp` 需要房间码。

## 工具列表缺少工具

加载技能后刷新 A 端 MCP 连接。可选工具需要 B 端安装对应程序、设置环境变量或完成本地授权。
