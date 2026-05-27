# Agent Cost Profiler

[English](README.md) | [简体中文](README.zh-CN.md)

Agent Cost Profiler 是一个本地优先的 AI 编程代理成本与行为分析工具。它用来回答一个很具体的问题：

> 为什么一个很小的任务，会消耗这么多上下文、时间和钱？

## 产品判断

AI 编程代理正在变成开发基础设施，但它们的成本结构仍然不透明。开发者通常只能看到最终 diff，却很难看到产生这个 diff 的过程里发生了什么：重复读取文件、巨大上下文、低价值工具调用、失败重试、重复日志、模型切换。

这个项目的第一版目标是用一条命令把这些行为记录下来：

```bash
agent-cost run -- codex "fix the failing test"
agent-cost run --adapter codex -- codex "fix the failing test"
agent-cost report
agent-cost report --share-safe
agent-cost compare <baseline-run> <candidate-run>
agent-cost adapters
agent-cost import codex-session <jsonl-path>
agent-cost codex sessions --limit 10
agent-cost codex preview <session-id>
agent-cost codex import <session-id>
```

## MVP 范围

- 包装任意 agent 或命令并采集一次运行 trace。
- 记录运行时长、退出码、stdout、stderr、事件 JSONL、git 前后状态和 diff。
- 在无法拿到真实 token usage 时，用输出体积估算 token 规模。
- 生成本地 HTML 和 JSON 报告，包括 stdout/stderr 时间线、文件级 diff 统计和 top waste patterns。
- 支持 `agent-cost compare <baseline-run> <candidate-run>`，对比两次 run 的输出体积、估算 token、耗时、diff 和浪费模式变化。
- 支持 `agent-cost report --share-safe`，隐藏本机路径、命令参数、日志预览、文件路径和证据文本。
- 支持 `--adapter <id>` 显式选择 adapter，并通过 `agent-cost adapters` 查看能力。
- 支持 `agent-cost import codex-session <jsonl-path>` 显式导入 Codex archived session，把 token/tool telemetry 转成普通 agent-cost 报告。
- 支持 `agent-cost codex sessions` 发现本地 Codex archived sessions，导入前先 preview，并在 session id 唯一时直接按 id 导入。
- 对导入的 Codex session，报告会展示 token 摘要、cache ratio、context window 使用率、last-turn token 指标、按 call id 合并后的工具调用，以及失败命令、重复命令、低缓存比例、高工具输出等 Codex 专属 waste patterns。
- 给出基于证据的浪费模式建议，例如重复输出、无 diff 大量输出、失败命令、长时间无输出等。
- 默认所有数据只保存在本地。

## v0 非目标

- 不做 SaaS 仪表盘。
- 不一开始深度适配所有 agent。
- 不承诺闭源工具的精确 token 统计。
- 不控制 agent 行为；v0 只观察和报告。

## 架构

见 [docs/architecture.md](docs/architecture.md)。

## 文档语言

面向项目使用者和贡献者的文档应同时维护英文和简体中文。具体规则见 [docs/i18n.md](docs/i18n.md)。

## 开发

```bash
npm install
npm run build
node dist/cli.js doctor
node dist/cli.js adapters
node dist/cli.js run -- node -e "console.log('hello from agent-cost')"
node dist/cli.js run --adapter generic -- node -e "console.log('hello from agent-cost')"
node dist/cli.js report
node dist/cli.js report --share-safe
node dist/cli.js compare <baseline-run> <candidate-run>
node dist/cli.js import codex-session <jsonl-path>
node dist/cli.js codex sessions --limit 10
node dist/cli.js codex preview <session-id>
node dist/cli.js codex import <session-id>
```

运行记录会生成在 `.agent-cost/runs/` 下；对比报告会生成在 `.agent-cost/compares/` 下。两者默认都被 git 忽略。

## 示例 Fixture

```bash
node dist/cli.js run -- node examples/noisy-agent-run.js
node dist/cli.js report
```

这个示例会故意重复输出一行诊断信息，并写入 `example-output.txt`，方便报告展示 waste patterns。

## Adapters

MVP 2 加入了 adapter 基础层：

- `generic`：稳定的默认 adapter，适用于任意命令。
- `codex`：实验性 adapter 基础。现在可以手动选择，但在可靠的 run-to-session 关联完成前，仍然使用 generic telemetry 捕获被包裹进程。

当前 Codex 本机 telemetry 调研见 [docs/codex-telemetry.md](docs/codex-telemetry.md)。

## Codex Session Import

```bash
agent-cost codex sessions
agent-cost codex sessions --cwd /path/to/project --since 7d --limit 20
agent-cost codex sessions --json
agent-cost codex preview <session-id>
agent-cost codex import <session-id>
agent-cost import codex-session ~/.codex/archived_sessions/session.jsonl
```

`agent-cost codex sessions` 默认扫描 `~/.codex/archived_sessions`。如果要测试 fixture 或使用其他 Codex archive 目录，可以传 `--dir <path>`。扫描器只读取该目录下的 archived session JSONL 文件，不会读取 Codex auth 文件或其他敏感配置。

旧命令仍然保留：`agent-cost import codex-session <jsonl-path>`。新的 `agent-cost codex import <session-id-or-path>` 会先在扫描目录里解析唯一的 session id，然后复用同一个 importer。

导入后会生成普通的 `report.json` 和 `report.html`，包含 model usage 和 tool-call 表格。
报告还会把同一个 call id 下的 `function_call`、`exec_command_end`、`function_call_output` 合并成一条工具调用，并展示 token/cache/context 指标。`agent-cost compare` 在两次 run 都有 Codex telemetry 时，会额外展示 token、cache ratio、失败工具调用数和命令数的变化。
