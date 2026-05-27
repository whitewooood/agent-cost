import { createWriteStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { resolveAdapter } from "./adapters/index.js";
import { toSelection } from "./adapters/types.js";
import { autoLinkCodexSession } from "./codex-link.js";
import { EventWriter } from "./events.js";
import { getGitDiff, snapshotGit } from "./git.js";
import { createRunDir, writeLatestRun } from "./paths.js";
import { redactText } from "./redaction.js";
import type { RunManifest } from "./types.js";

export interface RunOptions {
  adapterId?: string;
  codexArchiveDir?: string;
}

function streamWrite(stream: NodeJS.WritableStream, chunk: string): Promise<void> {
  return new Promise((resolve, reject) => {
    stream.write(chunk, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

export async function runCommand(command: string[], cwd = process.cwd(), options: RunOptions = {}): Promise<number | null> {
  if (command.length === 0) {
    throw new Error("Missing command. Usage: agent-cost run -- <command>");
  }

  const { runId, runDir } = await createRunDir(cwd, command);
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
  await mkdir(runDir, { recursive: true });

  const adapterResolution = resolveAdapter({ command, cwd }, options.adapterId ?? "auto");
  const adapterSelection = toSelection(adapterResolution);
  const agentHint = adapterSelection.selected;
  const eventWriter = new EventWriter(runId, paths.events, adapterSelection.selected);
  await eventWriter.init();

  const startedAt = new Date();
  const gitBefore = await snapshotGit(cwd);
  const diffBefore = await getGitDiff(cwd);
  const manifest: RunManifest = {
    schemaVersion: 1,
    runId,
    startedAt: startedAt.toISOString(),
    cwd,
    command,
    agentHint,
    adapter: adapterSelection,
    paths,
    gitBefore
  };

  await writeFile(join(runDir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
  await writeFile(join(runDir, "git-before.txt"), gitBefore.status ?? "", "utf8");
  await writeFile(join(runDir, "diff-before.patch"), diffBefore, "utf8");
  await eventWriter.write("run_started", {
    command,
    cwd,
    agentHint,
    adapter: adapterSelection,
    git: gitBefore
  });
  if (adapterSelection.fallbackReason) {
    await eventWriter.write("warning", { message: adapterSelection.fallbackReason });
  }
  const adapterStart = adapterResolution.adapter.onRunStart?.({ command, cwd });
  if (adapterStart) {
    for (const event of adapterStart.events) {
      await eventWriter.write(event.type, event.data, event.phase);
    }
    for (const warning of adapterStart.warnings) {
      await eventWriter.write("warning", { message: warning });
    }
  }

  const stdoutLog = createWriteStream(paths.stdoutLog, { flags: "a" });
  const stderrLog = createWriteStream(paths.stderrLog, { flags: "a" });
  const pendingWrites: Array<Promise<unknown>> = [];
  let chunkIndex = 0;

  const child = spawn(command[0], command.slice(1), {
    cwd,
    env: process.env,
    stdio: ["inherit", "pipe", "pipe"]
  });

  child.stdout?.on("data", (buffer: Buffer) => {
    const raw = buffer.toString("utf8");
    const redacted = redactText(raw);
    chunkIndex += 1;
    process.stdout.write(raw);
    pendingWrites.push(streamWrite(stdoutLog, redacted));
    pendingWrites.push(
      eventWriter.write("stdout", {
        stream: "stdout",
        chunkIndex,
        offsetMs: Date.now() - startedAt.getTime(),
        bytes: Buffer.byteLength(raw),
        preview: redacted.slice(0, 2000)
      })
    );
  });

  child.stderr?.on("data", (buffer: Buffer) => {
    const raw = buffer.toString("utf8");
    const redacted = redactText(raw);
    chunkIndex += 1;
    process.stderr.write(raw);
    pendingWrites.push(streamWrite(stderrLog, redacted));
    pendingWrites.push(
      eventWriter.write("stderr", {
        stream: "stderr",
        chunkIndex,
        offsetMs: Date.now() - startedAt.getTime(),
        bytes: Buffer.byteLength(raw),
        preview: redacted.slice(0, 2000)
      })
    );
  });

  const result = await new Promise<{ exitCode: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (exitCode, signal) => resolve({ exitCode, signal }));
  });

  await Promise.allSettled(pendingWrites);
  await Promise.all([
    new Promise<void>((resolve) => stdoutLog.end(resolve)),
    new Promise<void>((resolve) => stderrLog.end(resolve))
  ]);

  const finishedAt = new Date();
  const gitAfter = await snapshotGit(cwd);
  const diffAfter = await getGitDiff(cwd);
  const diff = diffBefore === diffAfter ? "" : diffAfter;
  await writeFile(join(runDir, "git-after.txt"), gitAfter.status ?? "", "utf8");
  await writeFile(join(runDir, "diff-after.patch"), diffAfter, "utf8");
  await writeFile(join(runDir, "diff.patch"), diff, "utf8");

  manifest.finishedAt = finishedAt.toISOString();
  manifest.durationMs = finishedAt.getTime() - startedAt.getTime();
  manifest.exitCode = result.exitCode;
  manifest.signal = result.signal;
  manifest.gitAfter = gitAfter;

  await eventWriter.write("git_snapshot", {
    before: gitBefore,
    after: gitAfter,
    diffBytes: Buffer.byteLength(diff)
  });
  await eventWriter.write("run_finished", {
    exitCode: result.exitCode,
    signal: result.signal,
    durationMs: manifest.durationMs
  });

  if (adapterSelection.selected === "codex") {
    try {
      const link = await autoLinkCodexSession({
        runId,
        cwd,
        command,
        startedAt,
        finishedAt,
        eventsPath: paths.events,
        archiveDir: options.codexArchiveDir
      });
      if (link.import) {
        manifest.import = link.import;
        console.error(`agent-cost: auto-linked Codex session ${link.import.sessionId ?? "unknown"} (${link.status}, score ${link.score})`);
      }
    } catch (error) {
      await eventWriter.write("warning", {
        message: `Codex auto-link failed: ${error instanceof Error ? error.message : String(error)}`
      });
    }
  }

  await writeFile(join(runDir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
  await writeLatestRun(cwd, runId, runDir);

  console.error(`\nagent-cost: captured run ${runId}`);
  console.error(`agent-cost: run directory ${runDir}`);

  return result.exitCode;
}
