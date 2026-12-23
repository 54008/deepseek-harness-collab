---
description: "Experimental packages retained for LAN collaboration and remote execution hosts."
kind: "package-group"
---

# packages/experimental

English | [中文](README.zh.md)

## Summary

This group contains the experimental pieces retained by the collaboration build. They provide the LAN room MCP bridge, execution host providers, and the Git sandbox policy. Package behavior can change as the collaboration workflow evolves.

## Packages

| Package | Role |
|---|---|
| [`agent-collab-mcp`](agent-collab-mcp/README.md) | LAN room MCP bridge for controlling a joined host |
| [`exec-host`](exec-host/README.md) | Execution host protocol and daemon |
| [`exec-host-local`](exec-host-local/README.md) | Local execution host provider |
| [`exec-host-policy`](exec-host-policy/README.md) | Execution host policy and capability checks |
| [`exec-host-ssh`](exec-host-ssh/README.md) | SSH execution host provider |
| [`exec-host-ssh-config`](exec-host-ssh-config/README.md) | SSH execution host configuration |
| [`llm-mock`](llm-mock/README.md) | Keyless mock model route for local development |
| [`sandbox-policy-git`](sandbox-policy-git/README.md) | Git aware sandbox policy |

## Related documentation

- [Experimental package policy](../../scripts/experimental-package-policy.ts)
- [Collaboration architecture](../../docs/architecture.zh.md)

## Dev Note

Only the packages listed above are part of this trimmed repository.
