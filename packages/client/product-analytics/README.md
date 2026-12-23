---
description: "Product analytics interface used by the Web client."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-product-analytics

English | [中文](README.zh.md)

## Summary

This package keeps the authenticated Client interface for product analytics. In the collaboration distribution it has no telemetry exporter and its `report` method is a local no-op. It does not inspect account credentials or host identity.

## Use this package

Mount the package when a Client needs the `enabled` and `watchPolicy` Remote methods. The methods report the local policy and accept no event delivery side effects.

## Model Experience

None. Analytics adds no model context or Session events.

## Known limitations

There is no remote exporter in this distribution.

### Dev Note

None.