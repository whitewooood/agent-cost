# Agent Cost Profiler Architecture

## 1. Positioning

Agent Cost Profiler is not another coding agent. It is an observability layer for
coding agents.

The core promise:

> Record one agent task, explain where the tokens and time went, and suggest what
> to change before the next run.

The product should stay local-first because the captured data may include source
code, prompts, command output, file paths, environment names, and private issue
text.

## 2. Target Users

- Individual developers using Codex, Claude Code, Cursor, OpenCode, or custom
  agent CLIs.
- Open-source maintainers who want cheaper automated issue triage, PR review, or
  test-fixing loops.
- Teams experimenting with agent workflows but lacking cost and behavior
  visibility.

## 3. Design Principles

- Observe first, control later. v0 should not try to be a scheduler or agent
  runtime.
- One command to get value. The first successful experience must be a wrapped
  agent run plus an HTML report.
- Local by default. No network upload unless a user explicitly opts in.
- Adapter-based ingestion. Each agent emits different logs, so normalize early
  into a stable event schema.
- Useful with partial data. If exact token usage is unavailable, still report
  time, repeated context, file churn, diff size, and output volume.
- Evidence over vibes. Every recommendation should link back to concrete trace
  events.

## 4. System Overview

```mermaid
flowchart LR
  User["Developer"] --> CLI["agent-cost CLI"]
  CLI --> Runner["Command Runner"]
  Runner --> Agent["Wrapped Agent CLI"]
  Runner --> Capture["I/O + Process Capture"]
  Capture --> Adapters["Agent Log Adapters"]
  Adapters --> Events["Normalized JSONL Events"]
  Events --> Analyzer["Analysis Engine"]
  Analyzer --> Reports["HTML / Markdown / JSON Reports"]
  Analyzer --> Rules["Optimization Rules"]
  Reports --> User
```

## 5. Component Boundaries

### 5.1 CLI

Responsibilities:

- Parse commands and config.
- Start wrapped agent processes.
- Locate run directories.
- Trigger analysis and report rendering.

Initial commands:

```bash
agent-cost run -- <agent command>
agent-cost run --adapter <id> -- <agent command>
agent-cost report [--share-safe] [run-id]
agent-cost compare <baseline-run> <candidate-run>
agent-cost adapters
agent-cost import codex-session <jsonl-path>
agent-cost codex sessions [--dir <path>] [--cwd <text>] [--since <date|duration>] [--limit <n>] [--json]
agent-cost codex preview [--dir <path>] [--json] <jsonl-path-or-session-id>
agent-cost codex import [--dir <path>] <jsonl-path-or-session-id>
agent-cost doctor
agent-cost doctor --adapters
agent-cost clean
```

Later commands:

```bash
agent-cost github-comment <run-id>
agent-cost rules test
```

### 5.2 Command Runner

Responsibilities:

- Execute the target agent command as a child process.
- Tee stdout and stderr to terminal and trace files.
- Record wall-clock duration, exit code, cwd, command, git SHA, and environment
  allowlist.
- Optionally snapshot git status before and after the run.

The runner should avoid shell-specific assumptions. It should accept command
arrays internally even if the CLI UX supports `-- <command>`.

### 5.3 Capture Layer

Responsibilities:

- Store raw stdout and stderr.
- Parse known provider usage blocks when present.
- Track output volume over time.
- Record chunk-level stdout/stderr offsets so reports can show a run timeline
  and long silent periods.
- Track file and git activity when available.

Capture modes:

- `stdio`: default, portable, low privilege.
- `fs-watch`: optional file change watcher for repo-local file events.
- `shell-history`: optional parser for agent logs that include command/tool
  calls.
- `proxy`: future mode for OpenAI/Anthropic-compatible API traffic when the user
  chooses to route requests through a local endpoint.

### 5.4 Agent Adapters

Adapters convert raw logs into normalized events.

Initial adapter strategy:

- `generic`: works for any command by capturing process, output, git diff, and
  heuristics.
- `codex`: experimental foundation. It can be selected manually and reports
  capabilities, but automatic Codex archive linking is deferred until the
  session association is reliable.
- `claude-code`: parse transcript and usage summaries where available.
- `opencode`: parse structured logs if configured.

Adapters must be optional. A failed adapter should never fail the entire run; it
should emit a warning and fall back to generic analysis.

Adapter capability reporting is part of the user interface. Each adapter reports
whether a signal is exact, estimated, planned, or not supported. This prevents
the report from implying exact model or tool telemetry when only generic process
capture is available.

### 5.5 Event Store

Use append-only JSONL for v0. It is easy to inspect, stream, diff, and upload to
issues if needed.

Run directory:

```text
.agent-cost/
  runs/
    2026-05-27T21-00-00Z-fix-test/
      manifest.json
      events.jsonl
      stdout.log
      stderr.log
      git-before.txt
      git-after.txt
      diff.patch
      report.html
      report.json
```

### 5.6 Analysis Engine

Responsibilities:

- Aggregate token, cost, tool, output, file, and diff metrics.
- Detect repeated context reads.
- Detect likely loops and retries.
- Segment the run into phases.
- Attach recommendations with evidence.

Core metrics:

- total duration
- exit code
- estimated input tokens
- estimated output tokens
- known provider cost
- output bytes
- changed files
- diff lines added/deleted
- repeated file mentions
- repeated command/tool calls
- longest inactive period
- most expensive phase

### 5.7 Report Renderer

v0 should generate static HTML, Markdown, and JSON.

The HTML report should be the default shareable artifact:

- Summary scorecard.
- Timeline.
- Estimated output token breakdown.
- Top waste patterns.
- Repeated context table.
- Tool call table.
- File-level git diff summary.
- Recommendations.
- Raw event explorer.

Markdown is useful for GitHub comments. JSON is useful for CI and future
integrations.

Share-safe reports redact local paths, command arguments, output previews, file
paths, and evidence strings while preserving aggregate metrics.

Imported Codex sessions use the same report pipeline as wrapped command runs.
The importer writes a normal run directory with `manifest.json`, `events.jsonl`,
`report.json`, and `report.html`.

Codex session discovery is a local pre-import layer. It scans archived session
JSONL files, summarizes safe metadata and aggregate telemetry, and resolves a
unique session id to a JSONL path before calling the same importer.

## 6. Normalized Event Schema

Each event is one JSON object per line.

```json
{
  "schemaVersion": 1,
  "runId": "2026-05-27T21-00-00Z-fix-test",
  "ts": "2026-05-27T21:00:02.120Z",
  "source": "codex",
  "type": "tool_call",
  "phase": "explore",
  "data": {
    "tool": "shell",
    "command": "rg failing_test",
    "durationMs": 812,
    "exitCode": 0
  }
}
```

Event types:

- `run_started`
- `run_finished`
- `stdout`
- `stderr`
- `tool_call`
- `tool_result`
- `model_usage`
- `file_observed`
- `file_changed`
- `git_snapshot`
- `phase_started`
- `phase_finished`
- `warning`

Normalized tool-call event:

```json
{
  "type": "tool_call",
  "data": {
    "tool": "shell",
    "command": "npm test",
    "durationMs": 1204,
    "exitCode": 0
  }
}
```

Usage event:

```json
{
  "type": "model_usage",
  "data": {
    "provider": "openai",
    "model": "gpt-5-codex",
    "inputTokens": 120000,
    "outputTokens": 9000,
    "cacheReadTokens": 40000,
    "cacheWriteTokens": 6000,
    "estimatedUsd": 0.84
  }
}
```

Stdout/stderr events include timeline data:

```json
{
  "type": "stdout",
  "data": {
    "stream": "stdout",
    "chunkIndex": 3,
    "offsetMs": 1240,
    "bytes": 812,
    "preview": "redacted terminal output preview"
  }
}
```

## 7. Recommendation Rules

Rules should be simple and explainable in v0.

Examples:

- If the same large file appears in context 3 or more times, recommend adding a
  focused project map or an agent instruction that points to the relevant module.
- If output volume is high but diff is tiny, recommend stricter task prompts or a
  smaller model for exploration.
- If many commands fail before success, recommend adding setup commands to
  project instructions.
- If test commands are repeatedly rerun without file changes, flag a possible
  agent loop.
- If a run spends most time reading docs and no code changes occur, classify the
  task as research-heavy.

Each recommendation should include:

- `id`
- severity
- short title
- evidence event IDs
- explanation
- suggested fix

## 8. Storage And Privacy

Default behavior:

- Store traces under `.agent-cost/runs`.
- Do not upload data.
- Redact common secrets from logs before report rendering.
- Save raw logs locally but mark them as sensitive in report metadata.

Config example:

```toml
[privacy]
redact_env = true
redact_secrets = true
store_raw_logs = true

[git]
capture_diff = true
capture_untracked = false

[report]
format = ["html", "json"]
```

Secret redaction should cover:

- common API key formats
- `Authorization` headers
- `.env` style assignments
- GitHub, OpenAI, Anthropic, Google, AWS, Cloudflare, Supabase, Stripe keys

## 9. Package Layout

Recommended package layout once the first CLI loop is proven:

```text
.
  apps/
    cli/
  packages/
    core/
    adapters/
    analyzer/
    reporter/
    redaction/
  docs/
  examples/
```

The current MVP starts as a single TypeScript CLI package so the first runnable
loop stays small. Split into this package layout when adapters and reporters
begin to grow.

Suggested implementation:

- TypeScript for v0 speed and ecosystem fit.
- Node.js CLI distributed through GitHub source and release tarballs first.
- Keep npm registry publication optional until distribution becomes the main
  growth bottleneck.
- Keep core modules runtime-light and avoid framework lock-in.
- Consider a Rust sidecar only after v0 if process capture or single-binary
  distribution becomes important.

## 10. MVP Milestones

### Milestone 0: Project Skeleton

- CLI package.
- Config loader.
- Run directory creation.
- Generic process wrapper.
- JSONL event writer.

### Milestone 1: Useful Generic Report

- Capture stdout/stderr.
- Capture git before/after/diff.
- Generate static HTML and JSON summary.
- Estimate tokens from text when exact usage is unavailable.
- Show top waste patterns, chunk timeline, long silence, repeated output, and
  file-level diff metrics.
- Generate share-safe reports for screenshots and public issues.

### Milestone 1.5: Run Compare

- Add `agent-cost compare <baseline-run> <candidate-run>`.
- Generate `compare.json` and `compare.html`.
- Show output, estimated token, duration, diff, repeated-pattern, and
  waste-pattern deltas.

### Milestone 2: First Real Adapter

- Add Codex or Claude Code adapter.
- Parse structured or semi-structured usage data.
- Add timeline and phase segmentation.

### Milestone 3: Star-Worthy Demo

- Record a real expensive agent task.
- Publish before/after report screenshots.
- Add GitHub Action that comments on agent-generated PRs.
- Add `agent-cost compare` to show savings after instructions/config changes.

## 11. Open-Source Packaging Strategy

The repo should be easy to star from the README alone.

README assets to prepare:

- One animated GIF: run command to report opening.
- One screenshot: token/cost timeline.
- One screenshot: "top waste patterns" table.
- One copyable example: "this 20-line fix spent 1.8M tokens; here is why."

Suggested tagline:

> See where your coding agent spent the money.

Suggested topics:

- `ai-agents`
- `coding-agent`
- `developer-tools`
- `llm-observability`
- `token-cost`
- `codex`
- `claude-code`
- `mcp`

## 12. Risks

- Agent tools may not expose exact token usage. Mitigation: report exact metrics
  when available and estimated metrics otherwise.
- Log formats will change. Mitigation: adapters are best-effort and versioned.
- Reports can leak source code. Mitigation: local-first storage, redaction, and
  share-safe report mode.
- Too much data can overwhelm users. Mitigation: default report starts with 3 to
  5 concrete findings, with raw traces hidden behind details.

## 13. First Build Recommendation

Build the generic wrapper and HTML report first. It creates immediate value even
before deep agent integrations exist.

The first public release should support:

```bash
npm install
npm run build
node dist/cli.js run -- codex "fix the failing test"
node dist/cli.js report
```

If that flow produces a compelling screenshot, the project has enough shape to
start attracting stars.
