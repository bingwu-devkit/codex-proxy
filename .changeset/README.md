# Changesets

本仓库使用 [Changesets](https://github.com/changesets/changesets) 管理版本与变更日志。

- `@codex-proxy/desktop` 与 `@codex-proxy/contracts` 配置在同一个 `fixed` 版本组中，版本号保持同步递增。
- 需要发版时运行 `pnpm changeset`，选择变更级别并填写说明，然后随功能 PR 一同提交。
- PR 合入 `main` 后，GitHub Actions 会自动创建或更新 `Version Packages` PR；合并该 PR 后将自动发布 `@codex-proxy/contracts` 到 npm，并构建桌面端安装包发布至 GitHub Release。
