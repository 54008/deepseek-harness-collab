---
description: "DeepSeek Harness 的核心、浏览器界面、一次性任务和 ACP 自动化 profile 组合包。"
kind: "package-group"
---

# bundle/：profile 插件组合包

[English](README.md) | 中文

## 概述

本组包含 `dsh --profile` 使用的 patch 层。每个包声明 `dsh.bundle.patch`，启动器按顺序应用这些 patch 来组装 profile。随发行版提供的 profile 列表和组合关系见 [`@deepseek-ai/dsh-official-bundles`](../util/official-bundles/README.zh.md)。

## 包

| 包 | 作用 |
|---|---|
| [`base`](base/README.zh.md) | 基于 base 的 profile 共用核心 |
| [`acp-app`](acp-app/README.zh.md) | 基于 base 的 ACP stdio 自动化应用 |
| [`web-app`](web-app/README.zh.md) | 基于 base 的浏览器应用层 |
| [`headless`](headless/README.zh.md) | 基于 base 的一次性命令行任务应用 |

独立的 `cua-mcp` 和 `collab-mcp` profile 分别由 `packages/computer-use/cua-mcp` 与 `packages/experimental/agent-collab-mcp` 提供。

内置组合包从 dsh 安装目录解析。外部组合包可以使用 `dsh plugin --profile <name> add <package>` 加入 profile。

## 相关文档

- [dsh 应用](../../apps/cli/README.zh.md)
- [app-boot](../boot/app-boot/README.zh.md)
- [基础组合包 patch](base/cordis.patch.yml)

## 开发备注

无。