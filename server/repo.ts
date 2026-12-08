// Everything that changes files: the skills repo, links in agent folders, and cleanup.
// Nothing is deleted: replaced folders and leftovers move to a dated trash folder.
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { basename, dirname, join } from "node:path";
import type { Origin, RepoState } from "../shared/contracts";
import { lintSkill } from "./lint";
import { readSkillsJson, type Dirs, type SkillsJson } from "./scan";
import { homeDir, expandHome, run, tildify } from "./util";

const GIT = "/usr/bin/git";

export function trashDir(): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return join(homeDir(), ".agent-skills-trash", stamp);
}

function moveToTrash(path: string, trash: string, label: string): string {
  mkdirSync(trash, { recursive: true });
  let dest = join(trash, label);
  for (let i = 2; existsSync(dest); i++) dest = join(trash, `${label}-${i}`);
  renameSync(path, dest);
  return dest;
}

function isLink(p: string): boolean {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

function realOrNull(p: string): string | null {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
}

async function git(repo: string, args: string[], env?: Record<string, string>, timeoutMs = 60_000) {
  if (env) {
    const { execFile } = await import("node:child_process");
    return new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
      execFile(GIT, ["-C", repo, ...args], { env: { ...process.env, ...env }, timeout: timeoutMs, encoding: "utf8" }, (err, stdout, stderr) =>
        resolve({ code: err ? 1 : 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") }),
      );
    });
  }
  return run(GIT, ["-C", repo, ...args], { timeoutMs });
}

// ---------- GitHub auth ----------

export async function findGh(): Promise<string> {
  for (const p of ["/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/usr/bin/gh"]) if (existsSync(p)) return p;
  const r = await run("/bin/sh", ["-lc", "command -v gh"]);
  return r.code === 0 ? r.stdout.trim() : "";
}

export async function ghAccounts(gh: string): Promise<Array<{ login: string; active: boolean }>> {
  if (!gh) return [];
  const r = await run(gh, ["auth", "status", "--hostname", "github.com"]);
  const lines = (r.stdout + "\n" + r.stderr).split("\n");
  const out: Array<{ login: string; active: boolean }> = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /Logged in to github\.com account (\S+)/.exec(lines[i]!);
    if (m) out.push({ login: m[1]!, active: /Active account: true/.test(lines.slice(i + 1, i + 4).join(" ")) });
  }
  return out;
}

function ownerOf(remote: string | null): string {
  const m = /github\.com[:/]([^/]+)\//.exec(remote ?? "");
  return m?.[1] ?? "";
}

/** Env for git commands that talk to GitHub with one gh account's token, without saving it anywhere. */
async function authEnv(account: string, remote: string | null): Promise<Record<string, string>> {
  const gh = await findGh();
  const user = account || ownerOf(remote);
  if (!gh || !user || !/github\.com/.test(remote ?? "")) return { GIT_TERMINAL_PROMPT: "0" };
  const r = await run(gh, ["auth", "token", "--user", user]);
  const token = r.stdout.trim();
  if (r.code !== 0 || !token) return { GIT_TERMINAL_PROMPT: "0" };
  return {
    GIT_TERMINAL_PROMPT: "0",
    SKILLS_TOKEN: token,
    // An empty helper first clears the user's own helpers (for example the macOS keychain with another account).
    GIT_CONFIG_COUNT: "2",
    GIT_CONFIG_KEY_0: "credential.helper",
    GIT_CONFIG_VALUE_0: "",
    GIT_CONFIG_KEY_1: "credential.helper",
    GIT_CONFIG_VALUE_1: "!f() { echo username=x-access-token; echo password=$SKILLS_TOKEN; }; f",
  };
}

// ---------- repo state ----------

let lastFetchAt: string | null = null;

export async function repoState(repo: string): Promise<RepoState> {
  const exists = existsSync(repo);
  const isGit = exists && existsSync(join(repo, ".git"));
  const skills = (() => {
    try {
      return readdirSync(join(repo, "skills")).filter((n) => !n.startsWith(".")).length;
    } catch {
      return 0;
    }
  })();
  if (!isGit) return { path: tildify(repo), exists, isGit, remote: null, branch: null, dirty: 0, ahead: null, behind: null, lastCommit: null, lastFetchAt, skills };
  const remote = (await git(repo, ["remote", "get-url", "origin"])).stdout.trim() || null;
  const branch = (await git(repo, ["branch", "--show-current"])).stdout.trim() || null;
  const dirty = (await git(repo, ["status", "--porcelain"])).stdout.split("\n").filter(Boolean).length;
  let ahead: number | null = null;
  let behind: number | null = null;
  const counts = await git(repo, ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"]);
  if (counts.code === 0) {
    const [a, b] = counts.stdout.trim().split(/\s+/).map(Number);
    ahead = a ?? null;
    behind = b ?? null;
  }
  const log = (await git(repo, ["log", "-1", "--format=%h%x09%s%x09%cI"])).stdout.trim();
  const [hash, subject, at] = log.split("\t");
  return {
    path: tildify(repo),
    exists,
    isGit,
    remote: remote ? remote.replace(/\/\/[^@/]+@/, "//") : null,
    branch,
    dirty,
    ahead,
    behind,
    lastCommit: hash ? { hash: hash!, subject: subject ?? "", at: at ?? "" } : null,
    lastFetchAt,
    skills,
  };
}

const README = `# Agent skills

## Human-friendly overview

This repo holds my own agent skills in one place, so every device and every coding agent
(Claude Code, Codex, pi) uses the same skills. The Paseo "Skills" plugin manages it.

---

- \`skills/<name>/\` – one skill per folder, in the open Agent Skills format (agentskills.io).
- \`evals/<name>/evals.json\` – test cases, kept outside the skill so agents never load them.
- \`skills.json\` – origin choices and third-party sources (installed again on a new device, not copied).
- \`skill-authoring.md\` – the rules an agent follows when it writes a new skill.
`;

export async function setupRepo(repo: string, remote: string, account: string, authoringRules: string): Promise<string> {
  if (existsSync(join(repo, ".git"))) return `${tildify(repo)} is already a git repo. Nothing changed.`;
  if (existsSync(repo) && readdirSync(repo).length) throw new Error(`${tildify(repo)} exists and is not empty. Pick another folder in Settings.`);
  const url = !remote ? "" : /^[\w.-]+\/[\w.-]+$/.test(remote) ? `https://github.com/${remote}.git` : remote;
  if (url) {
    mkdirSync(dirname(repo), { recursive: true });
    const env = await authEnv(account, url);
    const { execFile } = await import("node:child_process");
    const r = await new Promise<{ code: number; stderr: string }>((resolve) =>
      execFile(GIT, ["clone", url, repo], { env: { ...process.env, ...env }, timeout: 120_000 }, (err, _o, stderr) => resolve({ code: err ? 1 : 0, stderr: String(stderr) })),
    );
    if (r.code !== 0) throw new Error(`Clone failed: ${r.stderr.trim().split("\n").pop()}`);
    mkdirSync(join(repo, "skills"), { recursive: true });
    return `Cloned ${remote} to ${tildify(repo)}.`;
  }
  mkdirSync(join(repo, "skills"), { recursive: true });
  mkdirSync(join(repo, "evals"), { recursive: true });
  writeFileSync(join(repo, "skills", ".gitkeep"), "");
  writeFileSync(join(repo, "evals", ".gitkeep"), "");
  writeFileSync(join(repo, ".gitignore"), ".DS_Store\n*.log\n");
  writeFileSync(join(repo, "skills.json"), JSON.stringify({ version: 1, origins: {}, sources: [] }, null, 2) + "\n");
  writeFileSync(join(repo, "skill-authoring.md"), authoringRules);
  writeFileSync(join(repo, "README.md"), README);
  await git(repo, ["init", "-q", "-b", "main"]);
  await git(repo, ["add", "-A"]);
  await git(repo, ["commit", "-q", "-m", "Start the agent skills repo"]);
  return `Started a new repo in ${tildify(repo)}. Add a GitHub remote in Settings to sync it.`;
}

function writeSkillsJson(repo: string, data: SkillsJson) {
  writeFileSync(join(repo, "skills.json"), JSON.stringify(data, null, 2) + "\n");
}

export async function commit(repo: string, message: string, paths: string[] = ["-A"]): Promise<boolean> {
  await git(repo, ["add", ...paths]);
  const st = await git(repo, ["diff", "--cached", "--quiet"]);
  if (st.code === 0) return false;
  const r = await git(repo, ["commit", "-q", "-m", message]);
  if (r.code !== 0) throw new Error(`Commit failed: ${r.stderr.trim()}`);
  return true;
}

// ---------- origin ----------

export async function setOrigin(repo: string, names: string[], origin: Origin, source?: string, installer?: string): Promise<string> {
  if (!existsSync(join(repo, ".git"))) throw new Error("Set up the skills repo first, so your choices sync to other devices.");
  const data = readSkillsJson(repo);
  for (const n of names) data.origins[n] = { origin, ...(source ? { source } : {}), ...(installer ? { installer } : {}) };
  if (origin === "installed" && source) {
    const entry = data.sources.find((s) => s.source === source) ?? (data.sources.push({ installer: installer || "by hand", source, skills: [] }), data.sources[data.sources.length - 1]!);
    entry.skills = [...new Set([...entry.skills, ...names])].sort();
    if (installer) entry.installer = installer;
  } else {
    for (const s of data.sources) s.skills = s.skills.filter((n) => !names.includes(n));
    data.sources = data.sources.filter((s) => s.skills.length);
  }
  writeSkillsJson(repo, data);
  await commit(repo, `Mark ${names.length === 1 ? names[0] : `${names.length} skills`} as ${origin}${source ? ` (${source})` : ""}`, ["skills.json"]);
  return `Saved: ${names.length} skill${names.length > 1 ? "s" : ""} marked as ${origin}${source ? ` from ${source}` : ""}.`;
}

// ---------- adopt and link ----------

export interface CopyRef {
  path: string; // absolute
  dir: string;
}

/**
 * Make the repo the source of one skill: copy the chosen folder into repo/skills/<name>,
 * move every other copy in the user folders to the trash, and link the targets to the repo.
 */
export async function adopt(repo: string, name: string, from: string, copies: CopyRef[], targets: Dirs): Promise<string> {
  if (!existsSync(join(repo, ".git"))) throw new Error("Set up the skills repo first.");
  const src = realOrNull(from);
  if (!src || !existsSync(join(src, "SKILL.md"))) throw new Error(`${tildify(from)} has no SKILL.md.`);
  const dest = join(repo, "skills", name);
  if (existsSync(dest)) throw new Error(`${name} is already in the repo.`);
  const secrets = lintSkill(src).issues.filter((i) => i.id.startsWith("secret-"));
  if (secrets.length) throw new Error(`Not adopted: ${secrets[0]!.text}. Remove the secret first.`);
  cpSync(src, dest, { recursive: true, dereference: true, filter: (p) => !/(^|\/)(\.git|node_modules|\.DS_Store|__pycache__)(\/|$)/.test(p.slice(src.length)) });
  const trash = trashDir();
  const moved: string[] = [];
  for (const c of copies) {
    if (c.dir === "repo") continue;
    if (!["claude", "agents", "codex", "pi"].includes(c.dir)) continue;
    if (!existsSync(c.path) && !isLink(c.path)) continue;
    moved.push(`${tildify(c.path)} → ${tildify(moveToTrash(c.path, trash, `${c.dir}-${name}`))}`);
  }
  const linked: string[] = [];
  for (const dir of [targets.claude, targets.agents]) {
    mkdirSync(dir, { recursive: true });
    const p = join(dir, name);
    if (existsSync(p) || isLink(p)) moved.push(`${tildify(p)} → ${tildify(moveToTrash(p, trash, `${basename(dirname(dir))}-${name}`))}`);
    symlinkSync(dest, p);
    linked.push(tildify(p));
  }
  writeFileSync(join(trash, "README.txt"), `Moved by the Paseo Skills plugin on ${new Date().toISOString()} while adopting "${name}".\n${moved.join("\n")}\n`, { flag: "a" });
  await commit(repo, `Adopt ${name}`);
  return `${name} is now in the repo. Linked ${linked.join(" and ")}. Old copies are in ${tildify(trash)}.`;
}

/** Link every repo skill into the target folders. Folders with other content are left alone and reported. */
export function linkAll(repo: string, targets: Dirs, dryRun: boolean): string[] {
  const actions: string[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(join(repo, "skills")).filter((n) => !n.startsWith(".") && existsSync(join(repo, "skills", n, "SKILL.md")));
  } catch {
    return ["The repo has no skills folder."];
  }
  for (const n of names) {
    const dest = join(repo, "skills", n);
    for (const dir of [targets.claude, targets.agents]) {
      const p = join(dir, n);
      const r = realOrNull(p);
      if (r === realOrNull(dest)) continue;
      if (isLink(p) && !r) {
        actions.push(`Replace broken link ${tildify(p)}`);
        if (!dryRun) {
          rmSync(p);
          symlinkSync(dest, p);
        }
        continue;
      }
      if (existsSync(p)) {
        actions.push(`Skip ${tildify(p)}: a different copy is there. Adopt or compare it first.`);
        continue;
      }
      actions.push(`Link ${tildify(p)}`);
      if (!dryRun) {
        mkdirSync(dir, { recursive: true });
        symlinkSync(dest, p);
      }
    }
  }
  return actions;
}

// ---------- scope ----------

function unlinkGlobal(repo: string, name: string, targets: Dirs): string[] {
  const dest = realOrNull(join(repo, "skills", name));
  const out: string[] = [];
  for (const dir of [targets.claude, targets.agents]) {
    const p = join(dir, name);
    if (isLink(p) && (realOrNull(p) === dest || !realOrNull(p))) {
      rmSync(p);
      out.push(tildify(p));
    }
  }
  return out;
}

function setProjects(repo: string, name: string, projects: string[]) {
  const data = readSkillsJson(repo);
  const prev = data.origins[name] ?? { origin: "own" as Origin };
  if (projects.length) data.origins[name] = { ...prev, projects };
  else {
    const { projects: _drop, ...rest } = prev;
    data.origins[name] = rest;
  }
  writeSkillsJson(repo, data);
}

/** Project tags are labels only: which projects a skill belongs to. They never change where it loads. */
export async function setTags(repo: string, name: string, projects: string[]): Promise<string> {
  if (!existsSync(join(repo, ".git"))) throw new Error("Set up the skills repo first.");
  const clean = [...new Set(projects.map((p) => p.toLowerCase()))].sort();
  setProjects(repo, name, clean);
  await commit(repo, clean.length ? `Tag ${name}: ${clean.join(", ")}` : `Remove tags from ${name}`, ["skills.json"]);
  return clean.length ? `${name} is tagged ${clean.join(", ")}. It still loads everywhere.` : `${name} has no project tag now.`;
}

export async function scopeTeam(repo: string, name: string, src: string, projectRoot: string, copies: CopyRef[], targets: Dirs): Promise<string> {
  const real = realOrNull(src);
  if (!real || !existsSync(join(real, "SKILL.md"))) throw new Error(`${tildify(src)} has no SKILL.md.`);
  const secrets = lintSkill(real).issues.filter((i) => i.id.startsWith("secret-") || i.id === "abs-path");
  if (secrets.length) throw new Error(`Not moved: ${secrets[0]!.text}. A team repo must not get this. Fix it first.`);
  const dest = join(projectRoot, ".agents", "skills", name);
  if (existsSync(dest)) throw new Error(`${tildify(dest)} already exists.`);
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(real, dest, { recursive: true, dereference: true, filter: (p) => !/(^|\/)(\.git|node_modules|\.DS_Store|__pycache__)(\/|$)/.test(p.slice(real.length)) });
  const claudeLink = join(projectRoot, ".claude", "skills", name);
  if (!existsSync(claudeLink) && !isLink(claudeLink)) {
    mkdirSync(dirname(claudeLink), { recursive: true });
    symlinkSync(join("..", "..", ".agents", "skills", name), claudeLink);
  }
  const trash = trashDir();
  const moved: string[] = [];
  const inRepo = existsSync(join(repo, "skills", name));
  if (inRepo) unlinkGlobal(repo, name, targets);
  for (const c of copies) {
    if (c.dir === "repo" || !["claude", "agents", "codex", "pi"].includes(c.dir)) continue;
    if (!existsSync(c.path) && !isLink(c.path)) continue;
    moved.push(`${tildify(c.path)} → ${tildify(moveToTrash(c.path, trash, `${c.dir}-${name}`))}`);
  }
  if (inRepo) {
    moved.push(`${tildify(join(repo, "skills", name))} → ${tildify(moveToTrash(join(repo, "skills", name), trash, `repo-${name}`))}`);
    const data = readSkillsJson(repo);
    delete data.origins[name];
    writeSkillsJson(repo, data);
    await commit(repo, `Move ${name} to the ${basename(projectRoot)} project`);
  }
  if (moved.length) writeFileSync(join(trash, "README.txt"), `Moved by the Paseo Skills plugin on ${new Date().toISOString()} while moving "${name}" to ${tildify(projectRoot)}.\n${moved.join("\n")}\n`, { flag: "a" });
  return `${name} is now in ${tildify(dest)} with a link in .claude/skills. Commit it in the project so the team gets it.`;
}

export function cleanup(paths: string[]): string {
  const trash = trashDir();
  const done: string[] = [];
  for (const p of paths.map(expandHome)) {
    if (!existsSync(p) && !isLink(p)) continue;
    const label = `${basename(dirname(dirname(p)))}-${basename(dirname(p))}-${basename(p)}`.replace(/^\./, "");
    done.push(`${tildify(p)} → ${tildify(moveToTrash(p, trash, label))}`);
  }
  if (done.length) writeFileSync(join(trash, "README.txt"), `Moved by the Paseo Skills plugin cleanup on ${new Date().toISOString()}.\n${done.join("\n")}\n`, { flag: "a" });
  return done.length ? `Moved ${done.length} item${done.length > 1 ? "s" : ""} to ${tildify(trash)}. Delete that folder when you are sure.` : "Nothing to move.";
}

// ---------- sync ----------

export async function sync(repo: string, account: string, message?: string): Promise<{ ok: boolean; message: string; steps: string[] }> {
  const steps: string[] = [];
  if (!existsSync(join(repo, ".git"))) return { ok: false, message: "Set up the skills repo first.", steps };
  // never push a secret
  let names: string[] = [];
  try {
    names = readdirSync(join(repo, "skills")).filter((n) => !n.startsWith("."));
  } catch {
    /* no skills yet */
  }
  for (const n of names) {
    const s = lintSkill(join(repo, "skills", n)).issues.find((i) => i.id.startsWith("secret-"));
    if (s) return { ok: false, message: `Stopped: ${n}: ${s.text}. Remove it before you sync.`, steps };
  }
  if (await commit(repo, message || `Update skills from ${hostname().replace(/\.local$/, "")}`)) steps.push("Committed local changes.");
  const remote = (await git(repo, ["remote", "get-url", "origin"])).stdout.trim();
  if (!remote) return { ok: true, message: "Committed. The repo has no remote yet, so nothing was pushed.", steps };
  const env = await authEnv(account, remote);
  const fetch = await git(repo, ["fetch", "origin"], env);
  if (fetch.code !== 0) return { ok: false, message: `Fetch failed: ${fetch.stderr.trim().split("\n").pop()}`, steps };
  lastFetchAt = new Date().toISOString();
  const branch = (await git(repo, ["branch", "--show-current"])).stdout.trim() || "main";
  const hasRemoteBranch = (await git(repo, ["rev-parse", "--verify", "--quiet", `origin/${branch}`])).code === 0;
  if (hasRemoteBranch) {
    const pull = await git(repo, ["rebase", `origin/${branch}`]);
    if (pull.code !== 0) {
      await git(repo, ["rebase", "--abort"]);
      return { ok: false, message: "Your changes and the remote changes touch the same lines. Open the repo and merge by hand, or ask an agent.", steps };
    }
    steps.push("Pulled remote changes.");
  }
  const push = await git(repo, ["push", "-u", "origin", branch], env);
  if (push.code !== 0) return { ok: false, message: `Push failed: ${push.stderr.trim().split("\n").pop()}`, steps };
  steps.push("Pushed.");
  return { ok: true, message: `In sync with ${remote.replace(/\/\/[^@/]+@/, "//").replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "")}.`, steps };
}

/** Ask GitHub for new commits (read-only fetch), so the strip can show "N to pull". */
export async function fetchRemote(repo: string, account: string): Promise<string | null> {
  if (!existsSync(join(repo, ".git"))) return null;
  const remote = (await git(repo, ["remote", "get-url", "origin"])).stdout.trim();
  if (!remote) return null;
  const r = await git(repo, ["fetch", "origin"], await authEnv(account, remote), 30_000);
  if (r.code !== 0) return `Could not reach GitHub: ${r.stderr.trim().split("\n").pop()}`;
  lastFetchAt = new Date().toISOString();
  return null;
}

export async function compare(a: string, b: string): Promise<string> {
  const { skillFiles } = await import("./lint");
  const { relative } = await import("node:path");
  const ra = new Set(skillFiles(a).map((f) => relative(a, f)));
  const rb = new Set(skillFiles(b).map((f) => relative(b, f)));
  const all = [...new Set([...ra, ...rb])].sort((x, y) => (x === "SKILL.md" ? -1 : y === "SKILL.md" ? 1 : x.localeCompare(y)));
  let out = "";
  const only: string[] = [];
  for (const f of all) {
    if (!ra.has(f) || !rb.has(f)) {
      only.push(`${f}: only in copy ${ra.has(f) ? "A" : "B"}`);
      continue;
    }
    const r = await run(GIT, ["diff", "--no-index", "--no-color", "--", join(a, f), join(b, f)], { timeoutMs: 15_000 });
    if (r.stdout) out += r.stdout.replaceAll(join(a, f), `A/${f}`).replaceAll(join(b, f), `B/${f}`);
    if (out.length > 60_000) break;
  }
  return (only.length ? only.join("\n") + "\n\n" : "") + out.slice(0, 60_000);
}

export function readText(p: string): string {
  return readFileSync(p, "utf8");
}
