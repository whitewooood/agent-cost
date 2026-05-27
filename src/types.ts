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
  adapter: AdapterSelection;
  import?: ImportMetadata;
  exitCode?: number | null;
  signal?: NodeJS.Signals | null;
  paths: {
    runDir: string;
    stdoutLog: string;
    stderrLog: string;
    events: string;
    reportJson: string;
    reportHtml: string;
    reportShareJson: string;
    reportShareHtml: string;
  };
  gitBefore?: GitSnapshot;
  gitAfter?: GitSnapshot;
}

export interface ImportMetadata {
  source: "codex-session";
  sourcePath: string;
  sessionId?: string;
  cliVersion?: string;
  originator?: string;
  modelProvider?: string;
  importedAt: string;
  recordsRead: number;
  recordsImported: number;
  recordsSkipped: number;
  matchConfidence?: "exact" | "high" | "medium" | "low";
  matchScore?: number;
  matchReasons?: string[];
}

export type AdapterCapabilityStatus = "exact" | "estimated" | "not-supported" | "planned";

export interface AdapterCapability {
  id: string;
  label: string;
  status: AdapterCapabilityStatus;
  detail: string;
}

export interface AdapterSelection {
  requested: string;
  selected: string;
  displayName: string;
  fallbackReason?: string;
  capabilities: AdapterCapability[];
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
  adapter: AdapterSelection;
  import?: ImportMetadata;
  metrics: {
    stdoutBytes: number;
    stderrBytes: number;
    outputBytes: number;
    estimatedOutputTokens: number;
    eventCount: number;
    stdoutChunks: number;
    stderrChunks: number;
    firstOutputMs?: number;
    lastOutputMs?: number;
    longestSilenceMs: number;
    diffAddedLines: number;
    diffDeletedLines: number;
    changedFiles: number;
    diffFiles: DiffFileStat[];
    fileTypes: Array<{ extension: string; files: number; added: number; deleted: number }>;
    repeatedOutputLines: Array<{ text: string; count: number }>;
    toolCalls: number;
    modelUsageEvents: number;
    warnings: number;
  };
  timeline: TimelinePoint[];
  toolCalls: ToolCallSummary[];
  modelUsage: ModelUsageSummary[];
  tokenUsage?: TokenUsageSummary;
  phases: PhaseSummary[];
  warnings: WarningSummary[];
  wastePatterns: WastePattern[];
  recommendations: Recommendation[];
  paths: RunManifest["paths"];
}

export interface ToolCallSummary {
  id: string;
  ts: string;
  tool: string;
  callId?: string;
  command?: string;
  cwd?: string;
  durationMs?: number;
  exitCode?: number;
  status?: string;
  stdoutBytes?: number;
  stderrBytes?: number;
  outputBytes?: number;
  preview?: string;
  source: string;
}

export interface ModelUsageSummary {
  id: string;
  ts: string;
  provider?: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  reasoningOutputTokens?: number;
  totalTokens?: number;
  modelContextWindow?: number;
  lastInputTokens?: number;
  lastOutputTokens?: number;
  lastCachedInputTokens?: number;
  lastReasoningOutputTokens?: number;
  lastTotalTokens?: number;
  estimatedUsd?: number;
  source: string;
}

export interface TokenUsageSummary {
  provider?: string;
  model?: string;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
  totalTokens: number;
  cacheRatio?: number;
  modelContextWindow?: number;
  contextWindowUsage?: number;
  lastInputTokens?: number;
  lastCachedInputTokens?: number;
  lastOutputTokens?: number;
  lastReasoningOutputTokens?: number;
  lastTotalTokens?: number;
  eventCount: number;
  source: string;
  latestEventId?: string;
  latestEventTs?: string;
}

export interface PhaseSummary {
  id: string;
  ts: string;
  name: string;
  type: "started" | "finished";
  source: string;
}

export interface WarningSummary {
  id: string;
  ts: string;
  message: string;
  source: string;
}

export interface TimelinePoint {
  ts: string;
  offsetMs: number;
  type: "stdout" | "stderr" | "run_started" | "run_finished";
  bytes: number;
  preview?: string;
}

export interface DiffFileStat {
  path: string;
  extension: string;
  added: number;
  deleted: number;
}

export interface WastePattern {
  id: string;
  severity: "info" | "warning" | "critical";
  title: string;
  metric: string;
  impact: string;
  evidence: string[];
}

export interface Recommendation {
  id: string;
  severity: "info" | "warning" | "critical";
  title: string;
  explanation: string;
  evidence: string[];
  suggestedFix: string;
}

export interface RunDelta {
  durationMs: number;
  outputBytes: number;
  estimatedOutputTokens: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
  totalTokens: number;
  cacheRatio: number;
  failedToolCalls: number;
  commandCount: number;
  changedFiles: number;
  diffAddedLines: number;
  diffDeletedLines: number;
  repeatedPatterns: number;
  wastePatterns: number;
  longestSilenceMs: number;
}

export interface CompareSummary {
  schemaVersion: 1;
  createdAt: string;
  baseline: RunSummary;
  candidate: RunSummary;
  delta: RunDelta;
  improvements: string[];
  regressions: string[];
  paths: {
    compareDir: string;
    compareJson: string;
    compareHtml: string;
  };
}
