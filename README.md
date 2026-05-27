# Agent Cost Profiler

[English](README.md) | [简体中文](README.zh-CN.md)

Agent Cost Profiler is a local-first cost and behavior profiler for AI coding
agents. It shows where an agent spent tokens, time, tool calls, retries, and
context budget during a coding task.

The first target is developers who use tools such as Codex, Claude Code, Cursor,
OpenCode, GitHub Copilot CLI, or custom agent runners and want a concrete answer
to one question:

> Why did this small task spend so much context and money?

## Product Thesis

AI coding agents are becoming normal development infrastructure, but their cost
profile is still opaque. Developers can see the final diff, but not the waste
pattern that produced it: repeated file reads, huge prompts, low-value tool
calls, failed loops, duplicated context, and model switches.

This project should make that visible in one command:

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

## MVP Scope

- Wrap an agent command and collect a run trace.
- Capture process duration, command output, tool-like log events, file reads,
  git diff size, and provider token/cost metadata when available.
- Normalize traces into one local JSONL event format.
- Generate a local HTML report with:
  - timestamped stdout/stderr timeline
  - top waste patterns
  - file-level git diff summary
  - retry and loop detection
  - concrete optimization suggestions
- Compare two runs to show whether changes reduced output, estimated tokens,
  waste patterns, or time.
- Generate a share-safe report that redacts local paths, command arguments, log
  previews, file paths, and evidence strings.
- Select adapters explicitly with `--adapter <id>` and inspect adapter
  capabilities with `agent-cost adapters`.
- Import Codex archived session JSONL explicitly with
  `agent-cost import codex-session <jsonl-path>` to turn Codex token/tool
  telemetry into a normal agent-cost report.
- Discover local Codex archived sessions with `agent-cost codex sessions`,
  preview a session before importing it, and import by session id when the id is
  unique in the scanned archive directory.
- For imported Codex sessions, show a token summary, cache ratio, context-window
  usage, last-turn token metrics, merged tool calls by call id, and Codex waste
  patterns such as failed commands, repeated commands, low cache ratio, and high
  tool output.
- Keep all source code, prompts, and traces local by default.

## Non-Goals For v0

- A hosted SaaS dashboard.
- Deep integration with every agent runtime.
- Perfect token accounting for closed tools that do not expose usage metadata.
- Blocking or controlling agent behavior. v0 observes and reports.

## Architecture

See [docs/architecture.md](docs/architecture.md).

## Documentation Languages

Project-facing documentation should be maintained in English and Simplified
Chinese. See [docs/i18n.md](docs/i18n.md) for the documentation language policy.

## Development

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

Generated runs are stored under `.agent-cost/runs/`; generated comparisons are
stored under `.agent-cost/compares/`. Both are ignored by git.

## Example Fixture

```bash
node dist/cli.js run -- node examples/noisy-agent-run.js
node dist/cli.js report
```

The example intentionally repeats a diagnostic line and writes
`example-output.txt`, so the report has a visible waste pattern to show.

## Adapters

MVP 2 includes an adapter foundation:

- `generic`: stable default adapter for any command.
- `codex`: experimental adapter foundation. It can be selected manually, but it
  still captures the wrapped process through generic telemetry until reliable
  run-to-session linking is implemented.

See [docs/codex-telemetry.md](docs/codex-telemetry.md) for the current local
Codex telemetry findings.

## Codex Session Import

```bash
agent-cost codex sessions
agent-cost codex sessions --cwd /path/to/project --since 7d --limit 20
agent-cost codex sessions --json
agent-cost codex preview <session-id>
agent-cost codex import <session-id>
agent-cost import codex-session ~/.codex/archived_sessions/session.jsonl
```

`agent-cost codex sessions` scans `~/.codex/archived_sessions` by default. Use
`--dir <path>` for synthetic fixtures or alternate Codex archive locations. The
scanner reads only archived session JSONL files from that directory; it does not
read Codex auth files or other sensitive configuration.

The compatibility import command is still available:
`agent-cost import codex-session <jsonl-path>`. The newer
`agent-cost codex import <session-id-or-path>` resolves unique session ids from
the scan directory, then uses the same importer.

Imported sessions produce normal `report.json` and `report.html` files with
model usage, token summary, cache/context metrics, and merged tool-call tables.
`agent-cost compare` also shows token, cache-ratio, failed-tool, and
command-count deltas when the compared runs include Codex telemetry.
