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

test("explicit Codex adapter records selected adapter and no-match auto-link warning", async () => {
  const cwd = await createGitFixture();
  await run(
    process.execPath,
    [cliPath, "run", "--adapter", "codex", "--codex-archive-dir", join(cwd, "missing-codex-archives"), "--", process.execPath, "-e", "console.log('codex adapter smoke')"],
    cwd
  );
  const runId = await latestRunId(cwd);
  await run(process.execPath, [cliPath, "report", runId], cwd);
  const report = await readRunJson<any>(cwd, runId, "report.json");

  assert.equal(report.adapter.requested, "codex");
  assert.equal(report.adapter.selected, "codex");
  assert.equal(report.import, undefined);
  assert.equal(report.warnings.some((warning: any) => warning.message.includes("attempt to auto-link")), true);
  assert.equal(report.warnings.some((warning: any) => warning.message.includes("no archived sessions")), true);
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

test("imports synthetic Codex archived session JSONL into a normal reportable run", async () => {
  const cwd = await createGitFixture();
  const fixturePath = join(cwd, "codex-session.jsonl");
  const highOutput = "x".repeat(120_000);
  const records = [
    {
      timestamp: "2026-05-27T01:00:00.000Z",
      type: "session_meta",
      payload: {
        id: "session-123",
        cwd: "/tmp/project",
        originator: "Codex Desktop",
        cli_version: "0.128.0-alpha.1",
        model_provider: "openai"
      }
    },
    {
      timestamp: "2026-05-27T01:00:01.000Z",
      type: "response_item",
      payload: {
        type: "function_call",
        name: "exec_command",
        arguments: JSON.stringify({ cmd: "npm test", workdir: "/tmp/project" }),
        call_id: "call-1"
      }
    },
    {
      timestamp: "2026-05-27T01:00:02.000Z",
      type: "event_msg",
      payload: {
        type: "exec_command_end",
        call_id: "call-1",
        command: ["/bin/zsh", "-lc", "npm test"],
        cwd: "/tmp/project",
        stdout: "ok\n",
        stderr: "",
        aggregated_output: "ok\n",
        exit_code: 0,
        duration: { secs: 1, nanos: 500000000 },
        status: "completed"
      }
    },
    {
      timestamp: "2026-05-27T01:00:03.000Z",
      type: "response_item",
      payload: {
        type: "function_call",
        name: "exec_command",
        arguments: JSON.stringify({ cmd: "npm test", workdir: "/tmp/project" }),
        call_id: "call-2"
      }
    },
    {
      timestamp: "2026-05-27T01:00:04.000Z",
      type: "event_msg",
      payload: {
        type: "exec_command_end",
        call_id: "call-2",
        command: ["/bin/zsh", "-lc", "npm test"],
        cwd: "/tmp/project",
        stdout: "",
        stderr: "failed\n",
        aggregated_output: "failed\n",
        exit_code: 1,
        duration: { secs: 0, nanos: 500000000 },
        status: "completed"
      }
    },
    {
      timestamp: "2026-05-27T01:00:05.000Z",
      type: "response_item",
      payload: {
        type: "function_call",
        name: "exec_command",
        arguments: JSON.stringify({ cmd: "rg TODO", workdir: "/tmp/project" }),
        call_id: "call-3"
      }
    },
    {
      timestamp: "2026-05-27T01:00:06.000Z",
      type: "event_msg",
      payload: {
        type: "exec_command_end",
        call_id: "call-3",
        command: ["/bin/zsh", "-lc", "rg TODO"],
        cwd: "/tmp/project",
        stdout: highOutput,
        stderr: "",
        aggregated_output: highOutput,
        exit_code: 0,
        duration: { secs: 2, nanos: 0 },
        status: "completed"
      }
    },
    {
      timestamp: "2026-05-27T01:00:07.000Z",
      type: "response_item",
      payload: {
        type: "function_call",
        name: "exec_command",
        arguments: JSON.stringify({ cmd: "ls src", workdir: "/tmp/project" }),
        call_id: "call-4"
      }
    },
    {
      timestamp: "2026-05-27T01:00:08.000Z",
      type: "event_msg",
      payload: {
        type: "exec_command_end",
        call_id: "call-4",
        command: ["/bin/zsh", "-lc", "ls src"],
        cwd: "/tmp/project",
        stdout: "index.ts\n",
        stderr: "",
        aggregated_output: "index.ts\n",
        exit_code: 0,
        duration: { secs: 0, nanos: 100000000 },
        status: "completed"
      }
    },
    {
      timestamp: "2026-05-27T01:00:09.000Z",
      type: "response_item",
      payload: {
        type: "function_call",
        name: "exec_command",
        arguments: JSON.stringify({ cmd: "git status --short", workdir: "/tmp/project" }),
        call_id: "call-5"
      }
    },
    {
      timestamp: "2026-05-27T01:00:10.000Z",
      type: "event_msg",
      payload: {
        type: "exec_command_end",
        call_id: "call-5",
        command: ["/bin/zsh", "-lc", "git status --short"],
        cwd: "/tmp/project",
        stdout: "",
        stderr: "",
        aggregated_output: "",
        exit_code: 0,
        duration: { secs: 0, nanos: 120000000 },
        status: "completed"
      }
    },
    {
      timestamp: "2026-05-27T01:00:11.000Z",
      type: "event_msg",
      payload: {
        type: "token_count",
        info: {
          total_token_usage: {
            input_tokens: 1000,
            cached_input_tokens: 100,
            output_tokens: 150,
            reasoning_output_tokens: 50,
            total_tokens: 1200
          },
          last_token_usage: {
            input_tokens: 180,
            cached_input_tokens: 20,
            output_tokens: 15,
            reasoning_output_tokens: 5,
            total_tokens: 200
          },
          model_context_window: 1600
        }
      }
    },
    {
      timestamp: "2026-05-27T01:00:12.000Z",
      type: "response_item",
      payload: {
        type: "function_call_output",
        call_id: "call-1",
        output: "Chunk ID: abc\nOutput:\nok\n"
      }
    },
    {
      timestamp: "2026-05-27T01:00:13.000Z",
      type: "event_msg",
      payload: { type: "unsupported_event" }
    }
  ];
  await writeFile(fixturePath, `${records.map((record) => JSON.stringify(record)).join("\n")}\n{bad json\n`, "utf8");

  const imported = await run(process.execPath, [cliPath, "import", "codex-session", fixturePath], cwd);
  assert.match(imported.stdout, /agent-cost: imported/);
  const runId = await latestRunId(cwd);
  await run(process.execPath, [cliPath, "report", "--share-safe", runId], cwd);
  const report = await readRunJson<any>(cwd, runId, "report.json");
  const shareSafe = await readRunJson<any>(cwd, runId, "report.share.json");
  const eventsRaw = await readFile(join(cwd, ".agent-cost", "runs", runId, "events.jsonl"), "utf8");

  assert.equal(report.adapter.selected, "codex");
  assert.equal(report.import.source, "codex-session");
  assert.equal(report.import.sessionId, "session-123");
  assert.equal(report.import.recordsRead, 15);
  assert.equal(report.import.recordsImported, 13);
  assert.equal(report.import.recordsSkipped, 2);
  assert.equal(report.metrics.modelUsageEvents, 1);
  assert.equal(report.modelUsage[0].inputTokens, 1000);
  assert.equal(report.modelUsage[0].cachedInputTokens, 100);
  assert.equal(report.modelUsage[0].reasoningOutputTokens, 50);
  assert.equal(report.modelUsage[0].lastTotalTokens, 200);
  assert.equal(report.tokenUsage.totalTokens, 1200);
  assert.equal(report.tokenUsage.cacheRatio, 0.1);
  assert.equal(report.tokenUsage.contextWindowUsage, 0.75);
  assert.equal(report.tokenUsage.lastTotalTokens, 200);
  assert.equal(report.metrics.toolCalls, 5);
  assert.equal(report.toolCalls.some((call: any) => call.command === "npm test"), true);
  assert.equal(report.toolCalls.some((call: any) => call.exitCode === 0 && call.durationMs === 1500), true);
  assert.equal(report.toolCalls.some((call: any) => call.tool === "function_call_output"), false);
  assert.equal(report.toolCalls.some((call: any) => call.exitCode === 1), true);
  assert.equal(report.toolCalls.some((call: any) => call.command === "rg TODO" && call.outputBytes === 120000), true);
  assert.equal(report.wastePatterns.some((pattern: any) => pattern.id === "codex-high-context-usage"), true);
  assert.equal(report.wastePatterns.some((pattern: any) => pattern.id === "codex-low-cache-ratio"), true);
  assert.equal(report.wastePatterns.some((pattern: any) => pattern.id === "codex-failed-tool-call"), true);
  assert.equal(report.wastePatterns.some((pattern: any) => pattern.id === "codex-repeated-shell-command"), true);
  assert.equal(report.wastePatterns.some((pattern: any) => pattern.id === "codex-high-tool-output"), true);
  assert.equal(report.wastePatterns.some((pattern: any) => pattern.id === "codex-read-only-no-diff"), true);
  assert.equal(report.metrics.warnings, 2);
  assert.equal(shareSafe.import.sourcePath, "[redacted source path]");
  assert.equal(shareSafe.toolCalls.some((call: any) => call.command === "[redacted command]"), true);
  assert.equal(shareSafe.toolCalls.some((call: any) => call.cwd === "[redacted cwd]"), true);
  assert.equal(shareSafe.toolCalls.some((call: any) => call.preview === "[redacted output preview]"), true);
  assert.match(eventsRaw, /model_usage/);
  assert.match(eventsRaw, /tool_result/);
  assert.match(eventsRaw, /Skipped malformed JSONL record/);
});

test("compare includes Codex token and merged tool-call deltas", async () => {
  const cwd = await createGitFixture();
  const baselinePath = join(cwd, "codex-baseline.jsonl");
  const candidatePath = join(cwd, "codex-candidate.jsonl");

  const makeRecords = (sessionId: string, totalTokens: number, inputTokens: number, cachedInputTokens: number, exitCodes: number[]) => [
    {
      timestamp: "2026-05-27T02:00:00.000Z",
      type: "session_meta",
      payload: { id: sessionId, cwd: "/tmp/project", originator: "Codex Desktop", model_provider: "openai" }
    },
    ...exitCodes.flatMap((exitCode, index) => [
      {
        timestamp: `2026-05-27T02:00:0${index + 1}.000Z`,
        type: "response_item",
        payload: {
          type: "function_call",
          name: "exec_command",
          arguments: JSON.stringify({ cmd: "npm test", workdir: "/tmp/project" }),
          call_id: `${sessionId}-call-${index + 1}`
        }
      },
      {
        timestamp: `2026-05-27T02:00:1${index + 1}.000Z`,
        type: "event_msg",
        payload: {
          type: "exec_command_end",
          call_id: `${sessionId}-call-${index + 1}`,
          command: ["/bin/zsh", "-lc", "npm test"],
          cwd: "/tmp/project",
          stdout: exitCode === 0 ? "ok\n" : "",
          stderr: exitCode === 0 ? "" : "failed\n",
          aggregated_output: exitCode === 0 ? "ok\n" : "failed\n",
          exit_code: exitCode,
          duration: { secs: 1, nanos: 0 },
          status: "completed"
        }
      }
    ]),
    {
      timestamp: "2026-05-27T02:00:20.000Z",
      type: "event_msg",
      payload: {
        type: "token_count",
        info: {
          total_token_usage: {
            input_tokens: inputTokens,
            cached_input_tokens: cachedInputTokens,
            output_tokens: totalTokens - inputTokens,
            reasoning_output_tokens: 0,
            total_tokens: totalTokens
          },
          last_token_usage: {
            input_tokens: Math.round(inputTokens / 10),
            cached_input_tokens: Math.round(cachedInputTokens / 10),
            output_tokens: 10,
            reasoning_output_tokens: 0,
            total_tokens: 100
          },
          model_context_window: 4000
        }
      }
    }
  ];

  await writeFile(baselinePath, `${makeRecords("baseline", 1100, 1000, 100, [1, 0]).map((record) => JSON.stringify(record)).join("\n")}\n`, "utf8");
  await writeFile(candidatePath, `${makeRecords("candidate", 680, 600, 300, [0]).map((record) => JSON.stringify(record)).join("\n")}\n`, "utf8");

  await run(process.execPath, [cliPath, "import", "codex-session", baselinePath], cwd);
  const baselineRun = await latestRunId(cwd);
  await run(process.execPath, [cliPath, "import", "codex-session", candidatePath], cwd);
  const candidateRun = await latestRunId(cwd);
  await run(process.execPath, [cliPath, "compare", baselineRun, candidateRun], cwd);

  const compareDirs = (await readdir(join(cwd, ".agent-cost", "compares"))).sort();
  const compareReport = JSON.parse(
    await readFile(join(cwd, ".agent-cost", "compares", compareDirs.at(-1)!, "compare.json"), "utf8")
  ) as any;

  assert.equal(compareReport.delta.totalTokens, -420);
  assert.equal(compareReport.delta.inputTokens, -400);
  assert.equal(compareReport.delta.cachedInputTokens, 200);
  assert.equal(compareReport.delta.failedToolCalls, -1);
  assert.equal(compareReport.delta.commandCount, -1);
  assert.equal(compareReport.delta.cacheRatio > 0.39 && compareReport.delta.cacheRatio < 0.41, true);
  assert.equal(compareReport.improvements.some((item: string) => item.includes("Total model tokens decreased")), true);
  assert.equal(compareReport.improvements.some((item: string) => item.includes("Failed tool calls decreased")), true);
});

function codexArchiveRecords(input: {
  sessionId: string;
  cwd: string;
  timestamp: string;
  totalTokens: number;
  inputTokens: number;
  cachedInputTokens: number;
  commands: Array<{ command: string; exitCode: number }>;
}): any[] {
  return [
    {
      timestamp: input.timestamp,
      type: "session_meta",
      payload: {
        id: input.sessionId,
        cwd: input.cwd,
        originator: "Codex Desktop",
        cli_version: "0.128.0-alpha.1",
        model_provider: "openai"
      }
    },
    ...input.commands.flatMap((command, index) => [
      {
        timestamp: `2026-05-27T04:00:0${index + 1}.000Z`,
        type: "response_item",
        payload: {
          type: "function_call",
          name: "exec_command",
          arguments: JSON.stringify({ cmd: command.command, workdir: input.cwd }),
          call_id: `${input.sessionId}-call-${index + 1}`
        }
      },
      {
        timestamp: `2026-05-27T04:00:1${index + 1}.000Z`,
        type: "event_msg",
        payload: {
          type: "exec_command_end",
          call_id: `${input.sessionId}-call-${index + 1}`,
          command: ["/bin/zsh", "-lc", command.command],
          cwd: input.cwd,
          stdout: command.exitCode === 0 ? "ok\n" : "",
          stderr: command.exitCode === 0 ? "" : "failed\n",
          aggregated_output: command.exitCode === 0 ? "ok\n" : "failed\n",
          exit_code: command.exitCode,
          duration: { secs: 1, nanos: 0 },
          status: "completed"
        }
      }
    ]),
    {
      timestamp: "2026-05-27T04:00:30.000Z",
      type: "event_msg",
      payload: {
        type: "token_count",
        info: {
          total_token_usage: {
            input_tokens: input.inputTokens,
            cached_input_tokens: input.cachedInputTokens,
            output_tokens: input.totalTokens - input.inputTokens,
            reasoning_output_tokens: 0,
            total_tokens: input.totalTokens
          },
          last_token_usage: {
            input_tokens: 50,
            cached_input_tokens: 20,
            output_tokens: 5,
            reasoning_output_tokens: 0,
            total_tokens: 55
          },
          model_context_window: 4000
        }
      }
    }
  ];
}

function isoPlus(base: Date, offsetMs: number): string {
  return new Date(base.getTime() + offsetMs).toISOString();
}

function liveCodexArchiveRecords(input: {
  sessionId: string;
  cwd: string;
  base: Date;
  totalTokens?: number;
  inputTokens?: number;
  cachedInputTokens?: number;
  command?: string;
  exitCode?: number;
}): any[] {
  const totalTokens = input.totalTokens ?? 1400;
  const inputTokens = input.inputTokens ?? 1200;
  const cachedInputTokens = input.cachedInputTokens ?? 360;
  const command = input.command ?? "npm test";
  const exitCode = input.exitCode ?? 0;
  return [
    {
      timestamp: isoPlus(input.base, 0),
      type: "session_meta",
      payload: {
        id: input.sessionId,
        cwd: input.cwd,
        originator: "Codex Desktop",
        cli_version: "0.128.0-alpha.1",
        model_provider: "openai"
      }
    },
    {
      timestamp: isoPlus(input.base, 1000),
      type: "response_item",
      payload: {
        type: "function_call",
        name: "exec_command",
        arguments: JSON.stringify({ cmd: command, workdir: input.cwd }),
        call_id: `${input.sessionId}-call-1`
      }
    },
    {
      timestamp: isoPlus(input.base, 2000),
      type: "event_msg",
      payload: {
        type: "exec_command_end",
        call_id: `${input.sessionId}-call-1`,
        command: ["/bin/zsh", "-lc", command],
        cwd: input.cwd,
        stdout: exitCode === 0 ? "ok\n" : "",
        stderr: exitCode === 0 ? "" : "failed\n",
        aggregated_output: exitCode === 0 ? "ok\n" : "failed\n",
        exit_code: exitCode,
        duration: { secs: 1, nanos: 0 },
        status: "completed"
      }
    },
    {
      timestamp: isoPlus(input.base, 3000),
      type: "event_msg",
      payload: {
        type: "token_count",
        info: {
          total_token_usage: {
            input_tokens: inputTokens,
            cached_input_tokens: cachedInputTokens,
            output_tokens: totalTokens - inputTokens,
            reasoning_output_tokens: 0,
            total_tokens: totalTokens
          },
          last_token_usage: {
            input_tokens: 100,
            cached_input_tokens: 40,
            output_tokens: 20,
            reasoning_output_tokens: 0,
            total_tokens: 120
          },
          model_context_window: 4000
        }
      }
    }
  ];
}

test("Codex adapter auto-links a high-confidence archived session into the wrapped run", async () => {
  const cwd = await createGitFixture();
  const archiveDir = join(cwd, "codex-archives");
  await mkdir(archiveDir, { recursive: true });
  const records = liveCodexArchiveRecords({
    sessionId: "live-match",
    cwd,
    base: new Date(),
    totalTokens: 1600,
    inputTokens: 1200,
    cachedInputTokens: 480,
    command: "npm test",
    exitCode: 1
  });
  await writeFile(join(archiveDir, "live-match.jsonl"), `${records.map((record) => JSON.stringify(record)).join("\n")}\n`, "utf8");

  const wrapped = await run(
    process.execPath,
    [cliPath, "run", "--adapter", "codex", "--codex-archive-dir", archiveDir, "--", process.execPath, "-e", "console.log('wrapped codex process')"],
    cwd
  );
  assert.match(wrapped.stderr, /auto-linked Codex session live-match/);

  const runId = await latestRunId(cwd);
  await run(process.execPath, [cliPath, "report", runId], cwd);
  const report = await readRunJson<any>(cwd, runId, "report.json");
  const eventsRaw = await readFile(join(cwd, ".agent-cost", "runs", runId, "events.jsonl"), "utf8");

  assert.equal(report.adapter.selected, "codex");
  assert.equal(report.import.source, "codex-session");
  assert.equal(report.import.sessionId, "live-match");
  assert.equal(report.import.matchConfidence, "exact");
  assert.equal(report.import.matchScore >= 85, true);
  assert.equal(report.tokenUsage.totalTokens, 1600);
  assert.equal(report.tokenUsage.cacheRatio, 0.4);
  assert.equal(report.metrics.modelUsageEvents, 1);
  assert.equal(report.metrics.toolCalls, 1);
  assert.equal(report.toolCalls[0].command, "npm test");
  assert.equal(report.toolCalls[0].exitCode, 1);
  assert.match(eventsRaw, /codex-session/);
  assert.match(eventsRaw, /model_usage/);
});

test("Codex adapter skips ambiguous archived session matches", async () => {
  const cwd = await createGitFixture();
  const archiveDir = join(cwd, "codex-archives");
  await mkdir(archiveDir, { recursive: true });
  const base = new Date();
  for (const sessionId of ["ambiguous-a", "ambiguous-b"]) {
    const records = liveCodexArchiveRecords({ sessionId, cwd, base, totalTokens: sessionId.endsWith("a") ? 1000 : 1100 });
    await writeFile(join(archiveDir, `${sessionId}.jsonl`), `${records.map((record) => JSON.stringify(record)).join("\n")}\n`, "utf8");
  }

  await run(process.execPath, [cliPath, "run", "--adapter", "codex", "--codex-archive-dir", archiveDir, "--", process.execPath, "-e", "console.log('ambiguous')"], cwd);
  const runId = await latestRunId(cwd);
  await run(process.execPath, [cliPath, "report", runId], cwd);
  const report = await readRunJson<any>(cwd, runId, "report.json");

  assert.equal(report.import, undefined);
  assert.equal(report.tokenUsage, undefined);
  assert.equal(report.warnings.some((warning: any) => warning.message.includes("ambiguous archived sessions")), true);
});

test("codex session discovery lists, filters, previews, and imports archived sessions", async () => {
  const cwd = await createGitFixture();
  const archiveDir = join(cwd, "codex-archives");
  await mkdir(archiveDir, { recursive: true });
  const alpha = codexArchiveRecords({
    sessionId: "alpha-session",
    cwd: "/tmp/project-alpha",
    timestamp: "2026-05-27T04:00:00.000Z",
    totalTokens: 900,
    inputTokens: 800,
    cachedInputTokens: 400,
    commands: [
      { command: "npm test", exitCode: 1 },
      { command: "npm test", exitCode: 0 },
      { command: "rg TODO", exitCode: 0 }
    ]
  });
  const beta = codexArchiveRecords({
    sessionId: "beta-session",
    cwd: "/tmp/project-beta",
    timestamp: "2026-05-20T04:00:00.000Z",
    totalTokens: 300,
    inputTokens: 250,
    cachedInputTokens: 100,
    commands: [{ command: "npm run build", exitCode: 0 }]
  });
  await writeFile(join(archiveDir, "alpha.jsonl"), `${alpha.map((record) => JSON.stringify(record)).join("\n")}\n`, "utf8");
  await writeFile(join(archiveDir, "beta.jsonl"), `${beta.map((record) => JSON.stringify(record)).join("\n")}\n`, "utf8");
  await writeFile(join(archiveDir, "bad.jsonl"), "{bad json\n", "utf8");

  const listed = await run(process.execPath, [cliPath, "codex", "sessions", "--dir", archiveDir, "--json"], cwd);
  const scan = JSON.parse(listed.stdout) as any;
  assert.equal(scan.sessions.length, 3);
  assert.equal(scan.sessions.some((session: any) => session.sessionId === "alpha-session" && session.commandCount === 3), true);
  assert.equal(scan.sessions.some((session: any) => session.sessionId === "alpha-session" && session.failedCommandCount === 1), true);
  assert.equal(scan.sessions.some((session: any) => session.sessionId === "bad" && session.importable === false), true);

  const filtered = await run(process.execPath, [cliPath, "codex", "sessions", "--dir", archiveDir, "--cwd", "alpha", "--since", "2026-05-26T00:00:00.000Z", "--limit", "1"], cwd);
  assert.match(filtered.stdout, /alpha-session/);
  assert.doesNotMatch(filtered.stdout, /beta-session/);

  const preview = await run(process.execPath, [cliPath, "codex", "preview", "--dir", archiveDir, "alpha-session"], cwd);
  assert.match(preview.stdout, /Codex session alpha-session/);
  assert.match(preview.stdout, /900 total/);
  assert.match(preview.stdout, /3 total, 1 failed/);
  assert.match(preview.stdout, /2x \(1 failed\) \/bin\/zsh -lc npm test/);

  const previewJson = await run(process.execPath, [cliPath, "codex", "preview", "--json", join(archiveDir, "bad.jsonl")], cwd);
  const badPreview = JSON.parse(previewJson.stdout) as any;
  assert.equal(badPreview.importable, false);
  assert.equal(badPreview.malformedRecords, 1);

  const imported = await run(process.execPath, [cliPath, "codex", "import", "--dir", archiveDir, "alpha-session"], cwd);
  assert.match(imported.stdout, /agent-cost: imported/);
  const runId = await latestRunId(cwd);
  const report = await readRunJson<any>(cwd, runId, "report.json");
  assert.equal(report.import.sessionId, "alpha-session");
  assert.equal(report.metrics.toolCalls, 3);
  assert.equal(report.tokenUsage.totalTokens, 900);

  const missing = await run(process.execPath, [cliPath, "codex", "sessions", "--dir", join(cwd, "missing")], cwd);
  assert.match(missing.stdout, /No Codex sessions found/);
  assert.match(missing.stdout, /warning:/);
});

test("public Codex demo fixtures remain listable, previewable, importable, and comparable", async () => {
  const cwd = await createGitFixture();
  const fixtureDir = join(repoRoot, "examples", "fixtures", "codex-archives");

  const listed = await run(process.execPath, [cliPath, "codex", "sessions", "--dir", fixtureDir, "--json"], cwd);
  const scan = JSON.parse(listed.stdout) as any;
  assert.equal(scan.sessions.some((session: any) => session.sessionId === "launch-baseline"), true);
  assert.equal(scan.sessions.some((session: any) => session.sessionId === "launch-improved"), true);

  const preview = await run(process.execPath, [cliPath, "codex", "preview", "--dir", fixtureDir, "launch-baseline"], cwd);
  assert.match(preview.stdout, /Codex session launch-baseline/);
  assert.match(preview.stdout, /2 failed/);

  await run(process.execPath, [cliPath, "codex", "import", "--dir", fixtureDir, "launch-baseline"], cwd);
  const baselineRun = await latestRunId(cwd);
  await run(process.execPath, [cliPath, "report", "--share-safe", baselineRun], cwd);
  const shareSafe = await readRunJson<any>(cwd, baselineRun, "report.share.json");
  assert.equal(shareSafe.import.sourcePath, "[redacted source path]");
  assert.equal(shareSafe.tokenUsage.totalTokens, 2200);

  await run(process.execPath, [cliPath, "codex", "import", "--dir", fixtureDir, "launch-improved"], cwd);
  const improvedRun = await latestRunId(cwd);
  await run(process.execPath, [cliPath, "compare", baselineRun, improvedRun], cwd);
  const compareDirs = (await readdir(join(cwd, ".agent-cost", "compares"))).sort();
  const compareReport = JSON.parse(
    await readFile(join(cwd, ".agent-cost", "compares", compareDirs.at(-1)!, "compare.json"), "utf8")
  ) as any;
  assert.equal(compareReport.delta.totalTokens, -970);
  assert.equal(compareReport.delta.failedToolCalls, -2);
});
