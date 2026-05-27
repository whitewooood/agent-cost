import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { analyzeRun } from "../analyze.js";
import { codexAdapter } from "../adapters/codex.js";
import { writeHtmlReport } from "../report.js";
import { createImportedRunDir, writeLatestRun } from "../paths.js";
import { redactText } from "../redaction.js";
import type { AdapterSelection, ImportMetadata, RunManifest, TraceEvent } from "../types.js";

export interface CodexRecord {
  timestamp?: string;
  type?: string;
  payload?: Record<string, unknown>;
}

export interface ImportStats {
  recordsRead: number;
  recordsImported: number;
  recordsSkipped: number;
}

export interface SessionMeta {
  id?: string;
  cwd?: string;
  originator?: string;
  cliVersion?: string;
  modelProvider?: string;
}

export interface ParsedCodexSessionRecords {
  events: TraceEvent[];
  stats: ImportStats;
  warnings: string[];
}

function isRecord(value: unknown): value is CodexRecord {
  return typeof value === "object" && value !== null;
}

function asObject(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

function parseJsonObject(value: string | undefined): Record<string, unknown> | undefined {
  if (!value) return undefined;
  try {
    return asObject(JSON.parse(value));
  } catch {
    return undefined;
  }
}

function event(
  runId: string,
  sequence: number,
  source: string,
  ts: string,
  type: TraceEvent["type"],
  data: Record<string, unknown>,
  phase?: string
): TraceEvent {
  return {
    schemaVersion: 1,
    id: `${runId}:${String(sequence).padStart(5, "0")}`,
    runId,
    ts,
    source,
    type,
    ...(phase ? { phase } : {}),
    data
  };
}

function usageData(payload: Record<string, unknown>, meta: SessionMeta): Record<string, unknown> {
  const info = asObject(payload.info);
  const total = asObject(info?.total_token_usage);
  const last = asObject(info?.last_token_usage);
  return {
    provider: meta.modelProvider,
    inputTokens: asNumber(total?.input_tokens),
    outputTokens: asNumber(total?.output_tokens),
    cachedInputTokens: asNumber(total?.cached_input_tokens),
    reasoningOutputTokens: asNumber(total?.reasoning_output_tokens),
    totalTokens: asNumber(total?.total_tokens),
    modelContextWindow: asNumber(info?.model_context_window),
    lastInputTokens: asNumber(last?.input_tokens),
    lastOutputTokens: asNumber(last?.output_tokens),
    lastCachedInputTokens: asNumber(last?.cached_input_tokens),
    lastReasoningOutputTokens: asNumber(last?.reasoning_output_tokens),
    lastTotalTokens: asNumber(last?.total_tokens)
  };
}

function execData(payload: Record<string, unknown>): Record<string, unknown> {
  const command = Array.isArray(payload.command) ? payload.command.map(String) : undefined;
  const duration = asObject(payload.duration);
  const durationMs =
    typeof duration?.secs === "number" || typeof duration?.nanos === "number"
      ? Math.round((asNumber(duration?.secs) ?? 0) * 1000 + (asNumber(duration?.nanos) ?? 0) / 1_000_000)
      : undefined;
  const stdout = asString(payload.stdout) ?? "";
  const stderr = asString(payload.stderr) ?? "";
  const aggregated = asString(payload.aggregated_output) ?? "";
  return {
    tool: "shell",
    command: command?.join(" "),
    commandArgs: command,
    cwd: asString(payload.cwd),
    durationMs,
    exitCode: asNumber(payload.exit_code),
    stdoutBytes: Buffer.byteLength(stdout),
    stderrBytes: Buffer.byteLength(stderr),
    outputBytes: Buffer.byteLength(aggregated || `${stdout}\n${stderr}`),
    preview: redactText((aggregated || stdout || stderr).slice(0, 2000)),
    callId: asString(payload.call_id),
    processId: asString(payload.process_id),
    status: asString(payload.status)
  };
}

function functionCallData(payload: Record<string, unknown>): Record<string, unknown> {
  const argsText = asString(payload.arguments);
  const args = parseJsonObject(argsText);
  return {
    tool: asString(payload.name) ?? "function_call",
    name: asString(payload.name),
    command: asString(args?.cmd) ?? asString(args?.command),
    cwd: asString(args?.workdir) ?? asString(args?.cwd),
    arguments: args ?? argsText,
    callId: asString(payload.call_id)
  };
}

function functionOutputData(payload: Record<string, unknown>): Record<string, unknown> {
  const output = asString(payload.output) ?? "";
  return {
    tool: "function_call_output",
    callId: asString(payload.call_id),
    outputBytes: Buffer.byteLength(output),
    preview: redactText(output.slice(0, 2000))
  };
}

export function parseCodexSessionRecords(
  raw: string,
  runId: string,
  meta: SessionMeta,
  options: { source?: string; sequenceStart?: number; includeWarnings?: boolean } = {}
): ParsedCodexSessionRecords {
  const source = options.source ?? "codex-session";
  const includeWarnings = options.includeWarnings ?? true;
  const events: TraceEvent[] = [];
  const warnings: string[] = [];
  const stats: ImportStats = { recordsRead: 0, recordsImported: 0, recordsSkipped: 0 };
  let sequence = options.sequenceStart ?? 0;

  for (const [index, line] of raw.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    stats.recordsRead += 1;
    let record: unknown;
    try {
      record = JSON.parse(line);
    } catch {
      stats.recordsSkipped += 1;
      warnings.push(`Skipped malformed JSONL record at line ${index + 1}.`);
      continue;
    }
    if (!isRecord(record)) {
      stats.recordsSkipped += 1;
      warnings.push(`Skipped non-object JSONL record at line ${index + 1}.`);
      continue;
    }

    const payload = asObject(record.payload) ?? {};
    const ts = record.timestamp ?? new Date().toISOString();
    const payloadType = asString(payload.type);

    if (record.type === "session_meta") {
      stats.recordsImported += 1;
      continue;
    }

    if (record.type === "event_msg" && payloadType === "token_count") {
      sequence += 1;
      events.push(event(runId, sequence, source, ts, "model_usage", usageData(payload, meta)));
      stats.recordsImported += 1;
      continue;
    }

    if (record.type === "event_msg" && payloadType === "exec_command_end") {
      sequence += 1;
      events.push(event(runId, sequence, source, ts, "tool_result", execData(payload)));
      stats.recordsImported += 1;
      continue;
    }

    if (record.type === "response_item" && payload.type === "function_call") {
      sequence += 1;
      events.push(event(runId, sequence, source, ts, "tool_call", functionCallData(payload)));
      stats.recordsImported += 1;
      continue;
    }

    if (record.type === "response_item" && payload.type === "function_call_output") {
      sequence += 1;
      events.push(event(runId, sequence, source, ts, "tool_result", functionOutputData(payload)));
      stats.recordsImported += 1;
      continue;
    }

    stats.recordsSkipped += 1;
    warnings.push(`Skipped unsupported Codex record at line ${index + 1}: ${record.type ?? "unknown"}${payloadType ? `/${payloadType}` : ""}.`);
  }

  if (includeWarnings) {
    for (const warning of warnings) {
      sequence += 1;
      events.push(event(runId, sequence, source, new Date().toISOString(), "warning", { message: warning }));
    }
  }

  return { events, stats, warnings };
}

export function codexSessionMeta(raw: string): SessionMeta {
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const record = JSON.parse(line) as CodexRecord;
      if (record.type !== "session_meta") continue;
      const payload = asObject(record.payload) ?? {};
      return {
        id: asString(payload.id),
        cwd: asString(payload.cwd),
        originator: asString(payload.originator),
        cliVersion: asString(payload.cli_version),
        modelProvider: asString(payload.model_provider)
      };
    } catch {
      continue;
    }
  }
  return {};
}

export async function importCodexSession(jsonlPath: string, cwd = process.cwd()): Promise<{ runId: string; runDir: string; reportHtml: string; reportJson: string }> {
  const sourcePath = resolve(cwd, jsonlPath);
  const raw = await readFile(sourcePath, "utf8");
  const meta = codexSessionMeta(raw);
  const { runId, runDir } = await createImportedRunDir(cwd, "codex", meta.id ?? basename(sourcePath, ".jsonl"));
  const paths = {
    runDir,
    stdoutLog: join(runDir, "stdout.log"),
    stderrLog: join(runDir, "stderr.log"),
    events: join(runDir, "events.jsonl"),
    reportJson: join(runDir, "report.json"),
    reportHtml: join(runDir, "report.html"),
    reportShareJson: join(runDir, "report.share.json"),
    reportShareHtml: join(runDir, "report.share.html")
  };
  await mkdir(runDir, { recursive: true });

  const parsed = parseCodexSessionRecords(raw, runId, meta);
  const adapter: AdapterSelection = {
    requested: "codex-session",
    selected: "codex",
    displayName: codexAdapter.displayName,
    capabilities: codexAdapter.capabilities
  };
  const importedAt = new Date().toISOString();
  const importMeta: ImportMetadata = {
    source: "codex-session",
    sourcePath,
    sessionId: meta.id,
    cliVersion: meta.cliVersion,
    originator: meta.originator,
    modelProvider: meta.modelProvider,
    importedAt,
    recordsRead: parsed.stats.recordsRead,
    recordsImported: parsed.stats.recordsImported,
    recordsSkipped: parsed.stats.recordsSkipped
  };
  const telemetryEvents = parsed.events.filter((item) => item.type !== "warning");
  const startedAt = telemetryEvents[0]?.ts ?? importedAt;
  const finishedAt = telemetryEvents.at(-1)?.ts ?? startedAt;
  const manifest: RunManifest = {
    schemaVersion: 1,
    runId,
    startedAt,
    finishedAt,
    durationMs: Math.max(0, Date.parse(finishedAt) - Date.parse(startedAt)),
    cwd: meta.cwd ?? cwd,
    command: ["codex-session", sourcePath],
    agentHint: "codex",
    adapter,
    import: importMeta,
    exitCode: 0,
    signal: null,
    paths,
    gitBefore: { isRepo: false, error: "Imported session; git snapshot unavailable." },
    gitAfter: { isRepo: false, error: "Imported session; git snapshot unavailable." }
  };

  await writeFile(join(runDir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
  await writeFile(paths.stdoutLog, "", "utf8");
  await writeFile(paths.stderrLog, "", "utf8");
  await writeFile(join(runDir, "git-before.txt"), "", "utf8");
  await writeFile(join(runDir, "git-after.txt"), "", "utf8");
  await writeFile(join(runDir, "diff-before.patch"), "", "utf8");
  await writeFile(join(runDir, "diff-after.patch"), "", "utf8");
  await writeFile(join(runDir, "diff.patch"), "", "utf8");
  await writeFile(paths.events, `${parsed.events.map((item) => JSON.stringify(item)).join("\n")}\n`, "utf8");
  await writeLatestRun(cwd, runId, runDir);

  const summary = await analyzeRun(runDir);
  await writeHtmlReport(summary);

  return { runId, runDir, reportHtml: paths.reportHtml, reportJson: paths.reportJson };
}
