# 架构

项目保留两个运行角色。A 端负责模型和本机 Agent，B 端负责局域网房间和远程工作区。B 端不会再启动第二个模型来处理普通工具调用。

```text
A 端主机                                                     B 端主机
┌───────────────────────┐       HTTP/MCP       ┌──────────────────────────┐
│ 模型 / Agent 进程      │ ───────────────────▶ │ dsh-collab-host.exe       │
│                       │  Bearer 房间码       │                          │
│ 本机工具              │ ◀─────────────────── │ LAN Room                 │
│ mcp__collab__*        │  工具结果             │ 39875/tcp                │
└──────────┬────────────┘                      └────────────┬─────────────┘
           │                                                │
           │                                                ▼
           │                                      ┌────────────────────────┐
           │                                      │ collab-host        │
           │                                      │ MCP schema / session   │
           │                                      └────────────┬───────────┘
           │                                                   │
           │                                                   ▼
           │                                      ┌────────────────────────┐
           │                                      │ 原生 Harness Agent      │
           │                                      │ 权限 / 审批 / 沙箱      │
           │                                      │ jobs / session          │
           │                                      └─────┬──────────┬───────┘
           │                                            │          │
           │                                            ▼          ▼
           │                                   ┌────────────┐ ┌──────────────┐
           │                                   │ 原生工具    │ │ exec-host    │
           │                                   │ 文件/搜索   │ │ 本机执行主机  │
           │                                   │ pwsh/jobs   │ │ PowerShell   │
           │                                   └──────┬─────┘ └──────┬───────┘
           │                                          │              │
           │                                          └──────┬───────┘
           │                                                 ▼
           │                                      ┌────────────────────────┐
           │                                      │ B 固定工作目录          │
           │                                      │ workspace-write 沙箱    │
           │                                      └────────────────────────┘
```

## 请求流程

1. A 端通过 MCP 发送工具名称、参数和房间码。
2. B 端验证 `Authorization: Bearer <房间码>`，为每个 MCP 会话创建原生 Harness Agent。
3. `collab-host` 将请求交给原生 `ctx.tools.execute()`。参数校验、权限、审批、取消和任务结果都由 Harness 服务处理。
4. 需要执行命令时，原生工具通过 `exec-host` 选择 Windows PowerShell 或 POSIX shell。Windows B 端使用 `pwsh` 和 `pwsh_persistent`。
5. 结果通过 MCP 返回 A 端。工作目录由 B 端启动配置固定，运行中的菜单不能修改它。

## 目录职责

| 目录 | 作用 |
| --- | --- |
| `packages/collab-host` | 房间 HTTP 服务、MCP 投影、房间码和 B 端控制菜单 |
| `packages/experimental/exec-host*` | 原生执行主机、策略和 SSH 扩展接口 |
| `packages/shell/tool-pwsh` | PowerShell 工具 |
| `packages/shell/tool-pwsh-persistent` | 持久 PowerShell 会话 |
| `packages/fs` | 文件、补丁、搜索和观察策略 |
| `packages/jobs` | Jobs 服务和工具 |
| `apps/collab-host-bootstrap.mjs` | Windows 启动菜单、环境变量和 Profile 引导 |
| `scripts/build-collab-host-exe.ts` | 生成 Windows B 端发行包 |

## 共享文件系统数据流

```text
A 端本地目录
    │  SharedFsProvider（HTTP /rpc，Bearer token）
    │  realpath 边界检查、只读策略、512 KiB 分块
    ▼
B 端 SharedFsHttpClient
    ├── shared_fs_* MCP 工具
    └── 127.0.0.1 WebDAV 回环服务
```

共享文件 RPC 只接受 `alias:/relative/path`。提供方在 A 端解析别名和真实路径，拒绝越界、绝对路径、非法 Windows 设备名以及逃出共享根目录的符号链接。WebDAV 服务绑定回环地址，不能作为外部文件服务器使用。

## 已移除范围

Electron Desktop、Desktop Publisher、SDK Server、连接器、Goal、Plan、Todo、Telemetry、macOS CUA 和无关实验模块已经从工作区、Profile、Bundle 和构建图中移除。`room.ts` 的房间码和授权逻辑保持原生实现。
