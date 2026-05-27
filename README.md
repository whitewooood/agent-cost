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
agent-cost report .agent-cost/runs/latest
```

## MVP Scope

- Wrap an agent command and collect a run trace.
- Capture process duration, command output, tool-like log events, file reads,
  git diff size, and provider token/cost metadata when available.
- Normalize traces into one local JSONL event format.
- Generate a local HTML report with:
  - token and cost timeline
  - top repeated context sources
  - expensive tool phases
  - retry and loop detection
  - before/after git diff summary
  - concrete optimization suggestions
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
node dist/cli.js run -- node -e "console.log('hello from agent-cost')"
node dist/cli.js report
```

Generated runs are stored under `.agent-cost/runs/` and are ignored by git.
