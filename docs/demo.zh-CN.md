# Demo 指南

这个指南只使用仓库内置的合成 Codex archived-session fixture，不会读取你的真实
`~/.codex` 数据。

## 1. 构建 CLI

```bash
npm install
npm run build
```

开发时也可以直接使用源码入口：

```bash
npm run dev -- codex sessions --dir examples/fixtures/codex-archives
```

## 2. 生成公开 Demo 资产

重新生成 README 截图和公开 demo 报告：

```bash
npm run demo:assets
```

它会写入：

- `docs/assets/demo/agent-cost-report.png`
- `docs/assets/demo/agent-cost-report.share.html`
- `docs/assets/demo/agent-cost-report.share.json`
- `docs/assets/demo/agent-cost-compare.png`
- `docs/assets/demo/agent-cost-compare.html`
- `docs/assets/demo/agent-cost-compare.json`
- `docs/assets/demo/terminal.txt`

脚本会在临时目录运行 fixture 流程，只把 share-safe 或已脱敏的资产复制到
`docs/assets/demo/`，最后删除临时 `.agent-cost` 工作区。

截图步骤会使用 `npx playwright`；第一次运行可能会下载 Playwright CLI 或浏览器运行时。

## 3. 列出 Demo Codex Sessions

```bash
node dist/cli.js codex sessions --dir examples/fixtures/codex-archives
```

预期会看到：

- `launch-baseline`：重复失败的 `npm test`、较低 cache ratio、较高 token 使用。
- `launch-improved`：先运行 setup 命令、测试通过、较低 token 使用。

机器可读输出：

```bash
node dist/cli.js codex sessions --dir examples/fixtures/codex-archives --json
```

## 4. 导入前预览

```bash
node dist/cli.js codex preview --dir examples/fixtures/codex-archives launch-baseline
```

Preview 会展示 session id、cwd、token 摘要、命令数量、失败命令数量、是否可导入和 top commands。

## 5. 导入并生成报告

```bash
node dist/cli.js codex import --dir examples/fixtures/codex-archives launch-baseline
BASELINE_RUN=$(node -e 'console.log(require("./.agent-cost/latest.json").runId)')

node dist/cli.js report --share-safe "$BASELINE_RUN"
```

完整报告会写入 `.agent-cost/runs/<run-id>/report.html`。Share-safe 报告会隐藏本机路径、命令文本、输出预览、source path、文件路径和证据文本。

## 6. 对比 Baseline 和 Improved Sessions

```bash
node dist/cli.js codex import --dir examples/fixtures/codex-archives launch-improved
IMPROVED_RUN=$(node -e 'console.log(require("./.agent-cost/latest.json").runId)')

node dist/cli.js compare "$BASELINE_RUN" "$IMPROVED_RUN"
```

对比报告会写入 `.agent-cost/compares/<compare-id>/`，并展示这些变化：

- total model tokens
- input 和 cached input tokens
- cache ratio
- failed tool calls
- command count
- 通用 output 和 waste-pattern 指标

## 7. 使用真实本地 Codex Archives

当你要检查自己的本地 Codex archive：

```bash
node dist/cli.js run --adapter codex -- codex "fix the failing test"
node dist/cli.js report --share-safe

node dist/cli.js codex sessions --limit 10
node dist/cli.js codex preview <session-id>
node dist/cli.js codex import <session-id>
```

`codex` adapter 会在被包装的 Codex 进程结束后尝试自动关联高置信度 archived
session。如果没有匹配、匹配较弱或存在歧义，报告会记录 warning，手动
`codex sessions` / `codex preview` / `codex import` 路径仍然可用。

默认情况下，discovery 和 auto-linking 只扫描 `~/.codex/archived_sessions`。它们
不会读取 `~/.codex/auth.json`、Codex logs 或其他配置文件。
