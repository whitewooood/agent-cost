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
  description: "Codex telemetry adapter. It captures the wrapped process and attempts to auto-link local archived sessions for token and tool telemetry.",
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
      status: hasLocalArchive() ? "estimated" : "not-supported",
      detail: hasLocalArchive()
        ? "MVP 3 attempts high-confidence run-to-session linking against local archived session JSONL."
        : "No local ~/.codex/archived_sessions directory was detected."
    },
    {
      id: "codex-tool-exec",
      label: "Codex tool execution events",
      status: hasLocalArchive() ? "estimated" : "not-supported",
      detail: hasLocalArchive()
        ? "MVP 3 imports exec_command_end events when a high-confidence archived session match is found."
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
              "Codex adapter selected. Agent Cost will attempt to auto-link a high-confidence local archived Codex session after the wrapped run finishes."
          }
        }
      ],
      warnings: []
    };
  }
};
