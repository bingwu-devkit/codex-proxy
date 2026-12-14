# Codex Proxy

[![CI](https://github.com/bingwu-devkit/codex-proxy/actions/workflows/ci.yml/badge.svg)](https://github.com/bingwu-devkit/codex-proxy/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/bingwu-devkit/codex-proxy?label=Release)](https://github.com/bingwu-devkit/codex-proxy/releases)
[![npm](https://img.shields.io/npm/v/%40codex-proxy%2Fcontracts?label=%40codex-proxy%2Fcontracts)](https://www.npmjs.com/package/@codex-proxy/contracts)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

面向 Codex 客户端的本地转发桌面控制台，支持客户端识别、请求头档案自动学习和实时 SSE 流量观测。

## 核心特性

- **手动配置上游**。默认监听 `http://127.0.0.1:8787`，按应用内保存的上游地址转发。应用不会读取或修改客户端配置文件。
- **客户端规则引擎与自动发现**：内置 JetBrains IDE、Codex App、Codex CLI 规则，支持拖拽调整优先级、正则匹配与规则测试器；未命中规则的新客户端指纹会自动汇总，支持一键转为正式代理规则。
- **伪装档案自动学习**：当 Codex App 或 Codex CLI 经过本地代理发包时，自动捕获并更新对应客户端的最新请求头档案，也支持手动覆盖与重置。
- **实时请求日志工作台**：流式记录 `/responses`（SSE）等转发请求，支持按客户端、动作、状态码与关键词筛选，查看 Header Diff、Body 录包、TTFB / 总耗时，并支持导出 JSON 与一键生成 `cURL`。
- **安全与运行控制**：支持监听端口热更新、仅放行 `/responses` 与 `/models` 路径白名单、未知客户端严格拦截模式（HTTP 403），以及系统托盘常驻。出站请求跟随系统网络代理，连接超时为 30 秒。

## 运行与数据留存

代理在独立的 Electron utilityProcess 中运行。SQLite Worker 批量写入日志，主窗口隐藏时暂停常规日志和监控刷新。展开概览中的「运行健康监控」可查看队列、丢弃计数、内存和活跃连接。

- 新安装默认保留 50,000 条请求，最长 7 天，数据库目标容量为 512 MiB。按分钟汇总的流量统计保留 30 天。清空日志时可选择同时清空统计。
- 旧版 requests.jsonl 原样保留，不会导入新数据库，也不会被新版清空操作删除。数据库不可用时仅保留最近 500 条内存摘要，每 30 秒尝试恢复。
- 录包默认关闭。开启时请求和响应各截取前 256 KiB。正文可能包含敏感内容，请谨慎导出。队列拥堵时优先停止录包，极端情况下丢弃日志更新，转发继续。
- 需要改写模型的请求超过 16 MiB 或并发改写预算不足时，完整透传原始请求体，日志详情会显示提示。此时上游收到的是客户端原始模型名。
- SSE 空闲 10 分钟会断开。停止和重启最多等待 5 秒，修改端口先尝试绑定新地址。意外退出时代理进程最多重试 5 次，间隔为 1、2、4、8、16 秒。异常退出可能丢失尚未提交的日志。

## 接入客户端

1. 在「设置」中填写当前服务商的原始上游地址，例如 `https://api.example.com/v1`。保留原有路径，认证信息仍由客户端提供。仅本机回环地址允许 HTTP。
2. 保存设置，确认代理已启动，在「概览」复制本地代理地址。
3. 自行编辑客户端配置文件。以 Codex 为例，在 `~/.codex/config.toml` 中将当前服务商的 `base_url` 改为复制的地址。按需重启客户端使配置生效。
4. 修改上游地址后，新请求立即使用新地址。若修改了监听地址或端口，请同步修改客户端。停用代理前，请将客户端地址换回原值。

## 界面预览

### 控制台总览

实时查看近 2 小时转发流量分布、代理运行状态、上游地址、伪装档案学习进度与最近请求摘要。

![控制台总览](./images/overview.png)

### 客户端规则与伪装档案

管理按优先级匹配的客户端规则、发现并纳管未知客户端指纹，或切换至「伪装档案」查看与编辑学习到的请求头。

![客户端规则](./images/clients.png)

### 实时请求日志

实时追踪每一笔转发请求的状态码、命中规则、TTFB 与总耗时，支持暂停刷新、按条件检索、导出 JSON 与排查详情。

![实时请求日志](./images/logs.png)

### 系统与安全设置

统一管理本地监听 Host/Port、上游地址、准入白名单、托盘策略与应用更新。

![系统与安全设置](./images/settings.png)

## 下载与安装

### 桌面端应用

前往 [GitHub Releases](https://github.com/bingwu-devkit/codex-proxy/releases) 下载最新版本的 Windows x64 安装包：

- `codex-proxy-<version>-setup.exe`（NSIS 安装程序）

从 `1.0.1` 升级时，先从 GitHub Releases 下载并运行新版安装包。升级完成后，可在应用内检查后续版本。

### 共享契约包（npm）

如果你需要在外部工具或脚本中复用 Codex Proxy 的 IPC 通道定义、数据结构与 Zod Schema，可直接安装 `@codex-proxy/contracts`：

```sh
pnpm add @codex-proxy/contracts zod
```

## 仓库结构

```text
codex-proxy/
├── apps/
│   └── desktop/            # Electron 主进程、preload 与 React 渲染层桌面应用
├── packages/
│   └── contracts/          # @codex-proxy/contracts 共享 IPC 契约、类型与 Zod 校验
├── .changeset/             # Changesets 版本与变更日志配置
├── .github/workflows/      # CI 检查与自动化发布流水线
├── images/                 # README 界面预览图
├── pnpm-workspace.yaml     # Workspace 与严格 catalog 依赖版本管理
└── turbo.json              # Turborepo 任务编排
```

第三方依赖版本统一在 `pnpm-workspace.yaml` 的 `catalog` 中维护（开启 `catalogMode: strict`），各子包统一通过 `catalog:` 声明依赖。

## 本地开发

环境要求：

- Node.js `>= 22.13.0`（推荐使用 Node.js 24）
- `pnpm@12.21.0`

安装依赖并启动开发环境：

```sh
pnpm install
pnpm dev
```

常用命令：

```sh
pnpm format:check   # 检查代码格式（oxfmt）
pnpm lint           # 运行代码检查与废弃 API 检查（oxlint）
pnpm typecheck      # 运行全量 TypeScript 类型检查与路由生成
pnpm test           # 运行桌面端主进程单元测试
pnpm build          # 构建 @codex-proxy/contracts 与桌面端产物
pnpm start          # 预览已构建的桌面端应用
pnpm build:win      # 在 Windows 上打包 x64 NSIS 安装包（输出至 apps/desktop/dist/）
```

## 版本管理与自动化发布

仓库采用 **Changesets + GitHub Actions + npm Trusted Publishing (OIDC)** 的一体化发布流程，`@codex-proxy/desktop` 与 `@codex-proxy/contracts` 处于同一个 `fixed` 版本组中，版本号保持同步递增。

### 日常发版流程

1. 在功能分支完成开发后，运行以下命令创建变更说明文件：

   ```sh
   pnpm changeset
   ```

2. 按提示选择受影响的包、语义化版本级别（`patch` / `minor` / `major`）并填写中文或英文变更说明，将生成的 `.changeset/*.md` 文件随 PR 一并提交。
3. PR 合并到 `main` 后，[Release Workflow](./.github/workflows/release.yml) 会自动创建或更新「`chore(release): 发布新版本`」PR，统一更新版本号与 `CHANGELOG.md`。
4. 检查无误后合并该发布 PR，GitHub Actions 会自动：
   - 构建并发布 `@codex-proxy/contracts` 到 npm（带 Provenance 溯源证明，无需长期 `NPM_TOKEN`）；
   - 在 Windows Runner 上打包 `codex-proxy-<version>-setup.exe`；
   - 自动创建 `v<version>` Tag 与包含变更日志的 GitHub Release，并上传 Windows 安装包。

### 首次配置 npm Trusted Publishing（仅需一次）

在首次走 GitHub Actions 自动发版前，需要完成以下一次性初始化：

1. **开启 GitHub Actions 创建 PR 权限**：在 GitHub 仓库的 `Settings → Actions → General → Workflow permissions` 中勾选 **Allow GitHub Actions to create and approve pull requests**。
2. **首次手动发布初始包**：npm 要求目标包已存在后才能绑定 Trusted Publisher。在本地登录 npm 账号后，执行一次发布：

   ```sh
   npm login
   pnpm --filter @codex-proxy/contracts publish --access public
   ```

3. **在 npmjs 绑定 Trusted Publisher**：打开 `https://www.npmjs.com/package/@codex-proxy/contracts/access`，在 **Trusted Publisher** 中选择 **GitHub Actions** 并填写：
   - **Organization or user**：`bingwu-devkit`
   - **Repository**：`codex-proxy`
   - **Workflow filename**：`release.yml`
   - **Environment name**：留空

完成以上 3 步后，后续所有发版都无需配置 `NPM_TOKEN` 或 PAT，合并发布 PR 即可全自动完成 npm 与 GitHub Release 双端发布。

## 许可证

[MIT](./LICENSE)
