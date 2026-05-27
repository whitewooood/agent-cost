#!/usr/bin/env node
import { access, rm } from "node:fs/promises";
import { join } from "node:path";
import { analyzeRun } from "./analyze.js";
import { compareRuns } from "./compare.js";
import { comparesDir, runsDir, resolveRunDir } from "./paths.js";
import { writeHtmlReport, writeShareSafeJson } from "./report.js";
import { runCommand } from "./run.js";

function printHelp(): void {
  console.log(`agent-cost

Usage:
  agent-cost run -- <command>
  agent-cost report [--share-safe] [run-dir]
  agent-cost compare <baseline-run> <candidate-run>
  agent-cost doctor
  agent-cost clean

Examples:
  agent-cost run -- npm test
  agent-cost report
  agent-cost report --share-safe
  agent-cost compare .agent-cost/runs/run-a .agent-cost/runs/run-b
`);
}

function parseRunCommand(args: string[]): string[] {
  const separator = args.indexOf("--");
  if (separator === -1) {
    throw new Error("Missing `--`. Usage: agent-cost run -- <command>");
  }
  return args.slice(separator + 1);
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

async function doctor(): Promise<void> {
  console.log("agent-cost doctor");
  console.log(`node: ${process.version}`);
  console.log(`cwd: ${process.cwd()}`);
  try {
    await access(join(process.cwd(), ".agent-cost"));
    console.log("storage: .agent-cost exists");
  } catch {
    console.log("storage: .agent-cost not found yet");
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
        const exitCode = await runCommand(parseRunCommand(args));
        process.exitCode = exitCode ?? 1;
        return;
      }
      case "report":
        await report(args);
        return;
      case "compare":
        await compare(args);
        return;
      case "doctor":
        await doctor();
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
