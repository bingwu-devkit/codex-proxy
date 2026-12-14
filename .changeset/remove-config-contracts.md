---
'@codex-proxy/contracts': major
---

移除 `@codex-proxy/contracts/codex-config` 入口、配置接管 IPC 和端口同步接口。调用方请改用 `settings.update({ upstreamUrl })` 设置上游地址。
