---
description: "Ready made dsh profile bundles for the shared core, browser UI, one shot tasks, and ACP automation."
kind: "package-group"
---

# bundle/ profile plugin bundles

English | [中文](README.zh.md)

## Summary

This group contains the patch layers used by `dsh --profile`. Each package declares `dsh.bundle.patch`, and the launcher applies those patches in order to assemble a profile. The shipped profile list and bundle tuples live in [`@deepseek-ai/dsh-official-bundles`](../util/official-bundles/README.md).

## Packages

| Package | Role |
|---|---|
| [`base`](base/README.md) | Shared core for base backed profiles |
| [`acp-app`](acp-app/README.md) | Automation only ACP stdio application over base |
| [`web-app`](web-app/README.md) | Browser application layer over base |
| [`headless`](headless/README.md) | One shot command line task application over base |

The standalone `cua-mcp` and `collab-mcp` profiles are defined by their own packages under `packages/computer-use/cua-mcp` and `packages/experimental/agent-collab-mcp`.

In box bundles resolve from the dsh installation. External bundles can be added with `dsh plugin --profile <name> add <package>`.

## Related documentation

- [dsh app](../../apps/cli/README.md)
- [app boot](../boot/app-boot/README.md)
- [Base bundle patch](base/cordis.patch.yml)

## Dev Note

None.