import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Recommendation, RunManifest, RunSummary, TraceEvent } from "./types.js";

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

function diffStats(diff: string): { added: number; deleted: number; files: number } {
  const files = new Set<string>();
  let added = 0;
  let deleted = 0;

  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      files.add(line);
      continue;
    }
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) added += 1;
    if (line.startsWith("-")) deleted += 1;
  }

  return { added, deleted, files: files.size };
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

function makeRecommendations(summary: Omit<RunSummary, "recommendations">): Recommendation[] {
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

  return recs;
}

export async function analyzeRun(runDir: string): Promise<RunSummary> {
  const manifest = JSON.parse(await readFile(join(runDir, "manifest.json"), "utf8")) as RunManifest;
  const [stdout, stderr, diff, eventsRaw] = await Promise.all([
    readText(manifest.paths.stdoutLog),
    readText(manifest.paths.stderrLog),
    readText(join(runDir, "diff.patch")),
    readText(manifest.paths.events)
  ]);

  const events = parseEvents(eventsRaw);
  const stats = diffStats(diff);
  const stdoutBytes = await fileSize(manifest.paths.stdoutLog);
  const stderrBytes = await fileSize(manifest.paths.stderrLog);

  const baseSummary: Omit<RunSummary, "recommendations"> = {
    runId: manifest.runId,
    cwd: manifest.cwd,
    command: manifest.command,
    agentHint: manifest.agentHint,
    startedAt: manifest.startedAt,
    finishedAt: manifest.finishedAt,
    durationMs: manifest.durationMs ?? 0,
    exitCode: manifest.exitCode,
    signal: manifest.signal,
    metrics: {
      stdoutBytes,
      stderrBytes,
      outputBytes: stdoutBytes + stderrBytes,
      estimatedOutputTokens: estimateTokens(stdout + stderr),
      eventCount: events.length,
      diffAddedLines: stats.added,
      diffDeletedLines: stats.deleted,
      changedFiles: stats.files,
      repeatedOutputLines: repeatedLines(`${stdout}\n${stderr}`)
    },
    paths: manifest.paths
  };

  const summary: RunSummary = {
    ...baseSummary,
    recommendations: makeRecommendations(baseSummary)
  };

  await writeFile(manifest.paths.reportJson, JSON.stringify(summary, null, 2), "utf8");
  return summary;
}

