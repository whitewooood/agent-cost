# Agent Cost Profiler

[English](README.md) | [简体中文](README.zh-CN.md)

[![CI](https://github.com/whitewooood/agent-cost/actions/workflows/ci.yml/badge.svg)](https://github.com/whitewooood/agent-cost/actions/workflows/ci.yml)
[![GitHub release](https://img.shields.io/github/v/release/whitewooood/agent-cost?include_prereleases)](https://github.com/whitewooood/agent-cost/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

**看清你的 coding agent 把钱花在了哪里。**

Agent Cost Profiler 是一个本地优先的 AI 编程代理 token、context 和 tool-call
分析工具。它回答一个很具体、也很昂贵的问题：

> 为什么一个很小的任务，会消耗这么多上下文、时间和钱？

它可以包装 agent 命令、导入 Codex archived sessions，并把嘈杂的本地 telemetry 转成可检查的 HTML/JSON 报告，帮助你调整 prompt、项目指令和工作流。

![Agent Cost share-safe report screenshot](docs/assets/demo/agent-cost-report.png)

## 60 秒试用 Demo

```bash
npm install
npm run demo:assets
```

然后打开：

- [docs/assets/demo/agent-cost-report.share.html](docs/assets/demo/agent-cost-report.share.html)
- [docs/assets/demo/agent-cost-compare.html](docs/assets/demo/agent-cost-compare.html)

公开 demo 只使用仓库内置的合成 Codex archived-session fixture，不会读取你的真实
`~/.codex` 数据。

![Agent Cost compare screenshot](docs/assets/demo/agent-cost-compare.png)

完整手动命令和资产生成说明见 [docs/demo.zh-CN.md](docs/demo.zh-CN.md)。

## 安装

从 GitHub 源码使用：

```bash
git clone https://github.com/whitewooood/agent-cost.git
cd agent-cost
npm install
npm run build
npm link
agent-cost doctor
```

不做全局 link 时：

```bash
node dist/cli.js doctor
node dist/cli.js run -- npm test
node dist/cli.js report
```

GitHub release tarball 也可以本地安装：

```bash
npm install -g ./whitewoood-agent-cost-0.1.0.tgz
agent-cost doctor
```

## 它能看到什么

- 包装任意 agent 或命令并采集一次运行 trace。
- 在包装 Codex run 后，自动关联高置信度的本地 Codex archived session。
- 当自动关联不够确定时，仍然可以手动导入并检查本地 Codex archived sessions。
- 展示 token usage、cache ratio、context-window 使用率、last-turn 指标、tool calls、失败命令、重复命令、输出体积和 git diff 大小。
- 生成本地 `report.html`、`report.json`、share-safe 报告和 before/after compare 报告。
- 支持 `agent-cost compare <baseline-run> <candidate-run>`，对比两次 run 的输出体积、估算 token、耗时、diff 和浪费模式变化。
- 支持 `agent-cost report --share-safe`，隐藏本机路径、命令参数、日志预览、文件路径和证据文本。
- 默认所有数据只保存在本地。

## 常用命令

```bash
agent-cost run -- codex "fix the failing test"
agent-cost run --adapter codex -- codex "fix the failing test"
agent-cost run --adapter codex --codex-archive-dir fixtures/codex -- codex "fix the failing test"
agent-cost report
agent-cost report --share-safe
agent-cost compare <baseline-run> <candidate-run>
agent-cost adapters
agent-cost codex sessions --limit 10
agent-cost codex preview <session-id>
agent-cost codex import <session-id>
agent-cost import codex-session <jsonl-path>
```

## Codex Auto-Link

选择 `codex` adapter 后，Agent Cost 会在被包装的进程结束后扫描本地 archived
sessions。只有当时间窗口、cwd、可导入性和 Codex telemetry 信号形成高置信度匹配时，
它才会自动关联。若没有匹配、匹配较弱或存在歧义，run 会记录 warning，并保留
`agent-cost codex sessions`、`agent-cost codex preview`、`agent-cost codex
import` 的手动检查路径。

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

node dist/cli.js codex sessions --dir examples/fixtures/codex-archives
node dist/cli.js codex preview --dir examples/fixtures/codex-archives launch-baseline
```

这个示例会故意重复输出一行诊断信息，并写入 `example-output.txt`，方便报告展示 waste patterns。Codex fixture 是合成数据，可以安全用于截图、文档和测试。

## Adapters

当前 adapters：

- `generic`：稳定的默认 adapter，适用于任意命令。
- `codex`：实验性 adapter。它会捕获被包装进程，并尝试把本地 Codex archived
  session 的 token 和 tool telemetry 高置信度自动关联进当前 run。

Codex telemetry 和 auto-linking 细节见 [docs/codex-telemetry.zh-CN.md](docs/codex-telemetry.zh-CN.md)。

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
