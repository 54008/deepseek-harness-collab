---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-21-collab-mcp-source

English | [中文](2026-12-21-collab-mcp-source.zh.md)

## Summary

Identify requests from a LAN collaboration client with the collab-mcp message source.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

Existing records retain their source and semantics. New readers accept every previous variant. The collab-mcp source adds a distinct kind to the open message-source union. Older readers can retain it as an unknown source. Checks for direct human authority require the literal user kind, so a room request cannot satisfy them. Room sessions also use a separate persistence directory.

<a id="verification"></a>
## Verification

node scripts/check-lan-mcp.mjs --source passed, including denial of an unconfirmed goal change, native tool execution, cancellation and schedule management.

<a id="dev-note"></a>
## Dev Note

None.
