# 安装与接入

## B 端启动

1. 从 [GitHub Releases](https://github.com/54008/deepseek-harness-collab/releases/latest) 下载 Windows x64 压缩包。
2. 完整解压到可写目录。程序目录不要放进项目工作目录。
3. 如需使用已有项目，编辑 `dsh-collab-host.config.json`，设置 `DSH_COLLAB_ROOM_CWD` 为项目的绝对路径或相对路径。留空时会在 EXE 旁创建 `workspace`。
4. 双击 `dsh-collab-host.exe`。
5. Windows 防火墙询问时，只允许受信任局域网访问 TCP `39875`。

## 启动菜单

菜单使用方向键操作。

- 上下键选择菜单行
- 回车编辑房间码或打开工作目录选择器
- 在权限模式行使用左右键或 `Tab` 切换 `read-only`、`workspace-write`、`danger-full-access`
- 选择 **启动房间** 后开始监听
- `Esc` 或 `Q` 退出

启动后窗口会显示工作目录、MCP URL、端口和房间码。房间码留空时，每次启动生成新的六位数字。

## 运行中菜单

房间启动后菜单仍会运行。工作目录会锁定，因为一个 Harness 会话和工作目录绑定。房间码和权限模式可以修改，选择 **保存设置并重启房主** 后写入配置并重启 B 端。B 端重启后房间码可能变化，A 端要重新连接。

## A 端 MCP 配置

将 B 端显示的 URL 填入 A 端的 Streamable HTTP MCP 配置，并加入请求头。

```text
URL: http://<B 的局域网 IP>:39875/mcp
Authorization: Bearer <房间码>
```

使用仓库内的客户端补丁时，可以这样启动 A 端。

```powershell
$env:DSH_COLLAB_ROOM_URL = 'http://192.168.1.6:39875/mcp'
$env:DSH_COLLAB_ROOM_CODE = '<房间码>'
pnpm dsh --profile web --patch packages/experimental/agent-collab-mcp/cordis.lan-client.patch.yml
```

A 端工具名称会带有 MCP 服务器前缀。常见示例是 `mcp__collab__pwsh`、`mcp__collab__read` 和 `mcp__collab__job_output`。

## 首次验证

让 A 端调用以下工具确认 B 端连接正确。

1. `mcp__collab__pwsh`，参数 `Get-Location`
2. `mcp__collab__write`，在工作目录写入一个临时文件
3. `mcp__collab__read`，读取这个文件
4. `mcp__collab__pwsh`，参数 `Remove-Item .\临时文件名`

如果 `pwsh` 不可用，先确认 B 端是 Windows 发行包，并且压缩包已完整解压。Windows B 端不依赖 POSIX `bash`。
