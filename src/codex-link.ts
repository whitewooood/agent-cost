import { appendFile, readFile } from "node:fs/promises";
import { basename } from "node:path";
import { scanCodexSessions, type CodexSessionSummary } from "./codex-sessions.js";
import { codexSessionMeta, parseCodexSessionRecords } from "./importers/codex-session.js";
import type { ImportMetadata, TraceEvent } from "./types.js";

export type CodexMatchConfidence = "exact" | "high" | "medium" | "low" | "none" | "ambiguous";

export interface CodexAutoLinkInput {
  runId: string;
  cwd: string;
  command: string[];
  startedAt: Date;
  finishedAt: Date;
  eventsPath: string;
  archiveDir?: string;
}

export interface CodexAutoLinkResult {
  status: CodexMatchConfidence;
  import?: ImportMetadata;
  warning?: string;
  session?: CodexSessionSummary;
  score?: number;
  reasons?: string[];
}

interface ScoredSession {
  session: CodexSessionSummary;
  score: number;
  confidence: Exclude<CodexMatchConfidence, "none" | "ambiguous">;
  reasons: string[];
}

const MATCH_WINDOW_MS = 2 * 60_000;
const NEAR_WINDOW_MS = 10 * 60_000;
const SCAN_LOOKBACK_MS = 30 * 60_000;

function eventCount(raw: string): number {
  return raw.split("\n").filter(Boolean).length;
}

function confidence(score: number): ScoredSession["confidence"] {
  if (score >= 85) return "exact";
  if (score >= 70) return "high";
  if (score >= 50) return "medium";
  return "low";
}

function timestampMs(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? undefined : parsed;
}

function timeScore(session: CodexSessionSummary, startedAt: Date, finishedAt: Date): { score: number; reason?: string } {
  const first = timestampMs(session.firstTimestamp);
  const last = timestampMs(session.lastTimestamp);
  if (first === undefined || last === undefined) return { score: 0 };

  const started = startedAt.getTime();
  const finished = finishedAt.getTime();
  if (last >= started - MATCH_WINDOW_MS && first <= finished + MATCH_WINDOW_MS) {
    return { score: 40, reason: "session timestamp overlaps wrapped run" };
  }

  const distance = Math.min(Math.abs(last - started), Math.abs(first - finished), Math.abs(first - started), Math.abs(last - finished));
  if (distance <= NEAR_WINDOW_MS) return { score: 30, reason: "session timestamp is near wrapped run" };
  if (distance <= SCAN_LOOKBACK_MS) return { score: 15, reason: "session timestamp is within scan lookback" };
  return { score: 0 };
}

function cwdScore(session: CodexSessionSummary, cwd: string): { score: number; reason?: string } {
  if (!session.cwd) return { score: 0 };
  const normalizedSessionCwd = normalizeMacOsTempPath(session.cwd);
  const normalizedRunCwd = normalizeMacOsTempPath(cwd);
  if (normalizedSessionCwd === normalizedRunCwd) return { score: 30, reason: "session cwd matches wrapped run cwd" };

  const sessionCwd = normalizedSessionCwd.toLowerCase();
  const runCwd = normalizedRunCwd.toLowerCase();
  if (sessionCwd.endsWith(runCwd) || runCwd.endsWith(sessionCwd)) {
    return { score: 18, reason: "session cwd is similar to wrapped run cwd" };
  }
  return { score: 0 };
}

function normalizeMacOsTempPath(input: string): string {
  return input.replace(/^\/private\/var\//, "/var/");
}

function commandScore(session: CodexSessionSummary, command: string[]): { score: number; reason?: string } {
  const executable = basename(command[0] ?? "").toLowerCase();
  if (executable.includes("codex")) return { score: 8, reason: "wrapped command executable looks like Codex" };
  if (session.originator?.toLowerCase().includes("codex")) return { score: 4, reason: "session originator is Codex" };
  return { score: 0 };
}

function telemetryScore(session: CodexSessionSummary): { score: number; reasons: string[] } {
  let score = 0;
  const reasons: string[] = [];
  if (session.tokenEvents > 0) {
    score += 5;
    reasons.push("session has token_count telemetry");
  }
  if (session.commandCount > 0) {
    score += 5;
    reasons.push("session has tool execution telemetry");
  }
  if (session.importable) {
    score += 5;
    reasons.push("session is importable");
  }
  return { score, reasons };
}

function scoreSession(session: CodexSessionSummary, input: CodexAutoLinkInput): ScoredSession {
  const reasons: string[] = [];
  let score = 0;

  for (const part of [timeScore(session, input.startedAt, input.finishedAt), cwdScore(session, input.cwd), commandScore(session, input.command)]) {
    score += part.score;
    if (part.reason) reasons.push(part.reason);
  }
  const telemetry = telemetryScore(session);
  score += telemetry.score;
  reasons.push(...telemetry.reasons);

  return {
    session,
    score,
    confidence: confidence(score),
    reasons
  };
}

async function appendEvents(eventsPath: string, events: TraceEvent[]): Promise<void> {
  if (events.length === 0) return;
  await appendFile(eventsPath, `${events.map((event) => JSON.stringify(event)).join("\n")}\n`, "utf8");
}

async function appendWarning(input: CodexAutoLinkInput, message: string): Promise<void> {
  const raw = await readFile(input.eventsPath, "utf8").catch(() => "");
  const sequence = eventCount(raw) + 1;
  const event: TraceEvent = {
    schemaVersion: 1,
    id: `${input.runId}:${String(sequence).padStart(5, "0")}`,
    runId: input.runId,
    ts: new Date().toISOString(),
    source: "codex-autolink",
    type: "warning",
    data: { message }
  };
  await appendEvents(input.eventsPath, [event]);
}

function manualImportHint(): string {
  return "Use `agent-cost codex sessions`, `agent-cost codex preview`, or `agent-cost codex import` to inspect and import a session manually.";
}

export async function autoLinkCodexSession(input: CodexAutoLinkInput): Promise<CodexAutoLinkResult> {
  const scan = await scanCodexSessions({
    dir: input.archiveDir,
    since: new Date(input.startedAt.getTime() - SCAN_LOOKBACK_MS)
  });

  if (scan.warnings.length > 0 || scan.sessions.length === 0) {
    const warning = `Codex auto-link found no archived sessions in ${scan.dir}. ${manualImportHint()}`;
    await appendWarning(input, warning);
    return { status: "none", warning };
  }

  const scored = scan.sessions
    .filter((session) => session.importable)
    .map((session) => scoreSession(session, input))
    .sort((a, b) => b.score - a.score || (Date.parse(b.session.lastTimestamp ?? "") || 0) - (Date.parse(a.session.lastTimestamp ?? "") || 0));

  const best = scored[0];
  if (!best) {
    const warning = `Codex auto-link found sessions, but none were importable. ${manualImportHint()}`;
    await appendWarning(input, warning);
    return { status: "none", warning };
  }

  const runnerUp = scored[1];
  if (best.score >= 70 && runnerUp && runnerUp.score >= best.score - 10) {
    const warning = `Codex auto-link found ambiguous archived sessions (${best.session.sessionId}, ${runnerUp.session.sessionId}). ${manualImportHint()}`;
    await appendWarning(input, warning);
    return { status: "ambiguous", warning, session: best.session, score: best.score, reasons: best.reasons };
  }

  if (best.score < 70) {
    const warning = `Codex auto-link skipped low-confidence match ${best.session.sessionId} (${best.confidence}, score ${best.score}). ${manualImportHint()}`;
    await appendWarning(input, warning);
    return { status: best.confidence, warning, session: best.session, score: best.score, reasons: best.reasons };
  }

  const raw = await readFile(best.session.path, "utf8");
  const meta = codexSessionMeta(raw);
  const currentEvents = await readFile(input.eventsPath, "utf8").catch(() => "");
  const parsed = parseCodexSessionRecords(raw, input.runId, meta, {
    sequenceStart: eventCount(currentEvents),
    source: "codex-session"
  });
  await appendEvents(input.eventsPath, parsed.events);

  return {
    status: best.confidence,
    session: best.session,
    score: best.score,
    reasons: best.reasons,
    import: {
      source: "codex-session",
      sourcePath: best.session.path,
      sessionId: meta.id ?? best.session.sessionId,
      cliVersion: meta.cliVersion,
      originator: meta.originator,
      modelProvider: meta.modelProvider,
      importedAt: new Date().toISOString(),
      recordsRead: parsed.stats.recordsRead,
      recordsImported: parsed.stats.recordsImported,
      recordsSkipped: parsed.stats.recordsSkipped,
      matchConfidence: best.confidence,
      matchScore: best.score,
      matchReasons: best.reasons
    }
  };
}
