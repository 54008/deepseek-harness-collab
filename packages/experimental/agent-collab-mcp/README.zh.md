---
description: "通过 MCP stdio 暴露 DeepSeek Harness 原生工具，控制 SSH 远程执行主机。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-agent-collab-mcp

[English](README.md) | 中文

## 摘要

`collab-mcp` profile 让外部 Agent 通过 SSH 使用其他机器。本机被有意排除。运行外部 Agent 的 A 进程已经由自己的 DeepSeek Harness 工具控制本机，这个 MCP 服务只提供双机协同中的远程一侧。

## 使用本包

```sh
pnpm run build
dsh --profile collab-mcp
```

profile 从 `~/.ssh/config` 发现 SSH 别名。`DSH_COLLAB_SSH_HOSTS` 设置逗号分隔的允许列表，`DSH_COLLAB_SSH_CONFIG` 指定其他 SSH 配置文件。`DSH_COLLAB_PERMISSION_MODE` 支持 Harness 原生的 `read-only`、`workspace-write` 和 `danger-full-access`，默认值为 `workspace-write`。

MCP 服务会动态投影所有声明了 execution host 模式的 DSH 原生注册项。本 profile 中包括原生的 `list_host`、`change_host`、文件、搜索、Bash 和 job 工具。Harness 新增带主机模式的工具后会自动出现，不需要再维护一份适配器白名单。没有主机模式的工具继续留在调用方的 A 进程中。

外部客户端得到原生 schema，包括 Bash 沙箱可选字段、参数校验、文件语义、shell 结果格式、主机路由、取消和重连行为。适配层调用 `ctx.tools.execute()`，不重新实现 shell、文件或 job 协议。当前原生 `pwsh` 工具没有 execution host 绑定，因此不会暴露它。

## 只允许远程主机

profile 不包含 `dsh-exec-host-local` 行。连接建立时读取注册的 SSH 主机，通过 `ctx.execHostPolicy.setAllowedHosts` 只记录远程主机，并选择第一台远程主机。原生 `exec-host-policy` 的 switch 模式负责 `list_host`、`change_host` 以及所有支持远程主机的工具绑定。本机不在 Session 的允许列表中，原生策略会在工具执行前拒绝本机目标。

## 实现方式

每个 MCP stdio 连接拥有一个不运行模型回合的 DSH Agent。Agent 只拥有 Session 和原生工具作用域。`tools/list` 从原生注册表动态读取定义并投影为 MCP 工具。`tools/call` 原样把参数交给 `ctx.tools.execute()`，继续使用原生沙箱、工作目录、文件版本保护、结果渲染和错误处理。只有 MCP 服务和所有原生调用都结算后，连接才会释放 Agent。

## 限制

- 远程机器需要可用的 OpenSSH 和受信任的主机密钥。
- `bash` 支持 POSIX execution host。远程 Windows 主机会由原生 bash 工具报告平台不支持。
- 远程命令的沙箱能力取决于 execution host daemon 的 runner。Windows 远程主机没有进程沙箱 runner 时需要 `danger-full-access`。
- 沙箱提权遵循 Harness 原生审批路径。这个 stdio server 没有人类审批界面，因此没有审批提供方批准时，要求更宽权限的调用会由原生策略拒绝。远程流程需要取消常驻沙箱时，设置 `DSH_COLLAB_PERMISSION_MODE=danger-full-access`。

## 延伸阅读

- [Execution host policy](../exec-host-policy/README.zh.md)
- [Execution host registry](../exec-host/README.zh.md)
- [SSH execution host](../exec-host-ssh/README.zh.md)
- [SSH 配置发现](../exec-host-ssh-config/README.zh.md)
