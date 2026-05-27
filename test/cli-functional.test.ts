import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";
import { analyzeRun } from "../src/analyze.js";

const execFileAsync = promisify(execFile);
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const cliPath = join(repoRoot, "dist", "cli.js");

async function run(command: string, args: string[], cwd: string): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync(command, args, {
    cwd,
    maxBuffer: 20 * 1024 * 1024
  });
}

async function git(args: string[], cwd: string): Promise<void> {
  await run("git", args, cwd);
}

async function createGitFixture(): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), "agent-cost-test-"));
  await git(["init", "-q"], cwd);
  await git(["config", "user.email", "test@example.com"], cwd);
  await git(["config", "user.name", "Agent Cost Test"], cwd);
  await writeFile(join(cwd, "sample.txt"), "one\n", "utf8");
  await git(["add", "sample.txt"], cwd);
  await git(["commit", "-q", "-m", "initial"], cwd);
  return cwd;
}

async function latestRunId(cwd: string): Promise<string> {
  const latest = JSON.parse(await readFile(join(cwd, ".agent-cost", "latest.json"), "utf8")) as { runId: string };
  return latest.runId;
}

async function readRunJson<T>(cwd: string, runId: string, file: string): Promise<T> {
  return JSON.parse(await readFile(join(cwd, ".agent-cost", "runs", runId, file), "utf8")) as T;
}

test("CLI exposes adapter capabilities and doctor adapter diagnostics", async () => {
  const cwd = await createGitFixture();
  const adapters = await run(process.execPath, [cliPath, "adapters"], cwd);
  assert.match(adapters.stdout, /generic \(stable\)/);
  assert.match(adapters.stdout, /codex \(experimental\)/);
  assert.match(adapters.stdout, /model-usage/);

  const doctor = await run(process.execPath, [cliPath, "doctor", "--adapters"], cwd);
  assert.match(doctor.stdout, /agent-cost doctor/);
  assert.match(doctor.stdout, /adapters:/);
  assert.match(doctor.stdout, /stream-timeline/);
});

test("CLI captures run attribution, share-safe reports, compare deltas, and adapter selection", async () => {
  const cwd = await createGitFixture();

  await run(
    process.execPath,
    [
      cliPath,
      "run",
      "--adapter",
      "generic",
      "--",
      process.execPath,
      "-e",
      "const fs=require('fs'); for(let i=0;i<4;i++) console.log('Repeated diagnostic line: editing sample file'); fs.appendFileSync('sample.txt','two\\n');"
    ],
    cwd
  );
  const noisyRun = await latestRunId(cwd);
  await run(process.execPath, [cliPath, "report", noisyRun], cwd);
  await run(process.execPath, [cliPath, "report", "--share-safe", noisyRun], cwd);

  await run(process.execPath, [cliPath, "run", "--", process.execPath, "-e", "console.log('clean run without file edit')"], cwd);
  const cleanRun = await latestRunId(cwd);
  await run(process.execPath, [cliPath, "report", cleanRun], cwd);
  await run(process.execPath, [cliPath, "compare", noisyRun, cleanRun], cwd);

  const noisyReport = await readRunJson<any>(cwd, noisyRun, "report.json");
  const cleanReport = await readRunJson<any>(cwd, cleanRun, "report.json");
  const shareSafeReport = await readRunJson<any>(cwd, noisyRun, "report.share.json");
  const compareDirs = (await readdir(join(cwd, ".agent-cost", "compares"))).sort();
  const compareReport = JSON.parse(
    await readFile(join(cwd, ".agent-cost", "compares", compareDirs.at(-1)!, "compare.json"), "utf8")
  ) as any;

  assert.equal(noisyReport.metrics.changedFiles, 1);
  assert.equal(noisyReport.adapter.selected, "generic");
  assert.equal(noisyReport.adapter.requested, "generic");
  assert.equal(noisyReport.metrics.diffAddedLines, 1);
  assert.equal(noisyReport.metrics.diffFiles[0].path, "sample.txt");
  assert.equal(noisyReport.metrics.stdoutChunks > 0, true);
  assert.equal(typeof noisyReport.timeline.find((point: any) => point.type === "stdout")?.offsetMs, "number");
  assert.equal(noisyReport.wastePatterns.some((pattern: any) => pattern.id === "repeated-output"), true);

  assert.equal(cleanReport.metrics.changedFiles, 0);
  assert.equal(cleanReport.metrics.diffAddedLines, 0);

  assert.equal(shareSafeReport.cwd, "[redacted cwd]");
  assert.deepEqual(shareSafeReport.command, [process.execPath, "[args redacted]"]);
  assert.equal(shareSafeReport.metrics.diffFiles[0].path, "[redacted file path]");
  assert.equal(shareSafeReport.timeline.find((point: any) => point.preview)?.preview, "[redacted output preview]");

  assert.equal(compareReport.delta.changedFiles, -1);
  assert.equal(compareReport.delta.diffAddedLines, -1);
  assert.equal(compareReport.delta.repeatedPatterns, -1);
  assert.equal(typeof compareReport.delta.estimatedOutputTokens, "number");
  assert.equal(compareReport.improvements.some((item: string) => item.includes("Estimated output tokens decreased")), true);
});

test("unknown adapter falls back to generic and records a warning", async () => {
  const cwd = await createGitFixture();
  await run(process.execPath, [cliPath, "run", "--adapter", "missing-adapter", "--", process.execPath, "-e", "console.log('fallback')"], cwd);
  const runId = await latestRunId(cwd);
  await run(process.execPath, [cliPath, "report", runId], cwd);
  const report = await readRunJson<any>(cwd, runId, "report.json");

  assert.equal(report.adapter.requested, "missing-adapter");
  assert.equal(report.adapter.selected, "generic");
  assert.match(report.adapter.fallbackReason, /Unknown adapter/);
  assert.equal(report.metrics.warnings > 0, true);
  assert.equal(report.warnings.some((warning: any) => warning.message.includes("Unknown adapter")), true);
});

test("explicit Codex adapter records selected adapter and telemetry warning", async () => {
  const cwd = await createGitFixture();
  await run(process.execPath, [cliPath, "run", "--adapter", "codex", "--", process.execPath, "-e", "console.log('codex adapter smoke')"], cwd);
  const runId = await latestRunId(cwd);
  await run(process.execPath, [cliPath, "report", runId], cwd);
  const report = await readRunJson<any>(cwd, runId, "report.json");

  assert.equal(report.adapter.requested, "codex");
  assert.equal(report.adapter.selected, "codex");
  assert.equal(report.warnings.some((warning: any) => warning.message.includes("not auto-linked yet")), true);
});

test("analyzer normalizes tool, model, phase, and warning events", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "agent-cost-events-"));
  const runId = "synthetic-run";
  const runDir = join(cwd, ".agent-cost", "runs", runId);
  await mkdir(runDir, { recursive: true });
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
  await writeFile(paths.stdoutLog, "", "utf8");
  await writeFile(paths.stderrLog, "", "utf8");
  await writeFile(join(runDir, "diff.patch"), "", "utf8");
  await writeFile(
    join(runDir, "manifest.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        runId,
        startedAt: "2026-05-27T00:00:00.000Z",
        finishedAt: "2026-05-27T00:00:01.000Z",
        durationMs: 1000,
        cwd,
        command: ["synthetic"],
        agentHint: "generic",
        adapter: {
          requested: "generic",
          selected: "generic",
          displayName: "Generic CLI",
          capabilities: []
        },
        exitCode: 0,
        signal: null,
        paths
      },
      null,
      2
    ),
    "utf8"
  );
  const events = [
    { schemaVersion: 1, id: "e1", runId, ts: "2026-05-27T00:00:00.100Z", source: "test", type: "phase_started", data: { name: "explore" } },
    { schemaVersion: 1, id: "e2", runId, ts: "2026-05-27T00:00:00.200Z", source: "test", type: "tool_call", data: { tool: "shell", command: "npm test", durationMs: 50, exitCode: 0 } },
    { schemaVersion: 1, id: "e3", runId, ts: "2026-05-27T00:00:00.300Z", source: "test", type: "model_usage", data: { provider: "openai", model: "gpt-test", inputTokens: 10, outputTokens: 3, totalTokens: 13 } },
    { schemaVersion: 1, id: "e4", runId, ts: "2026-05-27T00:00:00.400Z", source: "test", type: "warning", data: { message: "synthetic warning" } },
    { schemaVersion: 1, id: "e5", runId, ts: "2026-05-27T00:00:00.500Z", source: "test", type: "phase_finished", data: { name: "explore" } }
  ];
  await writeFile(paths.events, `${events.map((event) => JSON.stringify(event)).join("\n")}\n`, "utf8");

  const summary = await analyzeRun(runDir);
  assert.equal(summary.metrics.toolCalls, 1);
  assert.equal(summary.toolCalls[0].command, "npm test");
  assert.equal(summary.metrics.modelUsageEvents, 1);
  assert.equal(summary.modelUsage[0].totalTokens, 13);
  assert.equal(summary.phases.length, 2);
  assert.equal(summary.metrics.warnings, 1);
  assert.equal(summary.warnings[0].message, "synthetic warning");
});
