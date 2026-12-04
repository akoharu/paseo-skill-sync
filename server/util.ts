import { execFile } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

// Demo mode points "~" at a fictional home folder, so the whole plugin reads and shows sample data.
let homeOverride: string | null = null;
export function setHomeOverride(path: string | null): void {
  homeOverride = path;
}
export function homeDir(): string {
  return homeOverride ?? homedir();
}

export function expandHome(p: string): string {
  if (!p) return p;
  if (p === "~") return homeDir();
  if (p.startsWith("~/")) return join(homeDir(), p.slice(2));
  return p;
}

/** Show a path with the home folder as "~", so the UI never prints the user name. */
export function tildify(p: string): string {
  const home = homeDir();
  return p === home ? "~" : p.startsWith(home + "/") ? "~" + p.slice(home.length) : p;
}

export function resolveIn(base: string, p: string): string {
  const e = expandHome(p);
  return isAbsolute(e) ? e : join(base, e);
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export function run(cmd: string, args: string[], opts: { cwd?: string; timeoutMs?: number; input?: string } = {}): Promise<RunResult> {
  return new Promise((resolve) => {
    const child = execFile(
      cmd,
      args,
      { cwd: opts.cwd, timeout: opts.timeoutMs ?? 20_000, maxBuffer: 16 * 1024 * 1024, encoding: "utf8" },
      (err, stdout, stderr) => {
        const code = err ? (typeof (err as { code?: unknown }).code === "number" ? ((err as { code: number }).code) : 1) : 0;
        resolve({ code, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
      },
    );
    if (opts.input !== undefined) {
      child.stdin?.end(opts.input);
    }
  });
}

export function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

export function listDirs(p: string): string[] {
  try {
    return readdirSync(p, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith("."))
      .map((d) => join(p, d.name));
  } catch {
    return [];
  }
}

export function fileExists(p: string): boolean {
  return existsSync(p);
}

/** Local calendar day (YYYY-MM-DD) for a Date. */
export function localDay(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function lastDays(n: number, now = new Date()): string[] {
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    out.push(localDay(d));
  }
  return out;
}

/** Remove credentials from a git remote URL before it reaches the client. */
export function cleanRemote(url: string): string {
  return url.replace(/\/\/[^@/]+@/, "//").trim();
}
