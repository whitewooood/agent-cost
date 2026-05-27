export type EventType =
  | "run_started"
  | "run_finished"
  | "stdout"
  | "stderr"
  | "tool_call"
  | "tool_result"
  | "model_usage"
  | "file_observed"
  | "file_changed"
  | "git_snapshot"
  | "phase_started"
  | "phase_finished"
  | "warning";

export interface TraceEvent {
  schemaVersion: 1;
  id: string;
  runId: string;
  ts: string;
  source: string;
  type: EventType;
  phase?: string;
  data: Record<string, unknown>;
}

export interface GitSnapshot {
  isRepo: boolean;
  head?: string;
  branch?: string;
  status?: string;
  error?: string;
}

export interface RunManifest {
  schemaVersion: 1;
  runId: string;
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
  cwd: string;
  command: string[];
  agentHint: string;
  exitCode?: number | null;
  signal?: NodeJS.Signals | null;
  paths: {
    runDir: string;
    stdoutLog: string;
    stderrLog: string;
    events: string;
    reportJson: string;
    reportHtml: string;
  };
  gitBefore?: GitSnapshot;
  gitAfter?: GitSnapshot;
}

export interface RunSummary {
  runId: string;
  cwd: string;
  command: string[];
  agentHint: string;
  startedAt: string;
  finishedAt?: string;
  durationMs: number;
  exitCode?: number | null;
  signal?: NodeJS.Signals | null;
  metrics: {
    stdoutBytes: number;
    stderrBytes: number;
    outputBytes: number;
    estimatedOutputTokens: number;
    eventCount: number;
    diffAddedLines: number;
    diffDeletedLines: number;
    changedFiles: number;
    repeatedOutputLines: Array<{ text: string; count: number }>;
  };
  recommendations: Recommendation[];
  paths: RunManifest["paths"];
}

export interface Recommendation {
  id: string;
  severity: "info" | "warning" | "critical";
  title: string;
  explanation: string;
  evidence: string[];
  suggestedFix: string;
}

