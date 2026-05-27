import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { GitSnapshot } from "./types.js";

const execFileAsync = promisify(execFile);

async function git(args: string[], cwd: string): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    maxBuffer: 20 * 1024 * 1024
  });
  return stdout.trimEnd();
}

export async function snapshotGit(cwd: string): Promise<GitSnapshot> {
  try {
    await git(["rev-parse", "--is-inside-work-tree"], cwd);
    const [head, branch, status] = await Promise.all([
      git(["rev-parse", "HEAD"], cwd).catch(() => ""),
      git(["branch", "--show-current"], cwd).catch(() => ""),
      git(["status", "--short"], cwd).catch(() => "")
    ]);
    return {
      isRepo: true,
      head: head || undefined,
      branch: branch || undefined,
      status
    };
  } catch (error) {
    return {
      isRepo: false,
      error: error instanceof Error ? error.message : String(error)
    };
  }
}

export async function getGitDiff(cwd: string): Promise<string> {
  try {
    await git(["rev-parse", "--is-inside-work-tree"], cwd);
    return await git(["diff", "--no-ext-diff"], cwd);
  } catch {
    return "";
  }
}

