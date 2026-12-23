---
description: "保留的 SDK 协议与 TypeScript 客户端包说明。"
kind: "package-group"
---

# sdk/ — 从另一个进程驱动 Harness

[English](README.md) | 中文

## 概述

SDK 组提供外部进程使用的换行分隔 JSON RPC 契约。protocol 包定义公开消息与传输格式，TypeScript client 负责启动已配置的 Harness 运行时并驱动 agent 回合。运行时应用和已删除的 SDK profile 组合包不属于当前仓库子集。

## 包

| 包 | 作用 |
|---|---|
| [`protocol/`](protocol/README.zh.md) | JSON RPC 传输，以及请求、结果和通知类型 |
| [`client/`](client/README.zh.md) | 启动运行时并驱动 agent 回合的 TypeScript 客户端 |

## 相关文档

- [架构](../../docs/architecture.zh.md)
- [Client 包](client/README.zh.md)
- [Protocol 包](protocol/README.zh.md)

## 开发说明

无。
