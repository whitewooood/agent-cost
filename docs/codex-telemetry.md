# Codex Telemetry Research

This note records what MVP 2 can verify from the current machine. It is evidence
for the `codex` adapter status, not a promise that every Codex installation uses
the same format.

## Local Files Observed

- `~/.codex/archived_sessions/*.jsonl`
- `~/.codex/log/codex-tui.log`

Sensitive files such as `~/.codex/auth.json` were intentionally not inspected.

## Archived Session JSONL

Local archived sessions use JSONL records with this top-level shape:

```json
{
  "timestamp": "2026-05-06T05:08:44.388Z",
  "type": "event_msg",
  "payload": {}
}
```

Observed record types include:

- `session_meta`
- `turn_context`
- `event_msg`
- `response_item`

Useful stable-looking signals:

- `event_msg.payload.type = "token_count"` includes total and last token usage,
  cached input tokens, reasoning output tokens, context window, and rate-limit
  metadata.
- `event_msg.payload.type = "exec_command_end"` includes command, cwd, parsed
  command metadata, stdout, stderr, aggregated output, exit code, duration, and
  process id.
- `response_item.payload.type = "function_call"` includes tool/function call
  name and JSON arguments.
- `response_item.payload.type = "function_call_output"` includes tool output.

## TUI Log

`~/.codex/log/codex-tui.log` contains human-oriented log lines such as:

```text
INFO ToolCall: shell_command {"command":"ls","workdir":"/path/to/project"}
```

This can help diagnose tool calls, but it is not as structured or scoped as the
archived session JSONL.

## MVP 2 Decision

MVP 2 exposes a `codex` adapter as an experimental adapter foundation, but it
does not automatically import Codex archived telemetry into a wrapped run.

Reason:

- Archived sessions contain useful token and tool telemetry.
- The current local evidence does not prove a stable way to map a just-wrapped
  `codex` process to the exact archived session file in real time.
- Incorrect auto-linking would be worse than clearly labeling the data as
  generic process telemetry.

Current behavior:

- `agent-cost run --adapter codex -- codex ...` records the selected adapter and
  emits a warning explaining that Codex archive telemetry is not auto-linked.
- `agent-cost adapters` reports Codex capabilities as planned when local archives
  are present.

Next implementation step:

- Add an explicit transcript import command, for example
  `agent-cost import codex-session <path-to-jsonl>`, before attempting automatic
  live Codex run linking.

