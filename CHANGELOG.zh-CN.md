# 更新日志

Agent Cost Profiler 的重要变化会记录在这里。

在 1.0 之前，CLI 还会继续演进，所以这里采用务实的预发布更新日志格式。

## 未发布

- 暂无未发布变更。

## 0.2.0 - 2026-05-28

### Added

- 新增 Codex live run auto-linking：`agent-cost run --adapter codex -- codex ...`
  会在被包装进程结束后，尝试把高置信度的本地 Codex archived session 关联进同一个
  run。
- 新增保守的 Codex session 匹配逻辑，按 timestamp proximity、cwd、Codex 信号、
  importability、token telemetry 和 tool telemetry 区分 `exact`、`high`、
  `medium`、`low`、`ambiguous` 和 `none`。
- 当 Codex archive 没有匹配、匹配较弱或存在歧义时，会记录 warning，并提示使用
  `agent-cost codex sessions`、`agent-cost codex preview` 和
  `agent-cost codex import` 手动检查。
- 新增 `--codex-archive-dir <path>`，用于 fixture 测试和自定义 archive 目录的 live
  Codex auto-linking。
- 新增简体中文 Codex telemetry 与 auto-linking 文档。

### Changed

- Codex adapter capability 从 planned telemetry 更新为高置信度 estimated archive
  telemetry。
- 更新 README 公开 demo 资产和 release 文档，使其反映 auto-linking 工作流。
- 复用显式 Codex session importer 来处理 auto-linked telemetry，保证手动导入和 live
  run 关联产出同一套 normalized report data。

## 0.1.0 - 2026-05-27

### Added

- 支持 `agent-cost run -- <command>` 包装任意命令，并生成本地 run 目录。
- 支持本地 HTML 和 JSON 报告，包括 stdout/stderr 时间线、diff 摘要、waste
  patterns、建议和 share-safe 脱敏。
- 支持 `agent-cost compare <baseline-run> <candidate-run>` 对比两次运行。
- 支持 adapter 能力展示，当前包括 `generic` 和实验性的 `codex` adapter。
- 支持显式导入 Codex archived session：
  `agent-cost import codex-session <jsonl-path>`。
- 对导入的 Codex session 提供更完整的报告能力：token 摘要、cache ratio、
  context-window 使用率、last-turn 指标、合并后的工具调用和 Codex 专属 waste
  patterns。
- 支持 Codex session discovery 工作流：
  `agent-cost codex sessions`、`agent-cost codex preview` 和
  `agent-cost codex import`。
- 加入合成 Codex fixtures 和 demo 文档，方便公开复现。

### Notes

- 目前不会自动把实时 Codex run 关联到 archive 文件。Codex session 分析仍然是显式、本地的导入流程。
