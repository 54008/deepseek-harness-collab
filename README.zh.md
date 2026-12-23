# DeepSeek Harness 局域网协同

这是一个基于 DeepSeek Harness 精简的双机协同发行版。

- **A 端**运行模型，保留 A 端自己的本机工具。
- **B 端**运行 Windows Harness 主机，通过 Streamable HTTP MCP 房间向 A 端提供 B 端原生 Harness 工具。

协同层会把请求交给 Harness 原来的服务处理。文件工具、PowerShell、持久终端、搜索、Jobs、权限和审批逻辑都沿用原生实现，没有重新实现一套替代工具。

## B 端保留的原生能力

- `read`、`write`、`edit`、`apply_patch`、图片读取
- 通过随包 ripgrep 提供的 `glob` 和 `grep`
- Windows 上的 `pwsh` 和 `pwsh_persistent`
- POSIX 主机上的 `bash` 和 `bash_persistent`
- Jobs、任务输出和任务终止
- 权限审批、用户问题、LSP、Office 技能、网页搜索、子代理、团队和定时任务。具体能力取决于启用的 Profile 依赖

## 快速开始

1. 从 [GitHub Releases](https://github.com/54008/deepseek-harness-collab/releases/latest) 下载 Windows x64 压缩包，在 B 端完整解压。
2. 双击 `dsh-collab-host.exe`。使用上下键选择菜单行，按回车编辑或执行。
3. 选择工作目录、权限模式和房间码。工作目录必须位于程序解压目录之外。
4. 选择 **启动房间**，记下 B 端显示的 MCP URL 和房间码。
5. 在 A 端的 MCP 配置中填入 URL，并增加请求头。

```text
Authorization: Bearer <房间码>
```

B 端启动后菜单仍会保留。当前会话的工作目录会锁定，房间码和权限模式可以修改。选择保存并重启后设置生效，A 端需要重新连接。

详细步骤见 [docs/installation.zh.md](docs/installation.zh.md)。

## 架构概览

```text
┌──────────────────────────── A 端 ────────────────────────────┐
│ 模型进程 / Agent                                             │
│       │ Streamable HTTP MCP                                 │
│       │ Authorization: Bearer <房间码>                       │
└───────┼───────────────────────────────────────────────────────┘
        │ 局域网
┌───────▼──────────────────── B 端 ────────────────────────────┐
│ dsh-collab-host.exe                                          │
│  LAN 房间与鉴权                                              │
│        ▼                                                     │
│  原生 Harness Agent / 权限 / 沙箱 / Jobs                     │
│        ├─ 文件工具、搜索、图片读取                           │
│        ├─ PowerShell、持久 PowerShell                        │
│        ├─ bash、持久 bash（POSIX）                           │
│        └─ LSP、Office、Web、子代理、团队、定时任务            │
│        ▼                                                     │
│  B 端固定工作目录                                             │
└──────────────────────────────────────────────────────────────┘
```

## 构建

```powershell
pnpm install
pnpm typecheck
pnpm run build:lib
pnpm run build:lan-host-exe -- --compress GZip
node scripts/check-lan-mcp.mjs .\dist-exe\dsh-collab-host.exe
```

本版本已经移除 Electron Desktop、SDK Server、连接器、Goal、Plan、Todo、Telemetry 和无关实验模块。保留的 `agent-collab-mcp`、`exec-host`、PowerShell、文件、搜索、Jobs 及持久终端包继续使用 Harness 原生实现。

## 文档

- [安装与接入](docs/installation.zh.md)
- [架构说明](docs/architecture.zh.md)
- [原生工具清单](docs/tools.zh.md)
- [配置说明](docs/configuration.zh.md)
- [故障排查](docs/troubleshooting.zh.md)
- [安全边界](docs/security.zh.md)
