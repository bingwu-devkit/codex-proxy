# Codex Proxy

基于 Electron、Vite 8 和 React 的桌面应用。启动后进入 Dashboard。商品和用户页面使用主进程里的内存示例数据，退出应用后会重置。

## 开发

需要 Node.js 22.13 或更高版本，以及 pnpm 12.21.0。

```sh
pnpm install
pnpm dev
```

仓库由 `apps/desktop` 和 `packages/contracts` 组成。前者包含 Electron 主进程、preload 和 React 界面，后者包含 IPC 接口、类型及数据校验。第三方依赖的版本统一在 `pnpm-workspace.yaml` 的 `catalog` 维护，各包使用 `catalog:` 声明所需依赖。

Turborepo 编排开发、类型检查、构建和打包任务。类型检查和构建可以复用本地缓存，开发、预览和生成安装包每次都会执行。

## 构建与打包

```sh
pnpm typecheck
pnpm lint
pnpm build
pnpm start
```

在 Windows 上运行 `pnpm build:win` 可生成 x64 NSIS 安装包，输出到 `apps/desktop/dist/`。上游模板的 MIT 版权和许可声明保存在 `THIRD_PARTY_NOTICES.txt`，并随应用分发。
