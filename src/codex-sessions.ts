import { readdir, readFile, stat } from "node:fs/promises";
import type { Dirent } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";

const DEFAULT_MAX_SCAN_BYTES = 25 * 1024 * 1024;

export interface CodexSessionTokenSummary {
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
}

export interface CodexCommandSummary {
  command: string;
  count: number;
  failed: number;
}

export interface CodexSessionSummary {
  path: string;
  fileName: string;
  sessionId: string;
  cwd?: string;
  originator?: string;
  cliVersion?: string;
  modelProvider?: string;
  firstTimestamp?: string;
  lastTimestamp?: string;
  recordsRead: number;
  malformedRecords: number;
  unsupportedRecords: number;
  tokenEvents: number;
  commandCount: number;
  failedCommandCount: number;
  importable: boolean;
  duplicateSessionId?: boolean;
  error?: string;
  tokenUsage?: CodexSessionTokenSummary;
  topCommands: CodexCommandSummary[];
}

export interface ScanCodexSessionsOptions {
  dir?: string;
  cwdFilter?: string;
  since?: Date;
  limit?: number;
  maxScanBytes?: number;
}

export interface CodexSessionScanResult {
  dir: string;
  sessions: CodexSessionSummary[];
  warnings: string[];
}

interface CodexRecord {
  timestamp?: string;
  type?: string;
  payload?: Record<string, unknown>;
}

interface SessionMeta {
  id?: string;
  cwd?: string;
  originator?: string;
  cliVersion?: string;
  modelProvider?: string;
}

export function defaultCodexArchiveDir(): string {
  return join(homedir(), ".codex", "archived_sessions");
}

export function expandHome(input: string): string {
  if (input === "~") return homedir();
  if (input.startsWith("~/")) return join(homedir(), input.slice(2));
  return input;
}

function resolvePath(baseCwd: string, input: string): string {
  const expanded = expandHome(input);
  return isAbsolute(expanded) ? expanded : resolve(baseCwd, expanded);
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

function isRecord(value: unknown): value is CodexRecord {
  return typeof value === "object" && value !== null;
}

function commandFromPayload(payload: Record<string, unknown>): string | undefined {
  if (Array.isArray(payload.command)) return payload.command.map(String).join(" ");
  const args = parseJsonObject(asString(payload.arguments));
  return asString(args?.cmd) ?? asString(args?.command);
}

function tokenSummary(payload: Record<string, unknown>): CodexSessionTokenSummary | undefined {
  const info = asObject(payload.info);
  const total = asObject(info?.total_token_usage);
  const last = asObject(info?.last_token_usage);
  if (!total) return undefined;

  const inputTokens = asNumber(total.input_tokens) ?? 0;
  const cachedInputTokens = asNumber(total.cached_input_tokens) ?? 0;
  const outputTokens = asNumber(total.output_tokens) ?? 0;
  const reasoningOutputTokens = asNumber(total.reasoning_output_tokens) ?? 0;
  const totalTokens = asNumber(total.total_tokens) ?? inputTokens + outputTokens + reasoningOutputTokens;
  const modelContextWindow = asNumber(info?.model_context_window);
  return {
    inputTokens,
    cachedInputTokens,
    outputTokens,
    reasoningOutputTokens,
    totalTokens,
    cacheRatio: inputTokens > 0 ? cachedInputTokens / inputTokens : undefined,
    modelContextWindow,
    contextWindowUsage: modelContextWindow && modelContextWindow > 0 ? totalTokens / modelContextWindow : undefined,
    lastInputTokens: asNumber(last?.input_tokens),
    lastCachedInputTokens: asNumber(last?.cached_input_tokens),
    lastOutputTokens: asNumber(last?.output_tokens),
    lastReasoningOutputTokens: asNumber(last?.reasoning_output_tokens),
    lastTotalTokens: asNumber(last?.total_tokens)
  };
}

function updateMeta(meta: SessionMeta, payload: Record<string, unknown>): void {
  meta.id ??= asString(payload.id);
  meta.cwd ??= asString(payload.cwd);
  meta.originator ??= asString(payload.originator);
  meta.cliVersion ??= asString(payload.cli_version);
  meta.modelProvider ??= asString(payload.model_provider);
}

function incrementCommand(commands: Map<string, CodexCommandSummary>, command: string, failed: boolean): void {
  const current = commands.get(command) ?? { command, count: 0, failed: 0 };
  current.count += 1;
  if (failed) current.failed += 1;
  commands.set(command, current);
}

function sortCommands(commands: Map<string, CodexCommandSummary>): CodexCommandSummary[] {
  return [...commands.values()].sort((a, b) => b.count - a.count || b.failed - a.failed || a.command.localeCompare(b.command)).slice(0, 8);
}

function maybeSetTimestamps(summary: Pick<CodexSessionSummary, "firstTimestamp" | "lastTimestamp">, ts?: string): void {
  if (!ts) return;
  summary.firstTimestamp ??= ts;
  summary.lastTimestamp = ts;
}

export async function summarizeCodexSessionFile(path: string, maxScanBytes = DEFAULT_MAX_SCAN_BYTES): Promise<CodexSessionSummary> {
  const fileName = basename(path);
  const fallbackId = fileName.replace(/\.jsonl$/i, "");
  const base: CodexSessionSummary = {
    path,
    fileName,
    sessionId: fallbackId,
    recordsRead: 0,
    malformedRecords: 0,
    unsupportedRecords: 0,
    tokenEvents: 0,
    commandCount: 0,
    failedCommandCount: 0,
    importable: false,
    topCommands: []
  };

  try {
    const info = await stat(path);
    if (info.size > maxScanBytes) {
      return {
        ...base,
        error: `File is too large to scan safely (${info.size.toLocaleString()} bytes).`,
        importable: false
      };
    }
  } catch (error) {
    return {
      ...base,
      error: error instanceof Error ? error.message : String(error),
      importable: false
    };
  }

  let raw = "";
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    return {
      ...base,
      error: error instanceof Error ? error.message : String(error),
      importable: false
    };
  }

  const meta: SessionMeta = {};
  const commands = new Map<string, CodexCommandSummary>();
  let telemetryRecords = 0;
  let latestTokenUsage: CodexSessionTokenSummary | undefined;
  const timestamps: Pick<CodexSessionSummary, "firstTimestamp" | "lastTimestamp"> = {};

  for (const [index, line] of raw.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    base.recordsRead += 1;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      base.malformedRecords += 1;
      continue;
    }
    if (!isRecord(parsed)) {
      base.malformedRecords += 1;
      continue;
    }

    maybeSetTimestamps(timestamps, parsed.timestamp);
    const payload = asObject(parsed.payload) ?? {};
    const payloadType = asString(payload.type);

    if (parsed.type === "session_meta") {
      updateMeta(meta, payload);
      telemetryRecords += 1;
      continue;
    }

    if (parsed.type === "event_msg" && payloadType === "token_count") {
      base.tokenEvents += 1;
      telemetryRecords += 1;
      latestTokenUsage = tokenSummary(payload) ?? latestTokenUsage;
      continue;
    }

    if (parsed.type === "event_msg" && payloadType === "exec_command_end") {
      const command = commandFromPayload(payload) ?? `command at line ${index + 1}`;
      const exitCode = asNumber(payload.exit_code);
      const failed = exitCode !== undefined && exitCode !== 0;
      base.commandCount += 1;
      if (failed) base.failedCommandCount += 1;
      incrementCommand(commands, command, failed);
      telemetryRecords += 1;
      continue;
    }

    if (parsed.type === "response_item" && (payload.type === "function_call" || payload.type === "function_call_output")) {
      telemetryRecords += 1;
      continue;
    }

    base.unsupportedRecords += 1;
  }

  return {
    ...base,
    sessionId: meta.id ?? fallbackId,
    cwd: meta.cwd,
    originator: meta.originator,
    cliVersion: meta.cliVersion,
    modelProvider: meta.modelProvider,
    firstTimestamp: timestamps.firstTimestamp,
    lastTimestamp: timestamps.lastTimestamp,
    tokenUsage: latestTokenUsage,
    topCommands: sortCommands(commands),
    importable: telemetryRecords > 0 && base.recordsRead > base.malformedRecords
  };
}

export function parseSince(input: string): Date {
  const duration = /^(\d+)(m|h|d|w)$/i.exec(input.trim());
  if (duration) {
    const amount = Number(duration[1]);
    const unit = duration[2].toLowerCase();
    const multiplier = unit === "m" ? 60_000 : unit === "h" ? 3_600_000 : unit === "d" ? 86_400_000 : 604_800_000;
    return new Date(Date.now() - amount * multiplier);
  }

  const timestamp = Date.parse(input);
  if (Number.isNaN(timestamp)) {
    throw new Error(`Invalid --since value: ${input}. Use an ISO date or duration such as 7d, 24h, or 30m.`);
  }
  return new Date(timestamp);
}

function matchesFilters(session: CodexSessionSummary, options: ScanCodexSessionsOptions): boolean {
  if (options.cwdFilter) {
    const needle = options.cwdFilter.toLowerCase();
    if (!session.cwd?.toLowerCase().includes(needle)) return false;
  }
  if (options.since) {
    const last = session.lastTimestamp ? Date.parse(session.lastTimestamp) : Number.NaN;
    if (Number.isNaN(last) || last < options.since.getTime()) return false;
  }
  return true;
}

export async function scanCodexSessions(options: ScanCodexSessionsOptions = {}): Promise<CodexSessionScanResult> {
  const dir = resolvePath(process.cwd(), options.dir ?? defaultCodexArchiveDir());
  let entries: Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return {
      dir,
      sessions: [],
      warnings: [`Codex archive directory not found or not readable: ${dir}`]
    };
  }

  const jsonlFiles = entries.filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl")).map((entry) => join(dir, entry.name));
  const sessions = await Promise.all(jsonlFiles.map((path) => summarizeCodexSessionFile(path, options.maxScanBytes)));
  const idCounts = new Map<string, number>();
  for (const session of sessions) {
    idCounts.set(session.sessionId, (idCounts.get(session.sessionId) ?? 0) + 1);
  }
  for (const session of sessions) {
    session.duplicateSessionId = (idCounts.get(session.sessionId) ?? 0) > 1;
  }

  const filtered = sessions
    .filter((session) => matchesFilters(session, options))
    .sort((a, b) => (Date.parse(b.lastTimestamp ?? "") || 0) - (Date.parse(a.lastTimestamp ?? "") || 0))
    .slice(0, options.limit ?? sessions.length);

  return { dir, sessions: filtered, warnings: [] };
}

function looksLikePath(input: string): boolean {
  return input.includes("/") || input.startsWith(".") || input.startsWith("~") || input.endsWith(".jsonl");
}

export async function resolveCodexSessionInput(input: string, options: { dir?: string } = {}): Promise<string> {
  if (looksLikePath(input) || isAbsolute(input)) {
    return resolvePath(process.cwd(), input);
  }

  const scan = await scanCodexSessions({ dir: options.dir });
  const matches = scan.sessions.filter((session) => session.sessionId === input || session.fileName === input || session.fileName.replace(/\.jsonl$/i, "") === input);
  if (matches.length === 0) {
    throw new Error(`No Codex session found for id ${input}${scan.warnings.length ? ` (${scan.warnings[0]})` : ""}.`);
  }
  if (matches.length > 1) {
    throw new Error(`Multiple Codex sessions match id ${input}. Pass the JSONL path instead.`);
  }
  return matches[0].path;
}

function truncateMiddle(input: string | undefined, max: number): string {
  if (!input) return "";
  if (input.length <= max) return input;
  const left = Math.ceil((max - 1) / 2);
  const right = Math.floor((max - 1) / 2);
  return `${input.slice(0, left)}...${input.slice(-right)}`;
}

function formatTokens(session: CodexSessionSummary): string {
  return session.tokenUsage ? session.tokenUsage.totalTokens.toLocaleString() : "";
}

function formatPercent(value: number | undefined): string {
  return value === undefined ? "" : `${Math.round(value * 100)}%`;
}

export function formatCodexSessionTable(scan: CodexSessionScanResult): string {
  if (scan.sessions.length === 0) {
    return [`No Codex sessions found in ${scan.dir}.`, ...scan.warnings.map((warning) => `warning: ${warning}`)].join("\n");
  }

  const rows = [
    ["Session", "Last Seen", "Cwd", "Tokens", "Cache", "Cmds", "Fail", "Importable"],
    ...scan.sessions.map((session) => [
      truncateMiddle(session.sessionId, 24),
      session.lastTimestamp ?? "",
      truncateMiddle(session.cwd, 32),
      formatTokens(session),
      formatPercent(session.tokenUsage?.cacheRatio),
      String(session.commandCount),
      String(session.failedCommandCount),
      session.importable ? "yes" : "no"
    ])
  ];
  const widths = rows[0].map((_, index) => Math.max(...rows.map((row) => row[index].length)));
  return rows.map((row) => row.map((cell, index) => cell.padEnd(widths[index])).join("  ").trimEnd()).join("\n");
}

export function formatCodexSessionPreview(session: CodexSessionSummary): string {
  const tokenLine = session.tokenUsage
    ? `${session.tokenUsage.totalTokens.toLocaleString()} total, ${session.tokenUsage.inputTokens.toLocaleString()} input, ${session.tokenUsage.cachedInputTokens.toLocaleString()} cached (${formatPercent(session.tokenUsage.cacheRatio) || "n/a"}), ${formatPercent(session.tokenUsage.contextWindowUsage) || "n/a"} context`
    : "none";
  const commands = session.topCommands.length
    ? session.topCommands.map((command) => `  ${command.count}x${command.failed ? ` (${command.failed} failed)` : ""} ${command.command}`).join("\n")
    : "  none";

  return [
    `Codex session ${session.sessionId}`,
    `path: ${session.path}`,
    `cwd: ${session.cwd ?? ""}`,
    `originator: ${session.originator ?? ""}`,
    `cli version: ${session.cliVersion ?? ""}`,
    `model provider: ${session.modelProvider ?? ""}`,
    `first: ${session.firstTimestamp ?? ""}`,
    `last: ${session.lastTimestamp ?? ""}`,
    `records: ${session.recordsRead} read, ${session.malformedRecords} malformed, ${session.unsupportedRecords} unsupported`,
    `tokens: ${tokenLine}`,
    `commands: ${session.commandCount} total, ${session.failedCommandCount} failed`,
    `importable: ${session.importable ? "yes" : "no"}${session.error ? ` (${session.error})` : ""}`,
    "top commands:",
    commands
  ].join("\n");
}
