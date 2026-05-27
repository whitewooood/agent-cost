#!/usr/bin/env node
import { access, rm } from "node:fs/promises";
import { join } from "node:path";
import { analyzeRun } from "./analyze.js";
import { runsDir, resolveRunDir } from "./paths.js";
import { writeHtmlReport } from "./report.js";
import { runCommand } from "./run.js";

function printHelp(): void {
  console.log(`agent-cost

Usage:
  agent-cost run -- <command>
  agent-cost report [run-dir]
  agent-cost doctor
  agent-cost clean

Examples:
  agent-cost run -- npm test
  agent-cost report
`);
}

function parseRunCommand(args: string[]): string[] {
  const separator = args.indexOf("--");
  if (separator === -1) {
    throw new Error("Missing `--`. Usage: agent-cost run -- <command>");
  }
  return args.slice(separator + 1);
}

async function report(runArg?: string): Promise<void> {
  const runDir = await resolveRunDir(process.cwd(), runArg);
  const summary = await analyzeRun(runDir);
  await writeHtmlReport(summary);
  console.log(`agent-cost: wrote ${summary.paths.reportJson}`);
  console.log(`agent-cost: wrote ${summary.paths.reportHtml}`);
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
  await rm(runsDir(process.cwd()), { recursive: true, force: true });
  console.log("agent-cost: removed .agent-cost/runs");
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
        await report(args[0]);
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

