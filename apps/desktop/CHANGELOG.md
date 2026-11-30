# @codex-proxy/desktop

## 2.0.0

### Major Changes

- [`b96aadc`](https://github.com/bingwu-devkit/codex-proxy/commit/b96aadc2d7728d2aef529c8094c1268adb091cd5) Thanks [@BINGWU2003](https://github.com/BINGWU2003)! - 为 Windows 桌面端添加应用内更新。可在设置或托盘检查新版本、下载更新并重启安装。安装程序支持选择安装目录。

  出站请求现在跟随系统代理设置，在系统代理解析不可用时尝试使用环境变量并遵循 `NO_PROXY`。连接超时固定为 30 秒，连通性探测超时为 15 秒。旧版设置文件仍可读取，原有的自定义出站代理和超时设置不再生效。

## 1.0.1

No changes in this release.
