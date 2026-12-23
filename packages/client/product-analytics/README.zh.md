---
description: "Web Client 使用的产品分析接口。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-product-analytics

[English](README.md) | 中文

## 概述

本包保留认证 Client 使用的产品分析接口。在协同发行版中不挂载遥测导出器，`report` 方法在本地直接返回，也不会读取账号凭据或主机身份。

## 使用本包

当 Client 需要 `enabled` 和 `watchPolicy` Remote 方法时挂载本包。方法只报告本地策略，不产生事件传输副作用。

## 模型体验

无。分析功能不会向模型上下文或会话事件添加内容。

## 已知限制

本发行版没有远程导出器。

### 开发备注

无。