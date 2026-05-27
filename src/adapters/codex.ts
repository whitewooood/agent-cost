import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { AgentAdapter, AdapterRunContext } from "./types.js";

function hasLocalArchive(): boolean {
  return existsSync(join(homedir(), ".codex", "archived_sessions"));
}

export const codexAdapter: AgentAdapter = {
  id: "codex",
  displayName: "Codex",
  description: "Codex telemetry adapter foundation. Local archives expose token_count and tool execution events, but automatic run-to-session linking is not stable yet.",
  stability: "experimental",
  capabilities: [
    {
      id: "process",
      label: "Process duration and exit status",
      status: "exact",
      detail: "Captured by agent-cost while wrapping the Codex process."
    },
    {
      id: "stream-timeline",
      label: "stdout/stderr timeline",
      status: "exact",
      detail: "Captured by agent-cost from the wrapped process."
    },
    {
      id: "codex-token-count",
      label: "Codex token_count events",
      status: hasLocalArchive() ? "planned" : "not-supported",
      detail: hasLocalArchive()
        ? "Local archived session JSONL contains token_count events, but MVP 2 does not auto-link them to a wrapped run."
        : "No local ~/.codex/archived_sessions directory was detected."
    },
    {
      id: "codex-tool-exec",
      label: "Codex tool execution events",
      status: hasLocalArchive() ? "planned" : "not-supported",
      detail: hasLocalArchive()
        ? "Local archived session JSONL contains exec_command_end events with command, cwd, output, duration, and exit code."
        : "No local ~/.codex/archived_sessions directory was detected."
    }
  ],
  detect(context: AdapterRunContext) {
    const executable = basename(context.command[0] ?? "").toLowerCase();
    if (executable.includes("codex")) {
      return {
        confidence: 0.9,
        reason: `Executable ${executable} looks like Codex.`
      };
    }
    return {
      confidence: 0,
      reason: "Command executable does not look like Codex."
    };
  },
  onRunStart() {
    return {
      events: [
        {
          type: "warning",
          data: {
            message:
              "Codex adapter selected. MVP 2 captures the wrapped process with generic telemetry; archived Codex token/tool telemetry is documented but not auto-linked yet."
          }
        }
      ],
      warnings: []
    };
  }
};

