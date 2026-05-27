# 贡献指南

感谢你考虑参与贡献。Agent Cost Profiler 还处在早期阶段，目前最有价值的贡献是具体 fixture、adapter 调研和可复现报告。

## 开发环境

```bash
npm install
npm run build
npm test
```

提交 pull request 前请先跑完整本地检查：

```bash
npm run check
npm pack --dry-run
```

## Demo Fixture

在读取真实本地 agent archives 之前，优先使用公开 fixture：

```bash
node dist/cli.js codex sessions --dir examples/fixtures/codex-archives
node dist/cli.js codex preview --dir examples/fixtures/codex-archives launch-baseline
```

## 贡献规则

- 默认所有 telemetry 都留在本地。
- 不要加入依赖真实 `~/.codex` 目录的测试或 fixture。
- 不要提交私有日志、prompt、API key、本机路径或真实 archived sessions。
- 除非明确是 breaking change，否则保持现有 CLI 行为兼容。
- 用户可见工作流变更需要同步更新 `README.md` 和 `README.zh-CN.md`。
- adapter 和 importer 行为优先使用 fixture-based tests 覆盖。

## 适合贡献的方向

- 新 agent adapter 和 transcript importer。
- 用小型可复现 fixture 改进 waste-pattern 检测。
- 在保持 share-safe 脱敏的前提下改进报告 UX。
- 补充真实 agent-cost 调试工作流文档。
