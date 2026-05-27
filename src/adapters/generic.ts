import { basename } from "node:path";
import type { AgentAdapter, AdapterRunContext } from "./types.js";

function detectCommand(command: string[]): string {
  return basename(command[0] ?? "").toLowerCase();
}

export const genericAdapter: AgentAdapter = {
  id: "generic",
  displayName: "Generic CLI",
  description: "Portable command wrapper that captures process output, timestamps, git snapshots, diffs, and derived diagnostics.",
  stability: "stable",
  capabilities: [
    {
      id: "process",
      label: "Process duration and exit status",
      status: "exact",
      detail: "Captured from the wrapped child process."
    },
    {
      id: "stream-timeline",
      label: "stdout/stderr timeline",
      status: "exact",
      detail: "Captured from child process stream chunks with millisecond offsets."
    },
    {
      id: "git-diff",
      label: "git diff attribution",
      status: "estimated",
      detail: "Uses before/after git diff snapshots; unchanged dirty trees are not attributed to the run."
    },
    {
      id: "model-usage",
      label: "model token usage",
      status: "not-supported",
      detail: "Generic commands do not expose model usage; output tokens are estimated from captured terminal text."
    },
    {
      id: "tool-calls",
      label: "agent tool calls",
      status: "planned",
      detail: "Requires an agent-specific adapter or transcript import."
    }
  ],
  detect(context: AdapterRunContext) {
    const executable = detectCommand(context.command);
    return {
      confidence: executable ? 0.2 : 0.1,
      reason: executable ? `No specific adapter matched ${executable}; using generic capture.` : "No command executable was available."
    };
  }
};

