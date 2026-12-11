// Install third-party skills that skills.json lists but this device does not have.
// skills.json records where each installed skill came from. On a new device, Sync runs
// the skills CLI for the missing ones, so the device gets the same skills without copies.
import { existsSync, lstatSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Dirs, SkillsJson } from "./scan";
import { run, type RunResult } from "./util";

/** The installer name skills.json uses for the open skills CLI (npx skills). */
export const SKILLS_CLI = "npx skills";

const SOURCE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** Paseo skills: on a device where the Paseo app manages them, Paseo installs and updates them itself. */
const PASEO_SKILL = /^paseo(-|$)/;
const MARKER = ".paseo-managed-files.json";

export interface InstallPlan {
  /** One skills CLI call per source. */
  installs: Array<{ source: string; skills: string[]; args: string[] }>;
  /** Missing skills that are not installed, with the reason. */
  skipped: Array<{ name: string; source: string; reason: string }>;
}

function present(p: string): boolean {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

/** True when the Paseo app manages skills in one of the agent folders (a skill folder has .paseo-managed-files.json). */
export function paseoManagesSkills(dirs: Pick<Dirs, "claude" | "agents">): boolean {
  for (const dir of [dirs.claude, dirs.agents]) {
    let names: string[] = [];
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    if (names.some((n) => PASEO_SKILL.test(n) && existsSync(join(dir, n, MARKER)))) return true;
  }
  return false;
}

export function installArgs(source: string, skills: string[]): string[] {
  return ["-y", "skills", "add", source, ...skills.flatMap((s) => ["--skill", s]), "-g", "-y", "-a", "claude-code", "-a", "codex"];
}

/**
 * Which skills to install. A skill counts as present when anything (a folder, a link, even a
 * broken link) is at its name in the Claude or the shared agents folder: the plugin never
 * writes over a copy that is already there.
 */
export function planInstall(skillsJson: SkillsJson, dirs: Pick<Dirs, "claude" | "agents">): InstallPlan {
  const plan: InstallPlan = { installs: [], skipped: [] };
  const paseoManaged = paseoManagesSkills(dirs);
  for (const s of skillsJson.sources) {
    if (s.installer !== SKILLS_CLI) continue;
    const missing = [...new Set(s.skills)].filter((n) => !present(join(dirs.claude, n)) && !present(join(dirs.agents, n)));
    if (!missing.length) continue;
    if (!SOURCE.test(s.source)) {
      for (const n of missing) plan.skipped.push({ name: n, source: s.source, reason: "the source is not in owner/repo form" });
      continue;
    }
    const names: string[] = [];
    for (const n of missing) {
      if (!NAME.test(n)) plan.skipped.push({ name: n, source: s.source, reason: "not a valid skill name" });
      else if (paseoManaged && PASEO_SKILL.test(n)) plan.skipped.push({ name: n, source: s.source, reason: "the Paseo app manages paseo skills on this device" });
      else names.push(n);
    }
    if (names.length) plan.installs.push({ source: s.source, skills: names, args: installArgs(s.source, names) });
  }
  return plan;
}

export async function findNpx(): Promise<string> {
  for (const p of ["/opt/homebrew/bin/npx", "/usr/local/bin/npx", "/usr/bin/npx"]) if (existsSync(p)) return p;
  const r = await run("/bin/sh", ["-lc", "command -v npx"]);
  return r.code === 0 ? r.stdout.trim() : "";
}

export type Runner = (cmd: string, args: string[], env: Record<string, string>) => Promise<RunResult>;

const defaultRunner: Runner = (cmd, args, env) =>
  new Promise((resolve) => {
    void import("node:child_process").then(({ execFile }) =>
      execFile(cmd, args, { cwd: tmpdir(), env, timeout: 300_000, maxBuffer: 16 * 1024 * 1024, encoding: "utf8" }, (err, stdout, stderr) =>
        resolve({ code: err ? 1 : 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") }),
      ),
    );
  });

function lastLine(r: RunResult): string {
  // eslint-disable-next-line no-control-regex
  const lines = (r.stderr + "\n" + r.stdout).replace(/\x1b\[[0-9;]*m/g, "").split("\n").map((l) => l.trim()).filter(Boolean);
  return lines.pop() ?? `exit code ${r.code}`;
}

/** Run the plan. Returns one line per step for the Sync result. Never throws. */
export async function installMissing(
  skillsJson: SkillsJson,
  dirs: Pick<Dirs, "claude" | "agents">,
  opts: { npx?: string; env?: NodeJS.ProcessEnv; runner?: Runner } = {},
): Promise<{ installed: string[]; failed: string[]; steps: string[] }> {
  const plan = planInstall(skillsJson, dirs);
  const steps: string[] = plan.skipped.map((s) => `Did not install ${s.name} (${s.source}): ${s.reason}.`);
  const installed: string[] = [];
  const failed: string[] = [];
  if (!plan.installs.length) return { installed, failed, steps };
  const npx = opts.npx ?? (await findNpx());
  if (!npx) {
    for (const i of plan.installs) failed.push(...i.skills);
    steps.push(`Could not install ${failed.join(", ")}: npx (Node.js) is not on this device.`);
    return { installed, failed, steps };
  }
  const base = opts.env ?? process.env;
  // The daemon may run with a short PATH (systemd) and NODE_ENV=production; npx needs node next to it.
  const env: Record<string, string> = {
    ...(Object.fromEntries(Object.entries(base).filter(([, v]) => typeof v === "string")) as Record<string, string>),
    PATH: [dirname(npx), base.PATH ?? "/usr/bin:/bin"].join(":"),
    NODE_ENV: "",
    DISABLE_TELEMETRY: "1",
    DO_NOT_TRACK: "1",
  };
  const runner = opts.runner ?? defaultRunner;
  for (const i of plan.installs) {
    const r = await runner(npx, i.args, env);
    const ok = r.code === 0 && i.skills.every((n) => present(join(dirs.claude, n)) || present(join(dirs.agents, n)));
    if (ok) {
      installed.push(...i.skills);
      steps.push(`Installed ${i.skills.join(", ")} from ${i.source}.`);
    } else {
      failed.push(...i.skills);
      steps.push(`Could not install ${i.skills.join(", ")} from ${i.source}: ${lastLine(r)}`);
    }
  }
  return { installed, failed, steps };
}
