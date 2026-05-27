#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "..");
const cliPath = join(repoRoot, "dist", "cli.js");
const fixtureDir = join(repoRoot, "examples", "fixtures", "codex-archives");
const assetDir = join(repoRoot, "docs", "assets", "demo");
const workspace = mkdtempSync(join(tmpdir(), "agent-cost-demo-"));
const workspaceReal = realpathSync(workspace);

const runIds = [];

function run(command, args, options = {}) {
  return execFileSync(command, args, {
    cwd: options.cwd ?? repoRoot,
    encoding: "utf8",
    stdio: options.stdio ?? ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      FORCE_COLOR: "0",
      NO_COLOR: "1"
    }
  });
}

function runCli(args) {
  return run(process.execPath, [cliPath, ...args], { cwd: workspace });
}

function latestRunId() {
  const latest = JSON.parse(readFileSync(join(workspace, ".agent-cost", "latest.json"), "utf8"));
  runIds.push(latest.runId);
  return latest.runId;
}

function latestCompareDir() {
  const comparesDir = join(workspace, ".agent-cost", "compares");
  return readdirSync(comparesDir)
    .map((entry) => join(comparesDir, entry))
    .filter((entry) => statSync(entry).isDirectory())
    .sort()
    .at(-1);
}

function sanitize(text) {
  let output = text
    .replaceAll(workspaceReal, "[public demo workspace]")
    .replaceAll(workspace, "[public demo workspace]")
    .replaceAll(repoRoot, "[agent-cost repo]");
  for (const runId of runIds) {
    output = output.replaceAll(runId, runId.replace(/^[^-]+-[^-]+-[^-]+-/, "demo-"));
  }
  return output;
}

function copySanitized(from, to) {
  writeFileSync(to, sanitize(readFileSync(from, "utf8")), "utf8");
}

function screenshot(htmlPath, outputPath) {
  run(
    "npx",
    [
      "--yes",
      "playwright",
      "screenshot",
      "--browser",
      "chromium",
      "--viewport-size",
      "1440,1000",
      "--wait-for-timeout",
      "250",
      pathToFileURL(htmlPath).href,
      outputPath
    ],
    { cwd: repoRoot, stdio: ["ignore", "pipe", "inherit"] }
  );
}

try {
  mkdirSync(assetDir, { recursive: true });
  run("npm", ["run", "build"], { cwd: repoRoot, stdio: "inherit" });

  const transcript = [];
  transcript.push("$ agent-cost codex sessions --dir examples/fixtures/codex-archives");
  transcript.push(runCli(["codex", "sessions", "--dir", fixtureDir]).trim());
  transcript.push("");
  transcript.push("$ agent-cost codex preview --dir examples/fixtures/codex-archives launch-baseline");
  transcript.push(runCli(["codex", "preview", "--dir", fixtureDir, "launch-baseline"]).trim());
  transcript.push("");

  transcript.push("$ agent-cost codex import --dir examples/fixtures/codex-archives launch-baseline");
  transcript.push(runCli(["codex", "import", "--dir", fixtureDir, "launch-baseline"]).trim());
  const baselineRunId = latestRunId();
  transcript.push("$ agent-cost report --share-safe <baseline-run>");
  transcript.push(runCli(["report", "--share-safe", join(workspace, ".agent-cost", "runs", baselineRunId)]).trim());

  transcript.push("");
  transcript.push("$ agent-cost codex import --dir examples/fixtures/codex-archives launch-improved");
  transcript.push(runCli(["codex", "import", "--dir", fixtureDir, "launch-improved"]).trim());
  const improvedRunId = latestRunId();
  transcript.push("$ agent-cost compare <baseline-run> <improved-run>");
  transcript.push(
    runCli([
      "compare",
      join(workspace, ".agent-cost", "runs", baselineRunId),
      join(workspace, ".agent-cost", "runs", improvedRunId)
    ]).trim()
  );

  const baselineRunDir = join(workspace, ".agent-cost", "runs", baselineRunId);
  const compareDir = latestCompareDir();
  if (!compareDir) throw new Error("No compare directory was generated.");

  copyFileSync(join(baselineRunDir, "report.share.html"), join(assetDir, "agent-cost-report.share.html"));
  copyFileSync(join(baselineRunDir, "report.share.json"), join(assetDir, "agent-cost-report.share.json"));
  copySanitized(join(compareDir, "compare.html"), join(assetDir, "agent-cost-compare.html"));
  copySanitized(join(compareDir, "compare.json"), join(assetDir, "agent-cost-compare.json"));
  writeFileSync(join(assetDir, "terminal.txt"), sanitize(transcript.join("\n")) + "\n", "utf8");

  screenshot(join(assetDir, "agent-cost-report.share.html"), join(assetDir, "agent-cost-report.png"));
  screenshot(join(assetDir, "agent-cost-compare.html"), join(assetDir, "agent-cost-compare.png"));

  console.log("agent-cost: demo assets written to docs/assets/demo");
} finally {
  rmSync(workspace, { recursive: true, force: true });
}
