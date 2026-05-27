import { writeFile } from "node:fs/promises";
import type { Recommendation, RunSummary, TimelinePoint } from "./types.js";

export interface ReportOptions {
  shareSafe?: boolean;
}

function escapeHtml(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatMs(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${(seconds % 60).toFixed(0)}s`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatNumber(value: number | undefined): string {
  return value === undefined ? "" : value.toLocaleString();
}

function formatPercent(value: number | undefined): string {
  return value === undefined ? "" : `${(value * 100).toFixed(1)}%`;
}

function severityClass(recommendation: Recommendation): string {
  return `rec rec-${recommendation.severity}`;
}

function safePath(label: string): string {
  return `[local ${label}]`;
}

export function makeShareSafeSummary(summary: RunSummary): RunSummary {
  return {
    ...summary,
    cwd: "[redacted cwd]",
    command: [summary.command[0] ?? "[command]", "[args redacted]"],
    import: summary.import
      ? {
          ...summary.import,
          sourcePath: "[redacted source path]"
        }
      : undefined,
    timeline: summary.timeline.map((point) => ({
      ...point,
      preview: point.preview ? "[redacted output preview]" : undefined
    })),
    metrics: {
      ...summary.metrics,
      repeatedOutputLines: summary.metrics.repeatedOutputLines.map((line) => ({
        count: line.count,
        text: "[redacted repeated output]"
      })),
      diffFiles: summary.metrics.diffFiles.map((file) => ({
        ...file,
        path: "[redacted file path]"
      }))
    },
    toolCalls: summary.toolCalls.map((call) => ({
      ...call,
      command: call.command ? "[redacted command]" : undefined,
      cwd: call.cwd ? "[redacted cwd]" : undefined,
      preview: call.preview ? "[redacted output preview]" : undefined
    })),
    wastePatterns: summary.wastePatterns.map((pattern) => ({
      ...pattern,
      evidence: pattern.evidence.map(() => "[redacted evidence]")
    })),
    recommendations: summary.recommendations.map((rec) => ({
      ...rec,
      evidence: rec.evidence.map(() => "[redacted evidence]")
    })),
    paths: {
      runDir: safePath("run directory"),
      stdoutLog: safePath("stdout log"),
      stderrLog: safePath("stderr log"),
      events: safePath("events"),
      reportJson: safePath("report json"),
      reportHtml: safePath("report html"),
      reportShareJson: safePath("share json"),
      reportShareHtml: safePath("share html")
    }
  };
}

function timelineRows(points: TimelinePoint[]): string {
  return points
    .filter((point) => point.type === "stdout" || point.type === "stderr")
    .slice(0, 24)
    .map(
      (point) =>
        `<tr><td>${escapeHtml(formatMs(point.offsetMs))}</td><td>${escapeHtml(point.type)}</td><td>${point.bytes}</td><td><code>${escapeHtml(point.preview ?? "")}</code></td></tr>`
    )
    .join("");
}

export function renderHtmlReport(inputSummary: RunSummary, options: ReportOptions = {}): string {
  const summary = options.shareSafe ? makeShareSafeSummary(inputSummary) : inputSummary;
  const command = summary.command.map((part) => JSON.stringify(part)).join(" ");
  const modeLabel = options.shareSafe ? "Share-safe report" : "Full local report";
  const recs = summary.recommendations
    .map(
      (rec) => `
        <section class="${severityClass(rec)}">
          <div class="rec-head">
            <span>${escapeHtml(rec.severity.toUpperCase())}</span>
            <h3>${escapeHtml(rec.title)}</h3>
          </div>
          <p>${escapeHtml(rec.explanation)}</p>
          <p><strong>Suggested fix:</strong> ${escapeHtml(rec.suggestedFix)}</p>
          <details>
            <summary>Evidence</summary>
            <ul>${rec.evidence.map((item) => `<li><code>${escapeHtml(item)}</code></li>`).join("")}</ul>
          </details>
        </section>
      `
    )
    .join("");

  const repeatedRows = summary.metrics.repeatedOutputLines
    .map((line) => `<tr><td>${line.count}</td><td><code>${escapeHtml(line.text)}</code></td></tr>`)
    .join("");
  const wasteRows = summary.wastePatterns
    .map(
      (pattern) =>
        `<tr><td>${escapeHtml(pattern.severity)}</td><td>${escapeHtml(pattern.title)}</td><td>${escapeHtml(pattern.metric)}</td><td>${escapeHtml(pattern.impact)}</td></tr>`
    )
    .join("");
  const fileRows = summary.metrics.diffFiles
    .slice(0, 20)
    .map((file) => `<tr><td><code>${escapeHtml(file.path)}</code></td><td>${escapeHtml(file.extension)}</td><td>+${file.added}</td><td>-${file.deleted}</td></tr>`)
    .join("");
  const typeRows = summary.metrics.fileTypes
    .map((type) => `<tr><td><code>${escapeHtml(type.extension)}</code></td><td>${type.files}</td><td>+${type.added}</td><td>-${type.deleted}</td></tr>`)
    .join("");
  const streamRows = timelineRows(summary.timeline);
  const usageRows = summary.modelUsage
    .map(
      (usage) =>
        `<tr><td>${escapeHtml(usage.provider ?? "")}</td><td>${escapeHtml(usage.model ?? "")}</td><td>${formatNumber(usage.inputTokens)}</td><td>${formatNumber(usage.cachedInputTokens)}</td><td>${formatNumber(usage.outputTokens)}</td><td>${formatNumber(usage.reasoningOutputTokens)}</td><td>${formatNumber(usage.totalTokens)}</td><td>${formatNumber(usage.modelContextWindow)}</td><td>${formatNumber(usage.lastTotalTokens)}</td></tr>`
    )
    .join("");
  const toolRows = summary.toolCalls
    .slice(0, 30)
    .map(
      (call) =>
        `<tr><td>${escapeHtml(call.tool)}</td><td><code>${escapeHtml(call.command ?? "")}</code></td><td><code>${escapeHtml(call.cwd ?? "")}</code></td><td>${call.durationMs ?? ""}</td><td>${call.exitCode ?? ""}</td><td>${escapeHtml(call.status ?? "")}</td><td>${call.outputBytes ? escapeHtml(formatBytes(call.outputBytes)) : ""}</td><td><code>${escapeHtml(call.preview ?? "")}</code></td><td>${escapeHtml(call.source)}</td></tr>`
    )
    .join("");
  const tokenUsage = summary.tokenUsage;
  const tokenSection = tokenUsage
    ? `
    <h2>Codex Token Summary</h2>
    <section class="grid" aria-label="Token usage metrics">
      <div class="metric"><span>Total Tokens</span><strong>${tokenUsage.totalTokens.toLocaleString()}</strong></div>
      <div class="metric"><span>Input Tokens</span><strong>${tokenUsage.inputTokens.toLocaleString()}</strong></div>
      <div class="metric"><span>Cached Input</span><strong>${tokenUsage.cachedInputTokens.toLocaleString()}</strong></div>
      <div class="metric"><span>Cache Ratio</span><strong>${escapeHtml(formatPercent(tokenUsage.cacheRatio)) || "n/a"}</strong></div>
      <div class="metric"><span>Output Tokens</span><strong>${tokenUsage.outputTokens.toLocaleString()}</strong></div>
      <div class="metric"><span>Reasoning Tokens</span><strong>${tokenUsage.reasoningOutputTokens.toLocaleString()}</strong></div>
      <div class="metric"><span>Context Window</span><strong>${formatNumber(tokenUsage.modelContextWindow) || "n/a"}</strong></div>
      <div class="metric"><span>Context Used</span><strong>${escapeHtml(formatPercent(tokenUsage.contextWindowUsage)) || "n/a"}</strong></div>
      <div class="metric"><span>Last Turn Total</span><strong>${formatNumber(tokenUsage.lastTotalTokens) || "n/a"}</strong></div>
      <div class="metric"><span>Last Turn Input</span><strong>${formatNumber(tokenUsage.lastInputTokens) || "n/a"}</strong></div>
      <div class="metric"><span>Last Turn Cached</span><strong>${formatNumber(tokenUsage.lastCachedInputTokens) || "n/a"}</strong></div>
      <div class="metric"><span>Usage Events</span><strong>${tokenUsage.eventCount}</strong></div>
    </section>`
    : "";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Agent Cost Report - ${escapeHtml(summary.runId)}</title>
  <style>
    :root {
      color-scheme: light;
      --bg: #f7f7f4;
      --panel: #ffffff;
      --ink: #161616;
      --muted: #62665f;
      --line: #deded8;
      --accent: #0f766e;
      --warn: #a16207;
      --danger: #b91c1c;
      --info: #2563eb;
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
      max-width: 1120px;
      margin: 0 auto;
      padding: 40px 24px 64px;
    }
    header {
      display: grid;
      gap: 12px;
      margin-bottom: 28px;
    }
    h1 {
      margin: 0;
      font-size: 34px;
      line-height: 1.12;
      letter-spacing: 0;
    }
    h2 {
      margin: 32px 0 12px;
      font-size: 20px;
      letter-spacing: 0;
    }
    code {
      font-family: "SFMono-Regular", Consolas, monospace;
      font-size: 0.92em;
    }
    .muted { color: var(--muted); }
    .command {
      padding: 12px 14px;
      background: #20211f;
      color: #f7f7f4;
      border-radius: 6px;
      overflow-x: auto;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 12px;
    }
    .metric, .rec, .panel {
      background: var(--panel);
      border: 1px solid var(--line);
      border-radius: 8px;
      padding: 16px;
    }
    .metric span {
      display: block;
      color: var(--muted);
      font-size: 13px;
      margin-bottom: 8px;
    }
    .metric strong {
      display: block;
      font-size: 24px;
    }
    .badge {
      display: inline-flex;
      width: fit-content;
      padding: 4px 8px;
      border: 1px solid var(--line);
      border-radius: 999px;
      background: #ffffff;
      color: var(--muted);
      font-size: 12px;
      font-weight: 700;
    }
    .rec {
      margin-bottom: 10px;
      border-left: 4px solid var(--info);
    }
    .rec-warning { border-left-color: var(--warn); }
    .rec-critical { border-left-color: var(--danger); }
    .rec-head {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .rec-head span {
      color: var(--muted);
      font-size: 12px;
      font-weight: 700;
    }
    .rec h3 {
      margin: 0;
      font-size: 17px;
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
      padding: 10px 12px;
      border-bottom: 1px solid var(--line);
      text-align: left;
      vertical-align: top;
    }
    th {
      color: var(--muted);
      font-size: 13px;
      font-weight: 700;
    }
    tr:last-child td { border-bottom: 0; }
    @media (max-width: 780px) {
      main { padding: 28px 16px 48px; }
      .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    @media (max-width: 520px) {
      .grid { grid-template-columns: 1fr; }
      h1 { font-size: 28px; }
    }
  </style>
</head>
<body>
  <main>
    <header>
      <p class="muted">Agent Cost Profiler</p>
      <span class="badge">${escapeHtml(modeLabel)}</span>
      <h1>${escapeHtml(summary.runId)}</h1>
      <div class="command"><code>${escapeHtml(command)}</code></div>
      <p class="muted">cwd: <code>${escapeHtml(summary.cwd)}</code> · adapter: <code>${escapeHtml(summary.adapter.selected)}</code>${summary.adapter.fallbackReason ? ` · fallback: ${escapeHtml(summary.adapter.fallbackReason)}` : ""}</p>
    </header>

    <section class="grid" aria-label="Run metrics">
      <div class="metric"><span>Duration</span><strong>${escapeHtml(formatMs(summary.durationMs))}</strong></div>
      <div class="metric"><span>Exit</span><strong>${summary.exitCode ?? "signal"}</strong></div>
      <div class="metric"><span>Output</span><strong>${escapeHtml(formatBytes(summary.metrics.outputBytes))}</strong></div>
      <div class="metric"><span>Est. Output Tokens</span><strong>${summary.metrics.estimatedOutputTokens.toLocaleString()}</strong></div>
      <div class="metric"><span>Longest Silence</span><strong>${escapeHtml(formatMs(summary.metrics.longestSilenceMs))}</strong></div>
      <div class="metric"><span>Output Chunks</span><strong>${summary.metrics.stdoutChunks + summary.metrics.stderrChunks}</strong></div>
      <div class="metric"><span>Changed Files</span><strong>${summary.metrics.changedFiles}</strong></div>
      <div class="metric"><span>Diff Added</span><strong>+${summary.metrics.diffAddedLines}</strong></div>
      <div class="metric"><span>Diff Deleted</span><strong>-${summary.metrics.diffDeletedLines}</strong></div>
      <div class="metric"><span>Events</span><strong>${summary.metrics.eventCount}</strong></div>
      <div class="metric"><span>Tool Calls</span><strong>${summary.metrics.toolCalls}</strong></div>
      <div class="metric"><span>Model Usage</span><strong>${summary.metrics.modelUsageEvents}</strong></div>
      <div class="metric"><span>Warnings</span><strong>${summary.metrics.warnings}</strong></div>
    </section>

    ${tokenSection}

    <h2>Top Waste Patterns</h2>
    ${
      wasteRows
        ? `<table><thead><tr><th>Severity</th><th>Pattern</th><th>Metric</th><th>Impact</th></tr></thead><tbody>${wasteRows}</tbody></table>`
        : '<section class="panel"><p>No obvious waste patterns detected in this run.</p></section>'
    }

    <h2>Recommendations</h2>
    ${recs || '<section class="panel"><p>No obvious waste patterns detected in this run.</p></section>'}

    <h2>Timeline</h2>
    ${
      streamRows
        ? `<table><thead><tr><th>Offset</th><th>Stream</th><th>Bytes</th><th>Preview</th></tr></thead><tbody>${streamRows}</tbody></table>`
        : '<section class="panel"><p>No stdout/stderr chunks were captured.</p></section>'
    }

    <h2>Model Usage</h2>
    ${
      usageRows
        ? `<table><thead><tr><th>Provider</th><th>Model</th><th>Input</th><th>Cached</th><th>Output</th><th>Reasoning</th><th>Total</th><th>Context Window</th><th>Last Total</th></tr></thead><tbody>${usageRows}</tbody></table>`
        : '<section class="panel"><p>No model usage events were captured.</p></section>'
    }

    <h2>Tool Calls</h2>
    ${
      toolRows
        ? `<table><thead><tr><th>Tool</th><th>Command</th><th>Cwd</th><th>Duration ms</th><th>Exit</th><th>Status</th><th>Output</th><th>Preview</th><th>Source</th></tr></thead><tbody>${toolRows}</tbody></table>`
        : '<section class="panel"><p>No tool call events were captured.</p></section>'
    }

    <h2>Repeated Output</h2>
    ${
      repeatedRows
        ? `<table><thead><tr><th>Count</th><th>Line</th></tr></thead><tbody>${repeatedRows}</tbody></table>`
        : '<section class="panel"><p>No repeated long output lines detected.</p></section>'
    }

    <h2>Diff Files</h2>
    ${
      fileRows
        ? `<table><thead><tr><th>Path</th><th>Type</th><th>Added</th><th>Deleted</th></tr></thead><tbody>${fileRows}</tbody></table>`
        : '<section class="panel"><p>No tracked diff was detected.</p></section>'
    }

    <h2>File Types</h2>
    ${
      typeRows
        ? `<table><thead><tr><th>Extension</th><th>Files</th><th>Added</th><th>Deleted</th></tr></thead><tbody>${typeRows}</tbody></table>`
        : '<section class="panel"><p>No file type changes were detected.</p></section>'
    }

    <h2>Artifacts</h2>
    <table>
      <tbody>
        <tr><th>Report JSON</th><td><code>${escapeHtml(summary.paths.reportJson)}</code></td></tr>
        <tr><th>Stdout</th><td><code>${escapeHtml(summary.paths.stdoutLog)}</code></td></tr>
        <tr><th>Stderr</th><td><code>${escapeHtml(summary.paths.stderrLog)}</code></td></tr>
        <tr><th>Events</th><td><code>${escapeHtml(summary.paths.events)}</code></td></tr>
      </tbody>
    </table>
  </main>
</body>
</html>`;
}

export async function writeHtmlReport(summary: RunSummary, options: ReportOptions = {}): Promise<void> {
  const reportPath = options.shareSafe ? summary.paths.reportShareHtml : summary.paths.reportHtml;
  await writeFile(reportPath, renderHtmlReport(summary, options), "utf8");
}

export async function writeShareSafeJson(summary: RunSummary): Promise<void> {
  await writeFile(summary.paths.reportShareJson, JSON.stringify(makeShareSafeSummary(summary), null, 2), "utf8");
}
