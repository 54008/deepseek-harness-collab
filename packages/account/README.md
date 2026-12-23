---
description: "DeepSeek API key authentication package."
kind: "package-group"
---

# account/ DeepSeek authentication

English | [中文](README.zh.md)

## Summary

The account group now contains only `deepseek-auth`. It resolves the configured `DEEPSEEK_API_KEY`, validates the key, binds it to the DeepSeek deployment, and releases request headers to model providers. Browser sign in and chat import are not part of this distribution.

## Packages

| Package | Role | ctx key |
|---|---|---|
| [`deepseek-auth/`](deepseek-auth/README.md) | API key request authentication for DeepSeek consumers | `ctx.deepseekAuth` |

## Related documentation

- [Credentials](../credentials/README.md)
- [DeepSeek API provider](../llm/llm-deepseek/README.md)

## Dev Note

None.