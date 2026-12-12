# 贡献指南

仓库：https://github.com/xiyangsuna/EarningRouter

## 本地运行与验证（Node.js ≥ 22.5）

```bash
npm install
npm run check     # 零依赖自检：Node 版本/依赖/文件完整性，缺什么说清楚
npm run demo      # 自检通过后启动开发模式，打开 http://127.0.0.1:5186/
npm test          # 数据层 + 可用性测试（离线 fixture，不打真实来源）
npm run build     # 类型检查 + 构建
```

## 数据与安全红线

- 三类数据严格区分：平台变现入口 / 真实招募 / 参考模式；参考与演示数据必须标注，绝不冒充真实订单。
- 不编造收益数字；薪资只展示来源声明并标注非收益保证；每条机会保留风险提示与防骗清单（`src/safety.ts`）。
- 新来源先核验条款与 robots.txt；遇 401/403/429/登录墙标注受限，不绕过验证、限流与 SSRF 防护。
- 不提交密钥、个人数据与本地数据库（`data/`、`.env*` 已忽略）；收藏只存浏览器本地，导出仅含机会 id。
- 改动功能时同步 README、`docs/index.html` 展示页与 CHANGELOG。
