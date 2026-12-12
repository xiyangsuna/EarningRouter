# Changelog

## Unreleased
- 新增健康检查 `GET /api/health`（服务/来源状态计数，不含条目内容与个人数据）。
- 收藏导入/导出 JSON（仅机会 id，导入逐条校验；换浏览器/备份不再丢收藏）。
- 防骗清单（`src/safety.ts`）：开始指南与每条机会详情展示入职付费、押金、代收转账、保证收益等红旗。
- 新增零依赖启动自检 `npm run check` 与一条命令 `npm run demo`（自检后启动开发模式）；缺依赖时给出明确下一步而非堆栈。
- 新增 GitHub Actions CI（Node 22：`npm ci` + 测试 + 构建）、CONTRIBUTING、`.env.example`；提交 `package-lock.json` 锁定依赖。
- 测试由 8 增至 11（收藏导入导出、防骗清单、健康检查载荷）。
