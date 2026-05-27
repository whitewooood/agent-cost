#!/usr/bin/env node
import { access, rm } from "node:fs/promises";
import { join } from "node:path";
import { analyzeRun } from "./analyze.js";
import { listAdapters } from "./adapters/index.js";
import { compareRuns } from "./compare.js";
import { importCodexSession } from "./importers/codex-session.js";
import { comparesDir, runsDir, resolveRunDir } from "./paths.js";
import { writeHtmlReport, writeShareSafeJson } from "./report.js";
import { runCommand } from "./run.js";

function printHelp(): void {
  console.log(`agent-cost

Usage:
  agent-cost run [--adapter <id>] -- <command>
  agent-cost report [--share-safe] [run-dir]
  agent-cost compare <baseline-run> <candidate-run>
  agent-cost import codex-session <jsonl-path>
  agent-cost adapters
  agent-cost doctor
  agent-cost doctor --adapters
  agent-cost clean

Examples:
  agent-cost run -- npm test
  agent-cost run --adapter codex -- codex "fix this bug"
  agent-cost report
  agent-cost report --share-safe
  agent-cost compare .agent-cost/runs/run-a .agent-cost/runs/run-b
  agent-cost import codex-session ~/.codex/archived_sessions/session.jsonl
`);
}

function parseRunArgs(args: string[]): { command: string[]; adapterId?: string } {
  const separator = args.indexOf("--");
  if (separator === -1) {
    throw new Error("Missing `--`. Usage: agent-cost run -- <command>");
  }
  let adapterId: string | undefined;
  for (let index = 0; index < separator; index += 1) {
    const arg = args[index];
    if (arg === "--adapter") {
      adapterId = args[index + 1];
      index += 1;
      continue;
    }
    if (arg.startsWith("--adapter=")) {
      adapterId = arg.slice("--adapter=".length);
      continue;
    }
    throw new Error(`Unknown run option: ${arg}`);
  }
  return { command: args.slice(separator + 1), adapterId };
}

function parseReportArgs(args: string[]): { shareSafe: boolean; runArg?: string } {
  const shareSafe = args.includes("--share-safe");
  const runArg = args.find((arg) => arg !== "--share-safe");
  return { shareSafe, runArg };
}

async function report(args: string[]): Promise<void> {
  const { shareSafe, runArg } = parseReportArgs(args);
  const runDir = await resolveRunDir(process.cwd(), runArg);
  const summary = await analyzeRun(runDir);
  await writeHtmlReport(summary, { shareSafe });
  if (shareSafe) {
    await writeShareSafeJson(summary);
    console.log(`agent-cost: wrote ${summary.paths.reportShareJson}`);
    console.log(`agent-cost: wrote ${summary.paths.reportShareHtml}`);
    return;
  }
  console.log(`agent-cost: wrote ${summary.paths.reportJson}`);
  console.log(`agent-cost: wrote ${summary.paths.reportHtml}`);
}

async function compare(args: string[]): Promise<void> {
  if (args.length < 2) {
    throw new Error("Missing runs. Usage: agent-cost compare <baseline-run> <candidate-run>");
  }
  const baseline = await resolveRunDir(process.cwd(), args[0]);
  const candidate = await resolveRunDir(process.cwd(), args[1]);
  const summary = await compareRuns(process.cwd(), baseline, candidate);
  console.log(`agent-cost: wrote ${summary.paths.compareJson}`);
  console.log(`agent-cost: wrote ${summary.paths.compareHtml}`);
}

async function importCommand(args: string[]): Promise<void> {
  const [kind, path] = args;
  if (kind !== "codex-session" || !path) {
    throw new Error("Usage: agent-cost import codex-session <jsonl-path>");
  }
  const result = await importCodexSession(path, process.cwd());
  console.log(`agent-cost: imported ${result.runId}`);
  console.log(`agent-cost: wrote ${result.reportJson}`);
  console.log(`agent-cost: wrote ${result.reportHtml}`);
}

function printAdapters(): void {
  for (const adapter of listAdapters()) {
    console.log(`${adapter.id} (${adapter.stability}) - ${adapter.displayName}`);
    console.log(`  ${adapter.description}`);
    for (const capability of adapter.capabilities) {
      console.log(`  - ${capability.id}: ${capability.status} - ${capability.detail}`);
    }
  }
}

async function doctor(args: string[] = []): Promise<void> {
  console.log("agent-cost doctor");
  console.log(`node: ${process.version}`);
  console.log(`cwd: ${process.cwd()}`);
  try {
    await access(join(process.cwd(), ".agent-cost"));
    console.log("storage: .agent-cost exists");
  } catch {
    console.log("storage: .agent-cost not found yet");
  }
  if (args.includes("--adapters")) {
    console.log("");
    console.log("adapters:");
    printAdapters();
  }
}

async function clean(): Promise<void> {
  await Promise.all([
    rm(runsDir(process.cwd()), { recursive: true, force: true }),
    rm(comparesDir(process.cwd()), { recursive: true, force: true })
  ]);
  console.log("agent-cost: removed .agent-cost/runs and .agent-cost/compares");
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);

  try {
    switch (command) {
      case "run": {
        const parsed = parseRunArgs(args);
        const exitCode = await runCommand(parsed.command, process.cwd(), { adapterId: parsed.adapterId });
        process.exitCode = exitCode ?? 1;
        return;
      }
      case "report":
        await report(args);
        return;
      case "compare":
        await compare(args);
        return;
      case "import":
        await importCommand(args);
        return;
      case "adapters":
        printAdapters();
        return;
      case "doctor":
        await doctor(args);
        return;
      case "clean":
        await clean();
        return;
      case undefined:
      case "-h":
      case "--help":
      case "help":
        printHelp();
        return;
      default:
        throw new Error(`Unknown command: ${command}`);
    }
  } catch (error) {
    console.error(`agent-cost: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}

await main();
