# DeepSeek Harness 局域网协同

这个仓库提供两台电脑之间的私有 MCP 连接。

- **A 端**运行模型，保留 A 端自己的本机工具。
- **B 端**运行 Windows 局域网房间，通过 Streamable HTTP 提供 DeepSeek Harness 原生工具。

房间直接调用 Harness 原生工具实现。PowerShell、文件操作、搜索、后台任务、持久终端、Office、LSP、子代理、团队、定时任务和可选桌面控制都由原生服务处理。

## 下载

[Windows x64 预览版](https://github.com/54008/deepseek-harness-collab/releases/latest)

## 快速接入

1. 在 B 端下载 `dsh-collab-host-windows-x64.zip` 并完整解压。
2. 如果 B 端使用已有项目目录，修改 `dsh-collab-host.config.json`。
3. 双击 `dsh-collab-host.exe`，记下窗口显示的 MCP URL 和房间码。
4. 在 A 端配置 Streamable HTTP，将请求头设置为 `Authorization: Bearer <房间码>`。
5. 让模型调用 `mcp__collab__pwsh` 执行 `Get-Location`，确认 B 端工作目录。

完整步骤见[中文接入说明](docs/installation.zh.md)，英文版见[安装说明](docs/installation.md)。

## 文档

- [架构](docs/architecture.zh.md)
- [原生工具列表](docs/tools.zh.md)
- [配置](docs/configuration.zh.md)
- [故障排查](docs/troubleshooting.zh.md)
- [安全边界](docs/security.zh.md)
- [GitHub Pages 文档站](https://54008.github.io/deepseek-harness-collab/)

## 构建和验证

```powershell
pnpm install
pnpm run build:lan-host-exe -- --compress GZip
node scripts/check-lan-mcp.mjs
```

B 端需要安装目标项目所需的 SDK 和编译器。普通命令、文件操作和 Office 转换不需要 B 端模型 API Key。

房间只应运行在受信任的私有局域网。当前传输使用明文 HTTP 和 Bearer 房间码。
