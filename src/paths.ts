import { access, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

export function agentCostDir(cwd: string): string {
  return join(cwd, ".agent-cost");
}

export function runsDir(cwd: string): string {
  return join(agentCostDir(cwd), "runs");
}

export function comparesDir(cwd: string): string {
  return join(agentCostDir(cwd), "compares");
}

export function slugify(input: string): string {
  const slug = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || "run";
}

export async function createRunDir(cwd: string, command: string[]): Promise<{ runId: string; runDir: string }> {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const runId = `${stamp}-${slugify(command[0] ?? "command")}`;
  const runDir = join(runsDir(cwd), runId);
  await mkdir(runDir, { recursive: true });
  return { runId, runDir };
}

export async function createImportedRunDir(cwd: string, source: string, label: string): Promise<{ runId: string; runDir: string }> {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const runId = `${stamp}-import-${slugify(source)}-${slugify(label)}`.slice(0, 140);
  const runDir = join(runsDir(cwd), runId);
  await mkdir(runDir, { recursive: true });
  return { runId, runDir };
}

export async function writeLatestRun(cwd: string, runId: string, runDir: string): Promise<void> {
  await mkdir(agentCostDir(cwd), { recursive: true });
  await writeFile(
    join(agentCostDir(cwd), "latest.json"),
    JSON.stringify({ runId, runDir: resolve(runDir), updatedAt: new Date().toISOString() }, null, 2),
    "utf8"
  );
}

export async function createCompareDir(cwd: string, baselineRunId: string, candidateRunId: string): Promise<{ compareId: string; compareDir: string }> {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const compareId = `${stamp}-${slugify(baselineRunId)}-vs-${slugify(candidateRunId)}`.slice(0, 160);
  const compareDir = join(comparesDir(cwd), compareId);
  await mkdir(compareDir, { recursive: true });
  return { compareId, compareDir };
}

export async function resolveRunDir(cwd: string, runArg?: string): Promise<string> {
  if (runArg) {
    const direct = resolve(cwd, runArg);
    try {
      await access(direct);
      return direct;
    } catch {
      const byId = join(runsDir(cwd), runArg);
      await access(byId);
      return byId;
    }
  }

  try {
    const latest = JSON.parse(await readFile(join(agentCostDir(cwd), "latest.json"), "utf8")) as { runDir?: string };
    if (latest.runDir) {
      return latest.runDir;
    }
  } catch {
    // Fall through to directory scan.
  }

  const dir = runsDir(cwd);
  const entries = await readdir(dir, { withFileTypes: true });
  const runDirs = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  const latest = runDirs.at(-1);
  if (!latest) {
    throw new Error("No agent-cost runs found. Run `agent-cost run -- <command>` first.");
  }
  return join(dir, latest);
}
