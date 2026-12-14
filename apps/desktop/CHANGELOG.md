# @codex-proxy/desktop

## 3.0.0

### Major Changes

- [#8](https://github.com/bingwu-devkit/codex-proxy/pull/8) [`93bfb30`](https://github.com/bingwu-devkit/codex-proxy/commit/93bfb30437a10786023fd23ebb4843e8d5adfccd) Thanks [@BINGWU2003](https://github.com/BINGWU2003)! - 代理不再读取或修改 `config.toml`，也不会迁移旧版接管记录。升级前请记下服务商原地址，若已启用接管，请先在旧版还原。升级后在设置中填写原地址，启动代理并手动将客户端的 `base_url` 改为本地代理地址。停用前请自行换回原地址。
  
  运行时修改上游地址只影响新请求，认证信息仍由客户端提供。

## 2.0.1

### Patch Changes

- [`9ff47bc`](https://github.com/bingwu-devkit/codex-proxy/commit/9ff47bc56b9979d1d17d0bdc753333aee4dec58d) Thanks [@BINGWU2003](https://github.com/BINGWU2003)! - 优化侧边栏左下角更新提示与顶栏分隔线对齐：无新版本时隐藏左下角更新卡片，仅在发现新版本、下载中、已就绪或下载失败时以语义化高亮展示，并为折叠态补齐内置 Tooltip；修复顶栏侧边栏折叠按钮右侧分隔线垂直偏上未对齐的问题。

## 2.0.0

### Major Changes

- [`b96aadc`](https://github.com/bingwu-devkit/codex-proxy/commit/b96aadc2d7728d2aef529c8094c1268adb091cd5) Thanks [@BINGWU2003](https://github.com/BINGWU2003)! - 为 Windows 桌面端添加应用内更新。可在设置或托盘检查新版本、下载更新并重启安装。安装程序支持选择安装目录。

  出站请求现在跟随系统代理设置，在系统代理解析不可用时尝试使用环境变量并遵循 `NO_PROXY`。连接超时固定为 30 秒，连通性探测超时为 15 秒。旧版设置文件仍可读取，原有的自定义出站代理和超时设置不再生效。

## 1.0.1

No changes in this release.
