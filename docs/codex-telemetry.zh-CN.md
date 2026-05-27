# Codex Telemetry 与 Auto-Link

这个文档说明 Agent Cost Profiler 如何使用本地 Codex archived sessions。它是
`codex` adapter 状态的依据，不代表所有 Codex 安装都会长期保持完全相同的格式。

[English](codex-telemetry.md) | [简体中文](codex-telemetry.zh-CN.md)

## 本地文件边界

默认只扫描：

- `~/.codex/archived_sessions/*.jsonl`

不会读取：

- `~/.codex/auth.json`
- Codex 配置文件
- 其他认证或敏感文件

## Archived Session JSONL

Codex archived session 使用 JSONL，每行大致是：

```json
{
  "timestamp": "2026-05-06T05:08:44.388Z",
  "type": "event_msg",
  "payload": {}
}
```

当前会使用这些记录：

- `session_meta`：session id、cwd、originator、CLI version、model provider。
- `event_msg.payload.type = "token_count"`：总 token、last-turn token、
  cached input、reasoning output、context window。
- `event_msg.payload.type = "exec_command_end"`：命令、cwd、stdout、stderr、
  aggregated output、exit code、duration。
- `response_item.payload.type = "function_call"`：工具名、call id、JSON 参数。
- `response_item.payload.type = "function_call_output"`：工具输出。

## MVP3 Auto-Link 决策

MVP3 仍然把 `codex` adapter 标为 experimental，但会在高置信度时把本地 archived
telemetry 自动关联到被包装的 run。

当前行为：

- `agent-cost run --adapter codex -- codex ...` 会先运行被包装的 Codex 进程。
- 进程结束后，Agent Cost 扫描本地 archived sessions。
- 如果找到高置信度匹配，会把该 Codex session 的 token/tool telemetry 追加到同一个
  run。
- 随后的 `agent-cost report` 会直接展示 token usage、cache ratio、
  context-window usage、merged tool calls 和 Codex waste patterns。
- 如果没有匹配、匹配较弱或存在歧义，只记录 warning，不自动关联。

## Auto-Link 匹配规则

默认扫描 `~/.codex/archived_sessions`。测试或调试时可以显式指定目录：

```bash
agent-cost run --adapter codex --codex-archive-dir <path> -- codex "fix this bug"
```

匹配分数来自：

- session 时间是否与 wrapped run 重叠或接近
- session cwd 是否与 wrapped run cwd 一致或接近
- Codex originator/executable 信号
- 是否有 `token_count` telemetry
- 是否有 tool execution telemetry
- session 是否可导入

置信度分级：

- `exact`：自动关联
- `high`：自动关联
- `medium`：只记录 warning
- `low`：只记录 warning
- `ambiguous`：多个候选都可信时只记录 warning
- `none`：只记录 warning

这个策略的重点是保守：宁可要求用户手动导入，也不要把错误 session 的 telemetry
混进当前 run。

## Import Mapping

| Codex JSONL record | agent-cost output |
| --- | --- |
| `session_meta` | `manifest.import` metadata |
| `event_msg.payload.type = "token_count"` | `model_usage` event |
| `event_msg.payload.type = "exec_command_end"` | 带 command、cwd、duration、exit code、output preview metadata 的 `tool_result` event |
| `response_item.payload.type = "function_call"` | 带 function name、call id、解析后 command/workdir 的 `tool_call` event |
| `response_item.payload.type = "function_call_output"` | 带 call id 和 output preview metadata 的 `tool_result` event |
| unsupported 或 malformed record | `warning` event；导入继续 |

## 报告层能力

导入或自动关联后的 Codex telemetry 会进入正常报告：

- `token_count` 会作为 Codex 累计 token 处理，报告使用最新累计值。
- 相同 `call_id` 的 `function_call`、`exec_command_end` 和
  `function_call_output` 会合并成一条 tool-call summary。
- Codex waste patterns 包括 high context usage、low cache ratio、failed shell
  commands、repeated shell commands、high tool output、read-only commands with no
  diff。
- `report --share-safe` 会隐藏 command、cwd、output preview、source path、本地文件
  path 和 evidence。
- `compare` 会包含 token、cache ratio、failed tool call 和 command count 的变化。

手动路径仍然可用：

```bash
agent-cost codex sessions
agent-cost codex preview <session-id>
agent-cost codex import <session-id>
agent-cost import codex-session ~/.codex/archived_sessions/session.jsonl
```

## 隐私边界

Session discovery 是本地行为。默认只扫描 `~/.codex/archived_sessions`；
`--dir <path>` 或 `--codex-archive-dir <path>` 可以指向 fixture 或其他 archive
目录。它不会检查 `~/.codex/auth.json`、Codex logs 或其他配置文件。

扫描器是容错的：

- archive 目录不存在或不可读时返回空结果和 warning。
- malformed JSONL record 会计入单个文件 summary，不会让整个命令失败。
- 超过扫描大小限制的文件会标为不可导入，而不是整文件加载。
- duplicate session id 会被标记；按 id 导入时必须唯一，否则需要传 JSONL path。
