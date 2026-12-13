# 工作流模板（v0.9，待补加到 .github/workflows）

本目录是新版工作流文件，连接器无 workflows 写权限，需在 GitHub 网页端
把内容补加到 `.github/workflows/update-site.yml` 与 `.github/workflows/ci.yml`
后才生效。补加前请先与远程现版对账（远程每小时有自动提交）。

- `update-site.yml`（v0.9）：每小时数据生成跑 `python -m earningrouter build-data`，
  前端构建仍用 Node/Vite。v0.9 新增：
  - RSSHub 自托管 sidecar：Docker 服务 `diygod/rsshub:latest`（端口 1200，
    独立进程，AGPL 不改其代码，盈路只消费 feed）；冷启动等待 30×2s，
    未就绪本轮跳过 RSSHub 路由并保留旧快照。环境变量
    `RSSHUB_BASE_URL=http://localhost:1200` 注入 build-data。
  - 可选内容增强依赖：`pip install -r requirements-optional.txt`
    （youtube-transcript-api + trafilatura），安装失败不阻断，降级为摘要拆解。
  - `GITHUB_TOKEN` 用 Actions 自带 `${{ github.token }}` 注入 GitHub Search
    API（提升限额），不硬编码任何凭据。
  - 超时 25 分钟；失败不提交半成品，线上保留上一版。
- `ci.yml`：Node 测试 job 之外新增 Python 单测 job。

历史：v0.6 Python 迁移双跑对比已验证 Python 与 Node 输出一致
（见 CHANGELOG 0.6.0），线上每小时更新已切 Python。
回退方法：把 update-site.yml 的采集步骤改回 `node scripts/build-data.mjs`
并移除 RSSHub service 即可，数据文件格式未变，Node 后端保留在
`server/` 与 `scripts/`。

- `hot-update.yml`（v0.13）：每10分钟热点推送，cron `*/10 * * * *`，
  只跑 `python -m earningrouter hot` 并提交 `docs/hot.json`，
  与每小时 `update-site.yml` 全量更新分工；Actions cron 可能延迟/跳过，
  失败保留旧热点。需补加到 `.github/workflows/hot-update.yml` 后生效。
