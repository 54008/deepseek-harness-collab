# 故障排查

## A 端连不上 B 端

检查以下项目。

1. 两台电脑在同一个局域网。
2. A 端使用 B 端当前显示的局域网 IP，不要使用 `0.0.0.0`。
3. URL 使用 `http://<B-IP>:39875/mcp`。
4. 请求头使用 `Authorization: Bearer <当前房间码>`。
5. Windows 防火墙允许 TCP `39875`。
6. B 端窗口仍在运行。

可以先打开 `http://<B-IP>:39875/room`。这个接口返回房间发现信息，但 MCP 请求仍需要 Bearer 房间码。

## B 端不能执行命令

Windows B 端使用 `pwsh` 和 `pwsh_persistent`。`bash` 是 POSIX 专用工具，在 Windows 上不会注册。请让 A 端调用 `mcp__collab__pwsh`，参数例如 `Get-Location`。

如果 `pwsh` 也不可用，请确认使用的是最新 Windows 压缩包，并且 EXE 旁的补丁、搜索程序和运行时文件完整。

## `glob` 或 `grep` 不可用

确认 `dsh-collab-host-rg.exe` 和 `dsh-collab-host.exe` 在同一目录。不要只复制 EXE 文件。

## 房间码失效

运行中菜单保存设置会重启 B 端。重启后如果房间码留空，会生成新码。查看 B 端启动日志并在 A 端更新请求头。

## 工作目录错误

工作目录必须存在，并且不能包含 EXE 所在目录。启动菜单中的工作目录只能在启动前选择，房间运行后会锁定。

## 工具列表不完整

刷新 A 端 MCP 连接。LSP、Office、Web 搜索、Computer Use 等可选能力还需要对应程序、环境变量或 B 端审批。
