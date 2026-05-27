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

MVP 2 exposed a `codex` adapter as an experimental adapter foundation, but it
did not automatically import Codex archived telemetry into a wrapped run.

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
- `agent-cost codex sessions` scans local archived session JSONL files and shows
  session metadata, latest cumulative token counts, command counts, failed
  command counts, and importability without creating an agent-cost run.
- `agent-cost codex preview <session-id-or-path>` shows a single parsed session
  summary and top commands before import.
- `agent-cost codex import <session-id-or-path>` resolves a unique session id
  from the scanned archive directory and then imports it.
- `agent-cost import codex-session <jsonl-path>` explicitly imports one archived
  session into a normal agent-cost run directory.

## Import Mapping

| Codex JSONL record | agent-cost output |
| --- | --- |
| `session_meta` | `manifest.import` metadata and manifest cwd/provider/session fields |
| `event_msg.payload.type = "token_count"` | `model_usage` event |
| `event_msg.payload.type = "exec_command_end"` | `tool_result` event with command, cwd, duration, exit code, and output preview metadata |
| `response_item.payload.type = "function_call"` | `tool_call` event with function name, call id, parsed command/workdir when present |
| `response_item.payload.type = "function_call_output"` | `tool_result` event with call id and output preview metadata |
| unsupported or malformed record | `warning` event; import continues |

## Report Intelligence

Imported Codex sessions now get a Codex-specific layer on top of the normalized
events:

- `token_count` events are treated as cumulative Codex totals. The report token
  summary uses the latest cumulative event for total/input/cached/output/
  reasoning token counts, cache ratio, context-window usage, and last-turn
  metrics.
- `function_call`, `exec_command_end`, and `function_call_output` records with
  the same `call_id` are merged into one tool-call summary. The merged row keeps
  the tool name, parsed command, cwd, duration, exit code, status, output byte
  count, and output preview when available.
- Codex waste patterns are derived from the merged telemetry: high context-window
  usage, low cache ratio, failed shell commands, repeated shell commands, high
  output per tool call, and many read-only commands without a git diff.
- Share-safe reports redact command text, cwd, output previews, source paths,
  local file paths, and evidence strings before writing `report.share.json` and
  `report.share.html`.
- Run comparisons include token, cache-ratio, failed-tool-call, and command-count
  deltas when either side has imported Codex token telemetry.

The import is explicit on purpose:

```bash
agent-cost codex sessions
agent-cost codex preview <session-id>
agent-cost codex import <session-id>
agent-cost import codex-session ~/.codex/archived_sessions/session.jsonl
```

Automatic live run matching remains deferred until there is a reliable way to
associate a wrapped Codex process with the exact archived session file.

## Discovery Privacy Boundary

Session discovery is local-only. By default it scans only
`~/.codex/archived_sessions`; `--dir <path>` can point at a fixture directory or
another archive directory. It does not inspect `~/.codex/auth.json`, logs, or
other Codex configuration files.

The scanner is intentionally tolerant:

- Missing or unreadable archive directories return an empty result plus a
  warning.
- Malformed JSONL records are counted on that file summary instead of failing
  the whole command.
- Files larger than the scan limit are marked not importable for discovery
  output rather than loaded entirely.
- Duplicate session ids are detected; id-based import requires a unique match,
  otherwise the user must pass the JSONL path.
