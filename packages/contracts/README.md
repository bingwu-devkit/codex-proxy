# `@codex-proxy/contracts`

[Codex Proxy](https://github.com/bingwu-devkit/codex-proxy) 桌面端的共享契约包。Electron 主进程、preload 和渲染进程用它共享 IPC 通道名和数据结构。Zod Schema 用于运行时校验，TypeScript 类型用于编译时检查。

依赖 Codex Proxy 数据格式的外部工具和脚本也可以复用这些定义，无需启动桌面端。

## 子路径导出

| 导入路径                              | 内容                                                           |
| ------------------------------------- | -------------------------------------------------------------- |
| `@codex-proxy/contracts/proxy`        | 代理运行状态、请求统计和连通性检查                             |
| `@codex-proxy/contracts/profiles`     | 请求头伪装档案、手动覆盖和生效预览                             |
| `@codex-proxy/contracts/rules`        | 客户端匹配规则、发现记录和规则测试                             |
| `@codex-proxy/contracts/codex-config` | Codex 配置接管状态、冲突和备份快照                             |
| `@codex-proxy/contracts/logs`         | 请求日志摘要与详情、查询和导出结果                             |
| `@codex-proxy/contracts/settings`     | 桌面端设置及其更新参数                                         |
| `@codex-proxy/contracts/updater`      | 应用元信息、GitHub 链接与应用内自动更新状态                    |
| `@codex-proxy/contracts/ipc`          | IPC 请求和事件通道，以及 `window.desktop` 的 `DesktopApi` 类型 |

## 许可证

MIT
