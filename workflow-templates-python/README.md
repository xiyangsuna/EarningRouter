# Python 迁移工作流（待补加，未生效）

本目录是 v0.6 Python 迁移准备的新版工作流文件，**尚未生效**：
连接器无 workflows 写权限，需仓库所有者在 GitHub 网页端把内容补加到
`.github/workflows/update-site.yml` 与 `.github/workflows/ci.yml`。

- `update-site.yml`：每小时数据生成改跑 `python -m earningrouter build-data`，
  前端构建仍用 Node/Vite；基于本地副本的旧版改写，若远程步骤已不同请先对账。
- `ci.yml`：在原 Node 测试 job 之外新增 Python 单测 job。

切换前双跑对比已验证 Python 与 Node 输出一致（见 CHANGELOG 0.6.0）。
回退方法：把 update-site.yml 的采集步骤改回 `node scripts/build-data.mjs` 即可，
数据文件格式未变，Node 后端代码保留在 `server/` 与 `scripts/`。
