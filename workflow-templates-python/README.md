# 工作流文件指针（已去重）

本目录原是 v0.9 时期的工作流模板暂存区（当时连接器无 workflows 写权限，
需在 GitHub 网页端把内容补加到 `.github/workflows/` 后才生效）。三份模板
（`ci.yml` / `hot-update.yml` / `update-site.yml`）此后已同步进
`.github/workflows/` 并在生产运行，经逐字节比对与模板完全一致后，
模板副本已删除，避免双份维护漂移。

**唯一事实来源：`.github/workflows/`**

- `.github/workflows/ci.yml` — CI：Node 测试、Python 单测、快照门禁
  （snapshot-gate）、静态站 e2e。
- `.github/workflows/update-site.yml` — 每小时全量采集与站点发布，
  发布前跑快照完整性与体积门禁。
- `.github/workflows/hot-update.yml` — 每 10 分钟热点更新，
  提交前校验 `docs/hot.json` 完整性。

修改工作流请直接改 `.github/workflows/` 下的文件，不要在本目录放
yml 副本；CI 的 snapshot-gate job 有去重守卫，发现本目录出现 yml
副本会失败。

说明：README.md 与 CHANGELOG.md 中对 `workflow-templates-python/` 的
旧引用是历史记录（当时模板确实暂存于此），由文档线统一更新措辞；
代码、脚本与测试均不引用本目录（2026-12-14 grep 核验）。
