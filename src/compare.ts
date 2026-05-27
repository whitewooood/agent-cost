import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { analyzeRun } from "./analyze.js";
import { createCompareDir } from "./paths.js";
import type { CompareSummary, RunDelta, RunSummary } from "./types.js";

function escapeHtml(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatMs(ms: number): string {
  const absolute = Math.abs(ms);
  const sign = ms > 0 ? "+" : ms < 0 ? "-" : "";
  if (absolute < 1000) return `${sign}${absolute}ms`;
  const seconds = absolute / 1000;
  if (seconds < 60) return `${sign}${seconds.toFixed(1)}s`;
  const minutes = Math.floor(seconds / 60);
  return `${sign}${minutes}m ${(seconds % 60).toFixed(0)}s`;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${(seconds % 60).toFixed(0)}s`;
}

function formatBytes(bytes: number): string {
  const absolute = Math.abs(bytes);
  const sign = bytes > 0 ? "+" : bytes < 0 ? "-" : "";
  if (absolute < 1024) return `${sign}${absolute} B`;
  if (absolute < 1024 * 1024) return `${sign}${(absolute / 1024).toFixed(1)} KB`;
  return `${sign}${(absolute / 1024 / 1024).toFixed(1)} MB`;
}

function formatBytesAbsolute(bytes: number): string {
  const absolute = Math.abs(bytes);
  if (absolute < 1024) return `${absolute} B`;
  if (absolute < 1024 * 1024) return `${(absolute / 1024).toFixed(1)} KB`;
  return `${(absolute / 1024 / 1024).toFixed(1)} MB`;
}

function formatNumberDelta(value: number): string {
  return `${value > 0 ? "+" : ""}${value.toLocaleString()}`;
}

function formatRatio(value: number | undefined): string {
  return value === undefined ? "n/a" : `${(value * 100).toFixed(1)}%`;
}

function formatRatioDelta(value: number): string {
  return `${value > 0 ? "+" : ""}${(value * 100).toFixed(1)}pp`;
}

function failedToolCalls(summary: RunSummary): number {
  return summary.toolCalls.filter((call) => call.exitCode !== undefined && call.exitCode !== 0).length;
}

function commandCount(summary: RunSummary): number {
  return summary.toolCalls.filter((call) => call.command).length;
}

function delta(baseline: RunSummary, candidate: RunSummary): RunDelta {
  return {
    durationMs: candidate.durationMs - baseline.durationMs,
    outputBytes: candidate.metrics.outputBytes - baseline.metrics.outputBytes,
    estimatedOutputTokens: candidate.metrics.estimatedOutputTokens - baseline.metrics.estimatedOutputTokens,
    inputTokens: (candidate.tokenUsage?.inputTokens ?? 0) - (baseline.tokenUsage?.inputTokens ?? 0),
    cachedInputTokens: (candidate.tokenUsage?.cachedInputTokens ?? 0) - (baseline.tokenUsage?.cachedInputTokens ?? 0),
    outputTokens: (candidate.tokenUsage?.outputTokens ?? 0) - (baseline.tokenUsage?.outputTokens ?? 0),
    reasoningOutputTokens: (candidate.tokenUsage?.reasoningOutputTokens ?? 0) - (baseline.tokenUsage?.reasoningOutputTokens ?? 0),
    totalTokens: (candidate.tokenUsage?.totalTokens ?? 0) - (baseline.tokenUsage?.totalTokens ?? 0),
    cacheRatio: (candidate.tokenUsage?.cacheRatio ?? 0) - (baseline.tokenUsage?.cacheRatio ?? 0),
    failedToolCalls: failedToolCalls(candidate) - failedToolCalls(baseline),
    commandCount: commandCount(candidate) - commandCount(baseline),
    changedFiles: candidate.metrics.changedFiles - baseline.metrics.changedFiles,
    diffAddedLines: candidate.metrics.diffAddedLines - baseline.metrics.diffAddedLines,
    diffDeletedLines: candidate.metrics.diffDeletedLines - baseline.metrics.diffDeletedLines,
    repeatedPatterns: candidate.metrics.repeatedOutputLines.length - baseline.metrics.repeatedOutputLines.length,
    wastePatterns: candidate.wastePatterns.length - baseline.wastePatterns.length,
    longestSilenceMs: candidate.metrics.longestSilenceMs - baseline.metrics.longestSilenceMs
  };
}

function percentChange(before: number, after: number): number | undefined {
  if (before === 0) return undefined;
  return ((after - before) / before) * 100;
}

function describeChanges(baseline: RunSummary, candidate: RunSummary, runDelta: RunDelta): { improvements: string[]; regressions: string[] } {
  const improvements: string[] = [];
  const regressions: string[] = [];
  const tokenPct = percentChange(baseline.metrics.estimatedOutputTokens, candidate.metrics.estimatedOutputTokens);
  const outputPct = percentChange(baseline.metrics.outputBytes, candidate.metrics.outputBytes);

  if (runDelta.estimatedOutputTokens < 0) {
    improvements.push(`Estimated output tokens decreased by ${Math.abs(runDelta.estimatedOutputTokens).toLocaleString()}${tokenPct ? ` (${Math.abs(tokenPct).toFixed(1)}%)` : ""}.`);
  } else if (runDelta.estimatedOutputTokens > 0) {
    regressions.push(`Estimated output tokens increased by ${runDelta.estimatedOutputTokens.toLocaleString()}${tokenPct ? ` (${tokenPct.toFixed(1)}%)` : ""}.`);
  }

  if (runDelta.outputBytes < 0) {
    improvements.push(`Captured terminal output decreased by ${formatBytesAbsolute(runDelta.outputBytes)}${outputPct ? ` (${Math.abs(outputPct).toFixed(1)}%)` : ""}.`);
  } else if (runDelta.outputBytes > 0) {
    regressions.push(`Captured terminal output increased by ${formatBytes(runDelta.outputBytes)}${outputPct ? ` (${outputPct.toFixed(1)}%)` : ""}.`);
  }

  if (runDelta.totalTokens < 0) {
    improvements.push(`Total model tokens decreased by ${Math.abs(runDelta.totalTokens).toLocaleString()}.`);
  } else if (runDelta.totalTokens > 0) {
    regressions.push(`Total model tokens increased by ${runDelta.totalTokens.toLocaleString()}.`);
  }

  if (runDelta.cacheRatio > 0.01) {
    improvements.push(`Cache ratio improved by ${formatRatioDelta(runDelta.cacheRatio)}.`);
  } else if (runDelta.cacheRatio < -0.01) {
    regressions.push(`Cache ratio decreased by ${formatRatioDelta(runDelta.cacheRatio)}.`);
  }

  if (runDelta.failedToolCalls < 0) {
    improvements.push(`Failed tool calls decreased by ${Math.abs(runDelta.failedToolCalls)}.`);
  } else if (runDelta.failedToolCalls > 0) {
    regressions.push(`Failed tool calls increased by ${runDelta.failedToolCalls}.`);
  }

  if (runDelta.commandCount < 0) {
    improvements.push(`Shell/tool command count decreased by ${Math.abs(runDelta.commandCount)}.`);
  } else if (runDelta.commandCount > 0) {
    regressions.push(`Shell/tool command count increased by ${runDelta.commandCount}.`);
  }

  if (runDelta.repeatedPatterns < 0) {
    improvements.push(`Repeated output patterns decreased by ${Math.abs(runDelta.repeatedPatterns)}.`);
  } else if (runDelta.repeatedPatterns > 0) {
    regressions.push(`Repeated output patterns increased by ${runDelta.repeatedPatterns}.`);
  }

  if (runDelta.wastePatterns < 0) {
    improvements.push(`Top waste patterns decreased by ${Math.abs(runDelta.wastePatterns)}.`);
  } else if (runDelta.wastePatterns > 0) {
    regressions.push(`Top waste patterns increased by ${runDelta.wastePatterns}.`);
  }

  if (candidate.exitCode === 0 && baseline.exitCode !== 0) {
    improvements.push("Candidate run succeeded while baseline failed.");
  } else if (candidate.exitCode !== 0 && baseline.exitCode === 0) {
    regressions.push("Candidate run failed while baseline succeeded.");
  }

  return { improvements, regressions };
}

export async function compareRuns(cwd: string, baselineRunDir: string, candidateRunDir: string): Promise<CompareSummary> {
  const [baseline, candidate] = await Promise.all([analyzeRun(baselineRunDir), analyzeRun(candidateRunDir)]);
  const { compareDir } = await createCompareDir(cwd, baseline.runId, candidate.runId);
  const runDelta = delta(baseline, candidate);
  const changes = describeChanges(baseline, candidate, runDelta);
  const summary: CompareSummary = {
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    baseline,
    candidate,
    delta: runDelta,
    improvements: changes.improvements,
    regressions: changes.regressions,
    paths: {
      compareDir,
      compareJson: join(compareDir, "compare.json"),
      compareHtml: join(compareDir, "compare.html")
    }
  };

  await writeFile(summary.paths.compareJson, JSON.stringify(summary, null, 2), "utf8");
  await writeFile(summary.paths.compareHtml, renderCompareHtml(summary), "utf8");
  return summary;
}

function metricRow(label: string, baseline: string, candidate: string, change: string): string {
  return `<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(baseline)}</td><td>${escapeHtml(candidate)}</td><td>${escapeHtml(change)}</td></tr>`;
}

export function renderCompareHtml(summary: CompareSummary): string {
  const rows = [
    metricRow("Duration", formatDuration(summary.baseline.durationMs), formatDuration(summary.candidate.durationMs), formatMs(summary.delta.durationMs)),
    metricRow("Output", formatBytes(summary.baseline.metrics.outputBytes), formatBytes(summary.candidate.metrics.outputBytes), formatBytes(summary.delta.outputBytes)),
    metricRow(
      "Est. output tokens",
      summary.baseline.metrics.estimatedOutputTokens.toLocaleString(),
      summary.candidate.metrics.estimatedOutputTokens.toLocaleString(),
      formatNumberDelta(summary.delta.estimatedOutputTokens)
    ),
    ...(summary.baseline.tokenUsage || summary.candidate.tokenUsage
      ? [
          metricRow(
            "Total model tokens",
            (summary.baseline.tokenUsage?.totalTokens ?? 0).toLocaleString(),
            (summary.candidate.tokenUsage?.totalTokens ?? 0).toLocaleString(),
            formatNumberDelta(summary.delta.totalTokens)
          ),
          metricRow(
            "Input tokens",
            (summary.baseline.tokenUsage?.inputTokens ?? 0).toLocaleString(),
            (summary.candidate.tokenUsage?.inputTokens ?? 0).toLocaleString(),
            formatNumberDelta(summary.delta.inputTokens)
          ),
          metricRow(
            "Cached input tokens",
            (summary.baseline.tokenUsage?.cachedInputTokens ?? 0).toLocaleString(),
            (summary.candidate.tokenUsage?.cachedInputTokens ?? 0).toLocaleString(),
            formatNumberDelta(summary.delta.cachedInputTokens)
          ),
          metricRow(
            "Output tokens",
            (summary.baseline.tokenUsage?.outputTokens ?? 0).toLocaleString(),
            (summary.candidate.tokenUsage?.outputTokens ?? 0).toLocaleString(),
            formatNumberDelta(summary.delta.outputTokens)
          ),
          metricRow(
            "Reasoning tokens",
            (summary.baseline.tokenUsage?.reasoningOutputTokens ?? 0).toLocaleString(),
            (summary.candidate.tokenUsage?.reasoningOutputTokens ?? 0).toLocaleString(),
            formatNumberDelta(summary.delta.reasoningOutputTokens)
          ),
          metricRow("Cache ratio", formatRatio(summary.baseline.tokenUsage?.cacheRatio), formatRatio(summary.candidate.tokenUsage?.cacheRatio), formatRatioDelta(summary.delta.cacheRatio))
        ]
      : []),
    metricRow("Failed tool calls", String(failedToolCalls(summary.baseline)), String(failedToolCalls(summary.candidate)), formatNumberDelta(summary.delta.failedToolCalls)),
    metricRow("Command count", String(commandCount(summary.baseline)), String(commandCount(summary.candidate)), formatNumberDelta(summary.delta.commandCount)),
    metricRow("Changed files", String(summary.baseline.metrics.changedFiles), String(summary.candidate.metrics.changedFiles), `${summary.delta.changedFiles > 0 ? "+" : ""}${summary.delta.changedFiles}`),
    metricRow("Diff added", `+${summary.baseline.metrics.diffAddedLines}`, `+${summary.candidate.metrics.diffAddedLines}`, `${summary.delta.diffAddedLines > 0 ? "+" : ""}${summary.delta.diffAddedLines}`),
    metricRow("Diff deleted", `-${summary.baseline.metrics.diffDeletedLines}`, `-${summary.candidate.metrics.diffDeletedLines}`, `${summary.delta.diffDeletedLines > 0 ? "+" : ""}${summary.delta.diffDeletedLines}`),
    metricRow("Waste patterns", String(summary.baseline.wastePatterns.length), String(summary.candidate.wastePatterns.length), `${summary.delta.wastePatterns > 0 ? "+" : ""}${summary.delta.wastePatterns}`),
    metricRow("Longest silence", formatDuration(summary.baseline.metrics.longestSilenceMs), formatDuration(summary.candidate.metrics.longestSilenceMs), formatMs(summary.delta.longestSilenceMs))
  ].join("");

  const improvements = summary.improvements.map((item) => `<li>${escapeHtml(item)}</li>`).join("");
  const regressions = summary.regressions.map((item) => `<li>${escapeHtml(item)}</li>`).join("");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Agent Cost Compare</title>
  <style>
    :root {
      --bg: #f7f7f4;
      --panel: #ffffff;
      --ink: #161616;
      --muted: #62665f;
      --line: #deded8;
      --good: #0f766e;
      --bad: #b91c1c;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: var(--bg);
      color: var(--ink);
      line-height: 1.5;
    }
    main {
      max-width: 1080px;
      margin: 0 auto;
      padding: 40px 24px 64px;
    }
    h1 { margin: 0 0 8px; font-size: 34px; line-height: 1.12; letter-spacing: 0; }
    h2 { margin: 32px 0 12px; font-size: 20px; letter-spacing: 0; }
    code { font-family: "SFMono-Regular", Consolas, monospace; font-size: 0.92em; }
    .muted { color: var(--muted); }
    .panel {
      background: var(--panel);
      border: 1px solid var(--line);
      border-radius: 8px;
      padding: 16px;
      margin-bottom: 12px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      background: var(--panel);
      border: 1px solid var(--line);
      border-radius: 8px;
      overflow: hidden;
    }
    th, td {
      padding: 11px 12px;
      border-bottom: 1px solid var(--line);
      text-align: left;
      vertical-align: top;
    }
    th { color: var(--muted); font-size: 13px; }
    tr:last-child td, tr:last-child th { border-bottom: 0; }
    .good { border-left: 4px solid var(--good); }
    .bad { border-left: 4px solid var(--bad); }
  </style>
</head>
<body>
  <main>
    <p class="muted">Agent Cost Profiler</p>
    <h1>Run Compare</h1>
    <p class="muted">Baseline <code>${escapeHtml(summary.baseline.runId)}</code> vs Candidate <code>${escapeHtml(summary.candidate.runId)}</code></p>

    <h2>Metrics</h2>
    <table>
      <thead><tr><th>Metric</th><th>Baseline</th><th>Candidate</th><th>Delta</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>

    <h2>Improvements</h2>
    <section class="panel good">${improvements ? `<ul>${improvements}</ul>` : "<p>No clear improvements detected.</p>"}</section>

    <h2>Regressions</h2>
    <section class="panel bad">${regressions ? `<ul>${regressions}</ul>` : "<p>No clear regressions detected.</p>"}</section>

    <h2>Artifacts</h2>
    <table>
      <tbody>
        <tr><th>Compare JSON</th><td><code>${escapeHtml(summary.paths.compareJson)}</code></td></tr>
        <tr><th>Baseline report</th><td><code>${escapeHtml(summary.baseline.paths.reportHtml)}</code></td></tr>
        <tr><th>Candidate report</th><td><code>${escapeHtml(summary.candidate.paths.reportHtml)}</code></td></tr>
      </tbody>
    </table>
  </main>
</body>
</html>`;
}
