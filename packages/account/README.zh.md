---
description: "DeepSeek API Key 鉴权包。"
kind: "package-group"
---

# account/：DeepSeek 鉴权

[English](README.md) | 中文

## 概述

account 组现在只包含 `deepseek-auth`。它读取配置的 `DEEPSEEK_API_KEY`，校验密钥，将密钥绑定到 DeepSeek 部署，并向模型提供方释放请求头。本发行版不包含浏览器登录和会话导入功能。

## 包

| 包 | 作用 | ctx key |
|---|---|---|
| [`deepseek-auth/`](deepseek-auth/README.zh.md) | 面向 DeepSeek 消费方的 API Key 请求鉴权 | `ctx.deepseekAuth` |

## 相关文档

- [凭据](../credentials/README.zh.md)
- [DeepSeek API 提供方](../llm/llm-deepseek/README.zh.md)

## 开发备注

无。