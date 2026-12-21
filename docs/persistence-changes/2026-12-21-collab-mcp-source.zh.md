---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-21-collab-mcp-source

[English](2026-12-21-collab-mcp-source.md) | 中文

## 概述

给局域网协同请求增加 collab-mcp 消息来源。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-21-collab-mcp-source
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-25-latest-reminder-source"
    after: "40d5e88ce4096e78c82c9bffbb8be1a10af6bd58f0fd1c192f4b8ea5325e74be"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-25-latest-reminder-source"
    after: "6399910496e12d7fff80b8b7c6c5bb6abf87d764da41ce2d8f99c1ee4dea5d9e"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-25-latest-reminder-source"
    after: "9ee7c27e82dbe37262bdf52ace99abd7c7dabec58c341465359210d7a87e8992"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-25-latest-reminder-source"
    after: "a98f5af977150d184e0bdb63437c712353da8bd41bbc1388767319ab78fae82f"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有记录的来源和语义保持不变，新读取方接受原有的全部类型。collab-mcp 在开放的消息来源联合中使用独立的 kind，旧读取方可按未知来源保留。直接用户授权只接受明确的 user 类型，因此房间请求不会被识别为人工指令。房间会话也使用独立的持久化目录。

<a id="verification"></a>
## 验证

node scripts/check-lan-mcp.mjs --source 已通过，覆盖拒绝未确认的目标变更、原生工具调用、取消和定时任务管理。

<a id="dev-note"></a>
## 开发备注

无。
