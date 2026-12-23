---
description: "协同构建中保留的局域网协同与远程执行实验包。"
kind: "package-group"
---

# packages/experimental

[English](README.md) | 中文

## 概述

本组只保留协同构建需要的实验包，提供局域网房间 MCP 桥接、执行主机和 Git 沙箱策略。随着协同工作流演进，实验包的行为可能调整。

## 包

| 包 | 作用 |
|---|---|
| [`agent-collab-mcp`](agent-collab-mcp/README.zh.md) | 控制已加入主机的局域网房间 MCP 桥接 |
| [`exec-host`](exec-host/README.zh.md) | 执行主机协议与守护进程 |
| [`exec-host-local`](exec-host-local/README.zh.md) | 本地执行主机提供方 |
| [`exec-host-policy`](exec-host-policy/README.zh.md) | 执行主机策略与能力检查 |
| [`exec-host-ssh`](exec-host-ssh/README.zh.md) | SSH 执行主机提供方 |
| [`exec-host-ssh-config`](exec-host-ssh-config/README.zh.md) | SSH 执行主机配置 |
| [`llm-mock`](llm-mock/README.zh.md) | 本地开发使用的免密模拟模型路由 |
| [`sandbox-policy-git`](sandbox-policy-git/README.zh.md) | 了解 Git 状态的沙箱策略 |

## 相关文档

- [实验包策略](../../scripts/experimental-package-policy.ts)
- [协同架构](../../docs/architecture.zh.md)

## 开发说明

精简仓库只包含上表中的包。
