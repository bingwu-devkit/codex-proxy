---
'@codex-proxy/contracts': major
---

添加 `@codex-proxy/contracts/updater` 子路径，提供应用信息、更新状态及下载进度的类型和 Zod Schema。扩展 `DesktopApi` 以支持应用信息、更新操作和事件订阅。

移除设置契约中的 `outboundProxyModeSchema` 和 `OutboundProxyMode`，以及 `outboundProxyMode`、`customOutboundProxyUrl` 和 `connectTimeoutSec` 字段。使用共享设置类型的外部调用方需要移除对这些字段的引用。
