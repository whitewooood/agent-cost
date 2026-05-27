import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";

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

test("CLI captures run attribution, share-safe reports, and compare deltas", async () => {
  const cwd = await createGitFixture();

  await run(
    process.execPath,
    [
      cliPath,
      "run",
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
