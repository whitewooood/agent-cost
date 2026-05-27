import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  DiffFileStat,
  Recommendation,
  RunManifest,
  RunSummary,
  TimelinePoint,
  TraceEvent,
  ToolCallSummary,
  ModelUsageSummary,
  TokenUsageSummary,
  PhaseSummary,
  WarningSummary,
  WastePattern
} from "./types.js";

async function readText(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return "";
  }
}

async function fileSize(path: string): Promise<number> {
  try {
    return (await stat(path)).size;
  } catch {
    return 0;
  }
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function parseEvents(raw: string): TraceEvent[] {
  return raw
    .split("\n")
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as TraceEvent];
      } catch {
        return [];
      }
    });
}

function extensionFor(path: string): string {
  const name = path.split("/").at(-1) ?? path;
  const index = name.lastIndexOf(".");
  if (index <= 0) return "[none]";
  return name.slice(index).toLowerCase();
}

function diffStats(diff: string): { added: number; deleted: number; files: DiffFileStat[] } {
  const files = new Map<string, DiffFileStat>();
  let currentFile: DiffFileStat | undefined;
  let added = 0;
  let deleted = 0;

  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      const path = match?.[2] ?? line.replace("diff --git ", "");
      currentFile = {
        path,
        extension: extensionFor(path),
        added: 0,
        deleted: 0
      };
      files.set(path, currentFile);
      continue;
    }
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) {
      added += 1;
      if (currentFile) currentFile.added += 1;
    }
    if (line.startsWith("-")) {
      deleted += 1;
      if (currentFile) currentFile.deleted += 1;
    }
  }

  return { added, deleted, files: [...files.values()] };
}

function fileTypeStats(files: DiffFileStat[]): Array<{ extension: string; files: number; added: number; deleted: number }> {
  const groups = new Map<string, { extension: string; files: number; added: number; deleted: number }>();
  for (const file of files) {
    const group = groups.get(file.extension) ?? {
      extension: file.extension,
      files: 0,
      added: 0,
      deleted: 0
    };
    group.files += 1;
    group.added += file.added;
    group.deleted += file.deleted;
    groups.set(file.extension, group);
  }
  return [...groups.values()].sort((a, b) => b.added + b.deleted - (a.added + a.deleted));
}

function repeatedLines(text: string): Array<{ text: string; count: number }> {
  const counts = new Map<string, number>();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length < 16) continue;
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, count]) => count >= 3)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([textValue, count]) => ({ text: textValue.slice(0, 240), count }));
}

function numberFromEvent(event: TraceEvent, key: string): number | undefined {
  const value = event.data[key];
  return typeof value === "number" ? value : undefined;
}

function stringFromEvent(event: TraceEvent, key: string): string | undefined {
  const value = event.data[key];
  return typeof value === "string" ? value : undefined;
}

function toolNameFromEvent(event: TraceEvent): string {
  return stringFromEvent(event, "tool") ?? stringFromEvent(event, "name") ?? event.type;
}

function shouldReplaceToolName(current: string, next: string, event: TraceEvent): boolean {
  if (current === "function_call_output") return true;
  if (event.type === "tool_call" && next !== "function_call_output") return true;
  return false;
}

function mergeNumberMax(current: number | undefined, next: number | undefined): number | undefined {
  if (next === undefined) return current;
  return Math.max(current ?? 0, next);
}

function toolSummaryFromEvent(event: TraceEvent): ToolCallSummary {
  return {
    id: event.id,
    ts: event.ts,
    tool: toolNameFromEvent(event),
    callId: stringFromEvent(event, "callId"),
    command: stringFromEvent(event, "command"),
    cwd: stringFromEvent(event, "cwd"),
    durationMs: numberFromEvent(event, "durationMs"),
    exitCode: numberFromEvent(event, "exitCode"),
    status: stringFromEvent(event, "status"),
    stdoutBytes: numberFromEvent(event, "stdoutBytes"),
    stderrBytes: numberFromEvent(event, "stderrBytes"),
    outputBytes: numberFromEvent(event, "outputBytes"),
    preview: stringFromEvent(event, "preview"),
    source: event.source
  };
}

function toolCallsFromEvents(events: TraceEvent[]): ToolCallSummary[] {
  const merged = new Map<string, ToolCallSummary>();
  const ordered: ToolCallSummary[] = [];

  for (const event of events.filter((item) => item.type === "tool_call" || item.type === "tool_result")) {
    const callId = stringFromEvent(event, "callId");
    const next = toolSummaryFromEvent(event);

    if (!callId) {
      ordered.push(next);
      continue;
    }

    const current = merged.get(callId);
    if (!current) {
      merged.set(callId, next);
      ordered.push(next);
      continue;
    }

    const nextTool = toolNameFromEvent(event);
    if (shouldReplaceToolName(current.tool, nextTool, event)) {
      current.tool = nextTool;
    }
    current.command ??= next.command;
    current.cwd ??= next.cwd;
    current.durationMs ??= next.durationMs;
    current.exitCode ??= next.exitCode;
    current.status ??= next.status;
    current.stdoutBytes = mergeNumberMax(current.stdoutBytes, next.stdoutBytes);
    current.stderrBytes = mergeNumberMax(current.stderrBytes, next.stderrBytes);
    current.outputBytes = mergeNumberMax(current.outputBytes, next.outputBytes);
    current.preview ??= next.preview;
  }

  return ordered;
}

function modelUsageFromEvents(events: TraceEvent[]): ModelUsageSummary[] {
  return events
    .filter((event) => event.type === "model_usage")
    .map((event) => ({
      id: event.id,
      ts: event.ts,
      provider: stringFromEvent(event, "provider"),
      model: stringFromEvent(event, "model"),
      inputTokens: numberFromEvent(event, "inputTokens"),
      outputTokens: numberFromEvent(event, "outputTokens"),
      cachedInputTokens: numberFromEvent(event, "cachedInputTokens") ?? numberFromEvent(event, "cacheReadTokens"),
      reasoningOutputTokens: numberFromEvent(event, "reasoningOutputTokens"),
      totalTokens: numberFromEvent(event, "totalTokens"),
      modelContextWindow: numberFromEvent(event, "modelContextWindow"),
      lastInputTokens: numberFromEvent(event, "lastInputTokens"),
      lastOutputTokens: numberFromEvent(event, "lastOutputTokens"),
      lastCachedInputTokens: numberFromEvent(event, "lastCachedInputTokens"),
      lastReasoningOutputTokens: numberFromEvent(event, "lastReasoningOutputTokens"),
      lastTotalTokens: numberFromEvent(event, "lastTotalTokens"),
      estimatedUsd: numberFromEvent(event, "estimatedUsd"),
      source: event.source
    }));
}

function tokenUsageFromModelUsage(modelUsage: ModelUsageSummary[]): TokenUsageSummary | undefined {
  if (modelUsage.length === 0) return undefined;

  const codexCumulative = modelUsage.some((usage) => usage.source === "codex-session" && (usage.modelContextWindow !== undefined || usage.lastTotalTokens !== undefined));
  const latest = modelUsage.at(-1)!;

  if (codexCumulative) {
    const inputTokens = latest.inputTokens ?? 0;
    const cachedInputTokens = latest.cachedInputTokens ?? 0;
    const outputTokens = latest.outputTokens ?? 0;
    const reasoningOutputTokens = latest.reasoningOutputTokens ?? 0;
    const totalTokens = latest.totalTokens ?? inputTokens + outputTokens + reasoningOutputTokens;
    return {
      provider: latest.provider,
      model: latest.model,
      inputTokens,
      cachedInputTokens,
      outputTokens,
      reasoningOutputTokens,
      totalTokens,
      cacheRatio: inputTokens > 0 ? cachedInputTokens / inputTokens : undefined,
      modelContextWindow: latest.modelContextWindow,
      contextWindowUsage: latest.modelContextWindow && latest.modelContextWindow > 0 ? totalTokens / latest.modelContextWindow : undefined,
      lastInputTokens: latest.lastInputTokens,
      lastCachedInputTokens: latest.lastCachedInputTokens,
      lastOutputTokens: latest.lastOutputTokens,
      lastReasoningOutputTokens: latest.lastReasoningOutputTokens,
      lastTotalTokens: latest.lastTotalTokens,
      eventCount: modelUsage.length,
      source: latest.source,
      latestEventId: latest.id,
      latestEventTs: latest.ts
    };
  }

  const inputTokens = modelUsage.reduce((sum, usage) => sum + (usage.inputTokens ?? 0), 0);
  const cachedInputTokens = modelUsage.reduce((sum, usage) => sum + (usage.cachedInputTokens ?? 0), 0);
  const outputTokens = modelUsage.reduce((sum, usage) => sum + (usage.outputTokens ?? 0), 0);
  const reasoningOutputTokens = modelUsage.reduce((sum, usage) => sum + (usage.reasoningOutputTokens ?? 0), 0);
  const explicitTotal = modelUsage.reduce((sum, usage) => sum + (usage.totalTokens ?? 0), 0);
  const totalTokens = explicitTotal || inputTokens + outputTokens + reasoningOutputTokens;

  return {
    provider: latest.provider,
    model: latest.model,
    inputTokens,
    cachedInputTokens,
    outputTokens,
    reasoningOutputTokens,
    totalTokens,
    cacheRatio: inputTokens > 0 ? cachedInputTokens / inputTokens : undefined,
    eventCount: modelUsage.length,
    source: latest.source,
    latestEventId: latest.id,
    latestEventTs: latest.ts
  };
}

function phasesFromEvents(events: TraceEvent[]): PhaseSummary[] {
  return events
    .filter((event) => event.type === "phase_started" || event.type === "phase_finished")
    .map((event) => ({
      id: event.id,
      ts: event.ts,
      name: stringFromEvent(event, "name") ?? event.phase ?? "unknown",
      type: event.type === "phase_started" ? "started" : "finished",
      source: event.source
    }));
}

function warningsFromEvents(events: TraceEvent[]): WarningSummary[] {
  return events
    .filter((event) => event.type === "warning")
    .map((event) => ({
      id: event.id,
      ts: event.ts,
      message: stringFromEvent(event, "message") ?? "Adapter warning",
      source: event.source
    }));
}

function timelineFromEvents(events: TraceEvent[], startedAt: string): TimelinePoint[] {
  const start = Date.parse(startedAt);
  return events
    .filter((event) => event.type === "run_started" || event.type === "run_finished" || event.type === "stdout" || event.type === "stderr")
    .map((event) => {
      const offsetMs = numberFromEvent(event, "offsetMs") ?? Math.max(0, Date.parse(event.ts) - start);
      return {
        ts: event.ts,
        offsetMs,
        type: event.type as TimelinePoint["type"],
        bytes: numberFromEvent(event, "bytes") ?? 0,
        preview: stringFromEvent(event, "preview")
      };
    })
    .sort((a, b) => a.offsetMs - b.offsetMs);
}

function longestSilenceMs(timeline: TimelinePoint[], durationMs: number): number {
  const outputPoints = timeline.filter((point) => point.type === "stdout" || point.type === "stderr");
  if (outputPoints.length === 0) return durationMs;
  let longest = outputPoints[0]?.offsetMs ?? 0;
  for (let index = 1; index < outputPoints.length; index += 1) {
    longest = Math.max(longest, outputPoints[index].offsetMs - outputPoints[index - 1].offsetMs);
  }
  longest = Math.max(longest, durationMs - outputPoints.at(-1)!.offsetMs);
  return longest;
}

function isCodexSummary(summary: Omit<RunSummary, "recommendations" | "wastePatterns">): boolean {
  return summary.adapter.selected === "codex" || summary.import?.source === "codex-session";
}

function normalizedCommand(command: string): string {
  return command
    .replace(/^\/bin\/(?:zsh|bash|sh) -lc /, "")
    .replace(/^["']|["']$/g, "")
    .trim();
}

function isReadOnlyCommand(command: string): boolean {
  const normalized = normalizedCommand(command);
  return /^(rg|grep|sed|cat|ls|find|pwd|nl|wc|head|tail|git (status|diff|show|log|grep|ls-files)\b)/.test(normalized);
}

function codexWastePatterns(summary: Omit<RunSummary, "recommendations" | "wastePatterns">): WastePattern[] {
  if (!isCodexSummary(summary)) return [];

  const patterns: WastePattern[] = [];
  const tokenUsage = summary.tokenUsage;

  if (tokenUsage?.contextWindowUsage !== undefined && tokenUsage.contextWindowUsage >= 0.7) {
    patterns.push({
      id: "codex-high-context-usage",
      severity: tokenUsage.contextWindowUsage >= 0.9 ? "critical" : "warning",
      title: "High Codex context usage",
      metric: `${Math.round(tokenUsage.contextWindowUsage * 100)}% context window`,
      impact: "The session is close to the model context limit, so each follow-up has less room for useful work.",
      evidence: [`totalTokens=${tokenUsage.totalTokens}`, `modelContextWindow=${tokenUsage.modelContextWindow}`]
    });
  }

  if (tokenUsage?.cacheRatio !== undefined && tokenUsage.inputTokens >= 1000 && tokenUsage.cacheRatio < 0.2) {
    patterns.push({
      id: "codex-low-cache-ratio",
      severity: "warning",
      title: "Low Codex cache ratio",
      metric: `${Math.round(tokenUsage.cacheRatio * 100)}% cached input`,
      impact: "Most input tokens were uncached, which usually makes repeated turns more expensive.",
      evidence: [`inputTokens=${tokenUsage.inputTokens}`, `cachedInputTokens=${tokenUsage.cachedInputTokens}`]
    });
  }

  const failedCalls = summary.toolCalls.filter((call) => call.exitCode !== undefined && call.exitCode !== 0);
  if (failedCalls.length > 0) {
    patterns.push({
      id: "codex-failed-tool-call",
      severity: "critical",
      title: "Failed Codex shell command",
      metric: `${failedCalls.length} failed command${failedCalls.length === 1 ? "" : "s"}`,
      impact: "Failed shell commands often create retry loops and repeated context.",
      evidence: failedCalls.slice(0, 5).map((call) => `${call.exitCode}: ${call.command ?? call.tool}`)
    });
  }

  const commandCounts = new Map<string, number>();
  for (const call of summary.toolCalls) {
    if (!call.command) continue;
    const normalized = normalizedCommand(call.command);
    commandCounts.set(normalized, (commandCounts.get(normalized) ?? 0) + 1);
  }
  const repeatedCommands = [...commandCounts.entries()].filter(([, count]) => count >= 2).sort((a, b) => b[1] - a[1]);
  if (repeatedCommands.length > 0) {
    const [command, count] = repeatedCommands[0];
    patterns.push({
      id: "codex-repeated-shell-command",
      severity: "warning",
      title: "Repeated Codex shell command",
      metric: `${count}x ${command}`,
      impact: "Running the same command repeatedly without an intervening diff is a common waste pattern.",
      evidence: repeatedCommands.slice(0, 5).map(([item, itemCount]) => `${itemCount}x ${item}`)
    });
  }

  const highOutputCalls = summary.toolCalls.filter((call) => (call.outputBytes ?? 0) >= 100_000);
  if (highOutputCalls.length > 0) {
    patterns.push({
      id: "codex-high-tool-output",
      severity: "warning",
      title: "High output from Codex tool call",
      metric: `${Math.max(...highOutputCalls.map((call) => call.outputBytes ?? 0)).toLocaleString()} bytes`,
      impact: "Large tool output can flood the context with logs instead of actionable signal.",
      evidence: highOutputCalls.slice(0, 5).map((call) => `${call.outputBytes ?? 0} bytes: ${call.command ?? call.tool}`)
    });
  }

  const readOnlyCalls = summary.toolCalls.filter((call) => call.command && isReadOnlyCommand(call.command));
  if (summary.metrics.changedFiles === 0 && readOnlyCalls.length >= 3) {
    patterns.push({
      id: "codex-read-only-no-diff",
      severity: "info",
      title: "Many read-only commands with no diff",
      metric: `${readOnlyCalls.length} read-only commands`,
      impact: "This can be valid research, but in implementation tasks it means the agent spent turns inspecting without producing a patch.",
      evidence: readOnlyCalls.slice(0, 8).map((call) => call.command ?? call.tool)
    });
  }

  return patterns;
}

function topWastePatterns(summary: Omit<RunSummary, "recommendations" | "wastePatterns">): WastePattern[] {
  const patterns: WastePattern[] = [];
  const hasDiff = summary.metrics.diffAddedLines + summary.metrics.diffDeletedLines > 0;

  if (summary.exitCode && summary.exitCode !== 0) {
    patterns.push({
      id: "failed-run",
      severity: "critical",
      title: "Failed run",
      metric: `exit ${summary.exitCode}`,
      impact: "The wrapped command failed, so any agent work before this point may need to be repeated.",
      evidence: ["manifest.exitCode"]
    });
  }

  if (summary.metrics.repeatedOutputLines.length > 0) {
    const top = summary.metrics.repeatedOutputLines[0];
    patterns.push({
      id: "repeated-output",
      severity: "warning",
      title: "Repeated output",
      metric: `${top.count}x repeated line`,
      impact: "Repeated terminal output often points to retry loops, unchanged failing commands, or overly verbose diagnostics.",
      evidence: summary.metrics.repeatedOutputLines.map((line) => `${line.count}x ${line.text}`)
    });
  }

  if (summary.metrics.outputBytes > 200_000 && !hasDiff) {
    patterns.push({
      id: "large-output-no-diff",
      severity: "warning",
      title: "Large output with no diff",
      metric: `${summary.metrics.outputBytes.toLocaleString()} bytes`,
      impact: "The run produced substantial output without changing tracked files.",
      evidence: ["stdout.log", "stderr.log", "diff.patch"]
    });
  }

  if (summary.metrics.stderrBytes > 0 && summary.metrics.stderrBytes / Math.max(summary.metrics.outputBytes, 1) > 0.5) {
    patterns.push({
      id: "stderr-heavy-run",
      severity: "warning",
      title: "stderr-heavy run",
      metric: `${Math.round((summary.metrics.stderrBytes / summary.metrics.outputBytes) * 100)}% stderr`,
      impact: "Most output came from stderr, which often means setup warnings, command errors, or noisy tooling dominated the run.",
      evidence: ["stderr.log"]
    });
  }

  if (summary.metrics.longestSilenceMs > 30_000) {
    patterns.push({
      id: "long-silence",
      severity: "info",
      title: "Long period without output",
      metric: `${Math.round(summary.metrics.longestSilenceMs / 1000)}s silence`,
      impact: "Long silent periods can hide slow tests, hanging commands, or model/tool waits.",
      evidence: ["events.jsonl"]
    });
  }

  if (!summary.metrics.changedFiles && summary.exitCode === 0) {
    patterns.push({
      id: "no-tracked-change",
      severity: "info",
      title: "No tracked code change",
      metric: "0 changed files",
      impact: "This is fine for research tasks, but suspicious for implementation tasks.",
      evidence: ["git status", "diff.patch"]
    });
  }

  patterns.push(...codexWastePatterns(summary));

  return patterns.slice(0, 12);
}

function makeRecommendations(summary: Omit<RunSummary, "recommendations" | "wastePatterns">): Recommendation[] {
  const recs: Recommendation[] = [];
  const hasDiff = summary.metrics.diffAddedLines + summary.metrics.diffDeletedLines > 0;

  if (summary.exitCode && summary.exitCode !== 0) {
    recs.push({
      id: "command-failed",
      severity: "critical",
      title: "Wrapped command failed",
      explanation: `The agent command exited with code ${summary.exitCode}. Cost analysis is still useful, but the run did not complete successfully.`,
      evidence: ["manifest.exitCode"],
      suggestedFix: "Inspect stderr.log and rerun after fixing the command or project setup."
    });
  }

  if (summary.metrics.outputBytes > 200_000 && !hasDiff) {
    recs.push({
      id: "large-output-no-diff",
      severity: "warning",
      title: "Large output with no code change",
      explanation: "The run produced a lot of terminal output but no git diff. This often means exploration, setup failure, or a loop dominated the run.",
      evidence: ["stdout.log", "stderr.log", "diff.patch"],
      suggestedFix: "Use a narrower prompt, add setup instructions, or ask the agent to stop after diagnosis before editing."
    });
  }

  if (summary.metrics.repeatedOutputLines.length > 0) {
    recs.push({
      id: "repeated-output",
      severity: "warning",
      title: "Repeated output patterns detected",
      explanation: "Several long output lines appeared repeatedly. This can indicate retry loops or commands printing the same failure.",
      evidence: summary.metrics.repeatedOutputLines.map((line) => `${line.count}x ${line.text}`),
      suggestedFix: "Check whether the agent reran an unchanged command. Add a project instruction that explains the correct test/build command."
    });
  }

  if (!summary.metrics.changedFiles && summary.exitCode === 0) {
    recs.push({
      id: "successful-no-change",
      severity: "info",
      title: "Successful run made no git-tracked changes",
      explanation: "The command completed successfully, but no tracked file changes were detected.",
      evidence: ["git status", "diff.patch"],
      suggestedFix: "For research tasks this is expected. For implementation tasks, ask the agent for a concrete patch target."
    });
  }

  if (summary.metrics.estimatedOutputTokens > 50_000) {
    recs.push({
      id: "high-output-token-estimate",
      severity: "warning",
      title: "High estimated output token volume",
      explanation: `The captured terminal output is roughly ${summary.metrics.estimatedOutputTokens.toLocaleString()} tokens. Even without model usage metadata, this is a useful proxy for noisy runs.`,
      evidence: ["stdout.log", "stderr.log"],
      suggestedFix: "Reduce verbose command output or configure the agent to summarize long logs before continuing."
    });
  }

  if (isCodexSummary(summary)) {
    const failedCalls = summary.toolCalls.filter((call) => call.exitCode !== undefined && call.exitCode !== 0);
    if (failedCalls.length > 0) {
      recs.push({
        id: "codex-failed-tools",
        severity: "critical",
        title: "Codex shell commands failed",
        explanation: `${failedCalls.length} Codex tool call${failedCalls.length === 1 ? "" : "s"} exited non-zero during this session.`,
        evidence: failedCalls.slice(0, 5).map((call) => `${call.exitCode}: ${call.command ?? call.tool}`),
        suggestedFix: "Fix the first failing command or encode the correct setup/test command in project instructions before asking the agent to continue."
      });
    }

    if (summary.tokenUsage?.contextWindowUsage !== undefined && summary.tokenUsage.contextWindowUsage >= 0.7) {
      recs.push({
        id: "codex-high-context",
        severity: summary.tokenUsage.contextWindowUsage >= 0.9 ? "critical" : "warning",
        title: "Codex context window is heavily used",
        explanation: `The imported session used about ${Math.round(summary.tokenUsage.contextWindowUsage * 100)}% of the reported model context window.`,
        evidence: [`totalTokens=${summary.tokenUsage.totalTokens}`, `modelContextWindow=${summary.tokenUsage.modelContextWindow}`],
        suggestedFix: "Start a fresh focused session or summarize findings before continuing broad exploration."
      });
    }
  }

  return recs;
}

export async function analyzeRun(runDir: string): Promise<RunSummary> {
  const manifest = JSON.parse(await readFile(join(runDir, "manifest.json"), "utf8")) as RunManifest;
  manifest.paths.reportShareJson ??= join(runDir, "report.share.json");
  manifest.paths.reportShareHtml ??= join(runDir, "report.share.html");
  const [stdout, stderr, diff, eventsRaw] = await Promise.all([
    readText(manifest.paths.stdoutLog),
    readText(manifest.paths.stderrLog),
    readText(join(runDir, "diff.patch")),
    readText(manifest.paths.events)
  ]);

  const events = parseEvents(eventsRaw);
  const toolCalls = toolCallsFromEvents(events);
  const modelUsage = modelUsageFromEvents(events);
  const tokenUsage = tokenUsageFromModelUsage(modelUsage);
  const phases = phasesFromEvents(events);
  const warnings = warningsFromEvents(events);
  const stats = diffStats(diff);
  const stdoutBytes = await fileSize(manifest.paths.stdoutLog);
  const stderrBytes = await fileSize(manifest.paths.stderrLog);
  const timeline = timelineFromEvents(events, manifest.startedAt);
  const durationMs = manifest.durationMs ?? 0;

  const baseSummary: Omit<RunSummary, "recommendations" | "wastePatterns"> = {
    runId: manifest.runId,
    cwd: manifest.cwd,
    command: manifest.command,
    agentHint: manifest.agentHint,
    adapter: manifest.adapter ?? {
      requested: manifest.agentHint ?? "generic",
      selected: manifest.agentHint ?? "generic",
      displayName: manifest.agentHint ?? "Generic CLI",
      capabilities: []
    },
    import: manifest.import,
    startedAt: manifest.startedAt,
    finishedAt: manifest.finishedAt,
    durationMs,
    exitCode: manifest.exitCode,
    signal: manifest.signal,
    metrics: {
      stdoutBytes,
      stderrBytes,
      outputBytes: stdoutBytes + stderrBytes,
      estimatedOutputTokens: estimateTokens(stdout + stderr),
      eventCount: events.length,
      stdoutChunks: events.filter((event) => event.type === "stdout").length,
      stderrChunks: events.filter((event) => event.type === "stderr").length,
      firstOutputMs: timeline.find((point) => point.type === "stdout" || point.type === "stderr")?.offsetMs,
      lastOutputMs: timeline.filter((point) => point.type === "stdout" || point.type === "stderr").at(-1)?.offsetMs,
      longestSilenceMs: longestSilenceMs(timeline, durationMs),
      diffAddedLines: stats.added,
      diffDeletedLines: stats.deleted,
      changedFiles: stats.files.length,
      diffFiles: stats.files,
      fileTypes: fileTypeStats(stats.files),
      repeatedOutputLines: repeatedLines(`${stdout}\n${stderr}`),
      toolCalls: toolCalls.length,
      modelUsageEvents: modelUsage.length,
      warnings: warnings.length
    },
    timeline,
    toolCalls,
    modelUsage,
    tokenUsage,
    phases,
    warnings,
    paths: manifest.paths
  };

  const wastePatterns = topWastePatterns(baseSummary);
  const summary: RunSummary = {
    ...baseSummary,
    wastePatterns,
    recommendations: makeRecommendations(baseSummary)
  };

  await writeFile(manifest.paths.reportJson, JSON.stringify(summary, null, 2), "utf8");
  return summary;
}
