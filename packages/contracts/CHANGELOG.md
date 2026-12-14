# @codex-proxy/contracts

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
