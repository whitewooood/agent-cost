#!/usr/bin/env node
import { access, rm } from "node:fs/promises";
import { join } from "node:path";
import { analyzeRun } from "./analyze.js";
import { listAdapters } from "./adapters/index.js";
import { compareRuns } from "./compare.js";
import {
  formatCodexSessionPreview,
  formatCodexSessionTable,
  parseSince,
  resolveCodexSessionInput,
  scanCodexSessions,
  summarizeCodexSessionFile
} from "./codex-sessions.js";
import { importCodexSession } from "./importers/codex-session.js";
import { comparesDir, runsDir, resolveRunDir } from "./paths.js";
import { writeHtmlReport, writeShareSafeJson } from "./report.js";
import { runCommand } from "./run.js";

function printHelp(): void {
  console.log(`agent-cost

Usage:
  agent-cost run [--adapter <id>] -- <command>
  agent-cost run [--adapter codex] [--codex-archive-dir <path>] -- <command>
  agent-cost report [--share-safe] [run-dir]
  agent-cost compare <baseline-run> <candidate-run>
  agent-cost import codex-session <jsonl-path>
  agent-cost codex sessions [--dir <path>] [--cwd <text>] [--since <date|duration>] [--limit <n>] [--json]
  agent-cost codex preview [--dir <path>] [--json] <jsonl-path-or-session-id>
  agent-cost codex import [--dir <path>] <jsonl-path-or-session-id>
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
  agent-cost codex sessions --limit 10
  agent-cost codex preview <session-id>
  agent-cost codex import <session-id>
`);
}

function parseRunArgs(args: string[]): { command: string[]; adapterId?: string; codexArchiveDir?: string } {
  const separator = args.indexOf("--");
  if (separator === -1) {
    throw new Error("Missing `--`. Usage: agent-cost run -- <command>");
  }
  let adapterId: string | undefined;
  let codexArchiveDir: string | undefined;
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
    if (arg === "--codex-archive-dir") {
      codexArchiveDir = args[index + 1];
      if (!codexArchiveDir) throw new Error("Missing value for --codex-archive-dir");
      index += 1;
      continue;
    }
    if (arg.startsWith("--codex-archive-dir=")) {
      codexArchiveDir = arg.slice("--codex-archive-dir=".length);
      continue;
    }
    throw new Error(`Unknown run option: ${arg}`);
  }
  return { command: args.slice(separator + 1), adapterId, codexArchiveDir };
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

interface CodexOptions {
  dir?: string;
  cwdFilter?: string;
  since?: Date;
  limit?: number;
  json: boolean;
  positional: string[];
}

function parseCodexOptions(args: string[]): CodexOptions {
  const options: CodexOptions = { json: false, positional: [] };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--json") {
      options.json = true;
      continue;
    }
    if (arg === "--dir" || arg === "--cwd" || arg === "--since" || arg === "--limit") {
      const value = args[index + 1];
      if (!value) throw new Error(`Missing value for ${arg}`);
      if (arg === "--dir") options.dir = value;
      if (arg === "--cwd") options.cwdFilter = value;
      if (arg === "--since") options.since = parseSince(value);
      if (arg === "--limit") {
        const limit = Number(value);
        if (!Number.isInteger(limit) || limit <= 0) throw new Error("--limit must be a positive integer.");
        options.limit = limit;
      }
      index += 1;
      continue;
    }
    if (arg.startsWith("--dir=")) {
      options.dir = arg.slice("--dir=".length);
      continue;
    }
    if (arg.startsWith("--cwd=")) {
      options.cwdFilter = arg.slice("--cwd=".length);
      continue;
    }
    if (arg.startsWith("--since=")) {
      options.since = parseSince(arg.slice("--since=".length));
      continue;
    }
    if (arg.startsWith("--limit=")) {
      const limit = Number(arg.slice("--limit=".length));
      if (!Number.isInteger(limit) || limit <= 0) throw new Error("--limit must be a positive integer.");
      options.limit = limit;
      continue;
    }
    if (arg.startsWith("--")) throw new Error(`Unknown codex option: ${arg}`);
    options.positional.push(arg);
  }
  return options;
}

async function codexCommand(args: string[]): Promise<void> {
  const [subcommand, ...rest] = args;
  if (!subcommand || subcommand === "sessions") {
    const options = parseCodexOptions(rest);
    const scan = await scanCodexSessions({
      dir: options.dir,
      cwdFilter: options.cwdFilter,
      since: options.since,
      limit: options.limit
    });
    if (options.json) {
      console.log(JSON.stringify(scan, null, 2));
      return;
    }
    console.log(formatCodexSessionTable(scan));
    return;
  }

  if (subcommand === "preview") {
    const options = parseCodexOptions(rest);
    const target = options.positional[0];
    if (!target) throw new Error("Usage: agent-cost codex preview [--dir <path>] [--json] <jsonl-path-or-session-id>");
    const path = await resolveCodexSessionInput(target, { dir: options.dir });
    const summary = await summarizeCodexSessionFile(path);
    if (options.json) {
      console.log(JSON.stringify(summary, null, 2));
      return;
    }
    console.log(formatCodexSessionPreview(summary));
    return;
  }

  if (subcommand === "import") {
    const options = parseCodexOptions(rest);
    const target = options.positional[0];
    if (!target) throw new Error("Usage: agent-cost codex import [--dir <path>] <jsonl-path-or-session-id>");
    const path = await resolveCodexSessionInput(target, { dir: options.dir });
    const result = await importCodexSession(path, process.cwd());
    console.log(`agent-cost: imported ${result.runId}`);
    console.log(`agent-cost: wrote ${result.reportJson}`);
    console.log(`agent-cost: wrote ${result.reportHtml}`);
    return;
  }

  throw new Error(`Unknown codex command: ${subcommand}`);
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
        const exitCode = await runCommand(parsed.command, process.cwd(), {
          adapterId: parsed.adapterId,
          codexArchiveDir: parsed.codexArchiveDir
        });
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
      case "codex":
        await codexCommand(args);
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
