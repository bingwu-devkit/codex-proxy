# @codex-proxy/contracts

## 3.1.0

### Minor Changes

- [#10](https://github.com/bingwu-devkit/codex-proxy/pull/10) [`6870cfc`](https://github.com/bingwu-devkit/codex-proxy/commit/6870cfca8ada3ef62bdef029be97efc8e2bb7b77) Thanks [@BINGWU2003](https://github.com/BINGWU2003)! - 将代理转发移至独立进程，使用 SQLite Worker 批量写入日志。概览新增运行健康监控，支持查看连接数、内存占用和日志积压。窗口隐藏时暂停常规推送，代理进程异常退出后自动尝试恢复。
  
  修复未知客户端转为规则后仍显示待处理、模型名称丢失、流式请求重复计数和长连接阻塞重启的问题。超过 16 MiB 或改写预算不足时，保留原始请求体并提示已跳过模型改写。
  
  旧版 JSONL 日志保留在原目录，不自动导入。新日志最长保留 7 天，分钟统计独立保留 30 天。共享契约新增可选的运行指标和进行中请求数，清空日志时可选择同时清空统计。

## 3.0.0

### Major Changes

- [#8](https://github.com/bingwu-devkit/codex-proxy/pull/8) [`93bfb30`](https://github.com/bingwu-devkit/codex-proxy/commit/93bfb30437a10786023fd23ebb4843e8d5adfccd) Thanks [@BINGWU2003](https://github.com/BINGWU2003)! - 移除 `@codex-proxy/contracts/codex-config` 入口、配置接管 IPC 和端口同步接口。调用方请改用 `settings.update({ upstreamUrl })` 设置上游地址。

## 2.0.1

No changes in this release.

## 2.0.0

### Major Changes

- [`b96aadc`](https://github.com/bingwu-devkit/codex-proxy/commit/b96aadc2d7728d2aef529c8094c1268adb091cd5) Thanks [@BINGWU2003](https://github.com/BINGWU2003)! - 添加 `@codex-proxy/contracts/updater` 子路径，提供应用信息、更新状态及下载进度的类型和 Zod Schema。扩展 `DesktopApi` 以支持应用信息、更新操作和事件订阅。

  移除设置契约中的 `outboundProxyModeSchema` 和 `OutboundProxyMode`，以及 `outboundProxyMode`、`customOutboundProxyUrl` 和 `connectTimeoutSec` 字段。使用共享设置类型的外部调用方需要移除对这些字段的引用。

## 1.0.1

### Patch Changes

- [#2](https://github.com/bingwu-devkit/codex-proxy/pull/2) [`4c70015`](https://github.com/bingwu-devkit/codex-proxy/commit/4c70015bca09d7dbf4adba02bdea8433b75d0270) Thanks [@BINGWU2003](https://github.com/BINGWU2003)! - 完善共享契约包的 README，说明它在桌面端 IPC 通信和数据校验中的作用，以及各子路径提供的契约。
