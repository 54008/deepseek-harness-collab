---
description: "Package map for the retained SDK protocol and TypeScript client."
kind: "package-group"
---

# sdk/ — drive a Harness runtime from another process

English | [中文](README.zh.md)

## Summary

The SDK family exposes the newline delimited JSON RPC contract used by an external process. The protocol package defines the public messages and transport. The TypeScript client launches a configured Harness runtime and drives agent turns through that contract. Runtime applications and removed SDK profile bundles are outside this repository subset.

## Packages

| Package | Role |
|---|---|
| [`protocol/`](protocol/README.md) | JSON RPC transport and request, result, and notification types |
| [`client/`](client/README.md) | TypeScript client for launching a runtime and driving agent turns |

## Related documentation

- [Architecture](../../docs/architecture.md)
- [Client package](client/README.md)
- [Protocol package](protocol/README.md)

## Dev Note

None.
