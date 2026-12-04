// Inventory: find every skill on this machine, decide where it came from, and how each harness sees it.
// Read-only. No network.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { Copy, Harness, Leftover, Origin, ProjectInfo, SkillGroup, SlotState } from "../shared/contracts";
import { lintSkill, parseFrontmatter } from "./lint";
import { tildify } from "./util";

export interface Dirs {
  claude: string;
  agents: string;
  codex: string;
  pi: string;
}

export interface SkillsJson {
  version: number;
  origins: Record<string, { origin: Origin; source?: string; installer?: string; projects?: string[] }>;
  sources: Array<{ installer: string; source: string; skills: string[] }>;
}

export interface ScanInput {
  home: string;
  dirs: Dirs;
  repoPath: string;
  projectRoots: string[];
  skillsJson: SkillsJson;
}

export interface Inventory {
  scannedAt: string;
  groups: SkillGroup[];
  projects: ProjectInfo[];
  leftovers: Leftover[];
  gstackFolders: number;
}

/** Which harnesses read a folder kind. */
const SERVES: Record<string, Harness[]> = {
  claude: ["claude"],
  agents: ["codex", "pi"],
  codex: ["codex"],
  pi: ["pi"],
  repo: [],
  ".claude": ["claude"],
  ".agents": ["codex", "pi"],
  ".codex": ["codex"],
  ".pi": ["pi"],
  ".ai": [],
  ".cursor": [],
  ".github": [],
  ".junie": [],
};

const PROJECT_DIRS = [".ai", ".claude", ".agents", ".codex", ".pi", ".cursor", ".github", ".junie"];

function git(cwd: string, args: string[]): string | null {
  try {
    return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 }).trim();
  } catch {
    return null;
  }
}

function list(dir: string): string[] {
  try {
    return readdirSync(dir).filter((n) => !n.startsWith("."));
  } catch {
    return [];
  }
}

function lstat(p: string) {
  try {
    return lstatSync(p);
  } catch {
    return null;
  }
}

function real(p: string): string | null {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
}

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function hasSkillBelow(dir: string, depth = 3): boolean {
  if (depth < 0) return false;
  for (const n of list(dir)) {
    const p = join(dir, n);
    if (n === "SKILL.md") return true;
    if (isDir(p) && hasSkillBelow(p, depth - 1)) return true;
  }
  return false;
}

/** "git@github-alias:Owner/Repo.git" and "https://github.com/owner/repo" both become "owner/repo". */
export function remoteKey(remote: string | null | undefined): string {
  if (!remote) return "";
  const m = /[:/]([^/:]+)\/([^/]+?)(?:\.git)?\/?$/.exec(remote.trim());
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : remote.trim().toLowerCase();
}

export function readSkillsJson(repoPath: string): SkillsJson {
  try {
    const d = JSON.parse(readFileSync(join(repoPath, "skills.json"), "utf8"));
    return { version: 1, origins: d.origins ?? {}, sources: d.sources ?? [] };
  } catch {
    return { version: 1, origins: {}, sources: [] };
  }
}

function readLock(home: string): Record<string, string> {
  try {
    const d = JSON.parse(readFileSync(join(home, ".agents/.skill-lock.json"), "utf8"));
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries<any>(d.skills ?? d)) out[k] = v?.source ?? v?.sourceUrl ?? "skills CLI";
    return out;
  } catch {
    return {};
  }
}

interface RawCopy {
  name: string;
  scope: "user" | "project";
  project?: ProjectCtx;
  dir: string; // folder kind
  path: string;
  realPath: string | null;
  linkTarget: string | null;
  hasSkillMd: boolean;
  text: string;
  tracked: boolean | null;
}

interface ProjectCtx {
  id: string;
  root: string;
  remote: string | null;
  worktrees: string[];
  boost: string[];
  source: string[]; // committed in .ai/skills
}

function readCopy(name: string, path: string, dir: string, scope: RawCopy["scope"], project?: ProjectCtx, tracked: boolean | null = null): RawCopy {
  const st = lstat(path);
  const isLink = !!st?.isSymbolicLink();
  const realPath = real(path);
  const md = realPath ? join(realPath, "SKILL.md") : "";
  const hasSkillMd = !!md && existsSync(md);
  let text = "";
  if (hasSkillMd) {
    try {
      text = readFileSync(md, "utf8");
    } catch {
      /* unreadable */
    }
  }
  return { name, scope, project, dir, path, realPath, linkTarget: isLink ? readlinkSync(path) : null, hasSkillMd, text, tracked };
}

function describeProject(root: string): ProjectCtx | null {
  const common = git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (!common) return null;
  const top = git(root, ["rev-parse", "--show-toplevel"]) ?? root;
  let boost: string[] = [];
  try {
    boost = JSON.parse(readFileSync(join(top, "boost.json"), "utf8")).skills ?? [];
  } catch {
    /* not a Laravel Boost project */
  }
  const source = [...new Set((git(top, ["ls-files", "--", ".ai/skills"]) ?? "").split("\n").filter(Boolean).map((f) => f.split("/")[2]!))];
  return { id: common, root: top, remote: git(top, ["remote", "get-url", "origin"]), worktrees: [top], boost, source };
}

export function isGstack(name: string, path: string, realPath: string | null, text: string, gstackRoots: string[]): string | null {
  if (name === "gstack" || name.startsWith("gstack-")) return "name starts with gstack";
  if (existsSync(join(path, ".gstack-owned"))) return ".gstack-owned marker";
  const desc = parseFrontmatter(text).fields.description ?? "";
  if (/\(gstack\)/.test(desc)) return 'description says "(gstack)"';
  const target = realPath ?? (lstat(path)?.isSymbolicLink() ? readlinkSync(path) : "");
  if (/\/gstack(\/|$)/.test(target)) return "link into a gstack checkout";
  for (const root of gstackRoots) if (existsSync(join(root, name, "SKILL.md")) || existsSync(join(root, name, "SKILL.md.tmpl"))) return "name matches a skill in the gstack checkout";
  return null;
}

function classify(
  c: RawCopy,
  input: ScanInput,
  lock: Record<string, string>,
  gstackRoots: string[],
  gstackSource: string,
): { origin: Origin; evidence: string; sure: boolean; source: string | null } {
  const where = c.realPath ?? c.path;
  const set = input.skillsJson.origins[c.name];
  if (set && c.scope === "user") return { origin: set.origin, evidence: "set by you", sure: true, source: set.source ?? null };
  const g = isGstack(c.name, c.path, c.realPath, c.text, gstackRoots);
  if (g) return { origin: "gstack", evidence: `${g}; installed and updated by gstack`, sure: true, source: gstackSource };
  if (/\/skills\/synced\/[^/]+\//.test(where)) return { origin: "claude-ai", evidence: "in a skills/synced/<account> folder", sure: true, source: null };
  if (existsSync(join(where, ".paseo-managed-files.json")) || where.startsWith(join(input.home, ".paseo") + "/"))
    return { origin: "paseo", evidence: "managed by Paseo", sure: true, source: null };
  if (where.startsWith(join(input.home, ".claude/plugins") + "/")) return { origin: "claude-plugin", evidence: "inside a Claude Code plugin", sure: true, source: null };
  if (where.startsWith(input.repoPath + "/")) return { origin: "own", evidence: "in your skills repo", sure: true, source: null };
  const src = input.skillsJson.sources.find((s) => s.skills.includes(c.name));
  if (src && c.scope === "user") return { origin: "installed", evidence: `${src.installer} · ${src.source}`, sure: true, source: src.source };
  if (lock[c.name]) return { origin: "skills-cli", evidence: "in ~/.agents/.skill-lock.json", sure: true, source: lock[c.name]! };
  if (c.project) {
    if (c.project.source.includes(c.name))
      return {
        origin: "project",
        evidence: c.project.boost.includes(c.name) ? "source in .ai/skills, copied to agent folders by Laravel Boost" : "source committed in .ai/skills",
        sure: true,
        source: c.project.remote,
      };
    if (c.project.boost.includes(c.name)) return { origin: "laravel-boost", evidence: "listed in boost.json", sure: true, source: "laravel/boost" };
    if (c.tracked) return { origin: "project", evidence: "committed in the project repo", sure: true, source: c.project.remote };
  }
  if (existsSync(join(where, ".git"))) return { origin: "own-git", evidence: "the skill folder is its own git repo", sure: false, source: git(where, ["remote", "get-url", "origin"]) };
  const f = parseFrontmatter(c.text).fields;
  const vendor = ["license", "version", "author", "metadata"].filter((k) => f[k]);
  if (vendor.length) return { origin: "installed", evidence: `has ${vendor.join(", ")}`, sure: false, source: null };
  return { origin: c.project ? "project" : "own", evidence: "no installer found", sure: false, source: null };
}

function hash(text: string): string | null {
  return text ? createHash("sha1").update(text).digest("hex").slice(0, 12) : null;
}

export function scan(input: ScanInput): Inventory {
  const { home, dirs } = input;
  const lock = readLock(home);
  const gstackRoots = [...new Set([dirs.claude, dirs.agents].map((d) => real(join(d, "gstack"))).filter((r): r is string => !!r && existsSync(join(r, "SKILL.md"))))];
  const raws: RawCopy[] = [];
  const leftovers: Leftover[] = [];

  // --- user folders ---
  for (const [kind, dir] of Object.entries(dirs) as Array<[keyof Dirs, string]>) {
    for (const name of list(dir)) {
      const p = join(dir, name);
      const st = lstat(p);
      if (!st) continue;
      if (name === "synced" && !existsSync(join(p, "SKILL.md"))) {
        // claude.ai account skills: <dir>/synced/<bucket>/<skill>
        if (kind === "claude") {
          for (const bucket of list(p)) for (const s of list(join(p, bucket))) if (isDir(join(p, bucket, s))) raws.push(readCopy(s, join(p, bucket, s), kind, "user"));
        } else {
          leftovers.push({ path: tildify(p), kind: "no-skill-md", detail: "Old copy of the claude.ai skills. pi reads it too, so these skills load twice there." });
        }
        continue;
      }
      if (st.isSymbolicLink() && !real(p)) {
        leftovers.push({ path: tildify(p), kind: "broken-link", detail: `Points to ${tildify(readlinkSync(p))}, which does not exist.` });
        continue;
      }
      if (!isDir(p)) continue;
      if (!existsSync(join(p, "SKILL.md"))) {
        if (!hasSkillBelow(p)) leftovers.push({ path: tildify(p), kind: list(p).length ? "no-skill-md" : "empty", detail: list(p).length ? "No SKILL.md inside." : "Empty folder." });
        continue;
      }
      raws.push(readCopy(name, p, kind, "user"));
    }
  }
  // --- the skills repo itself ---
  for (const name of list(join(input.repoPath, "skills"))) {
    const p = join(input.repoPath, "skills", name);
    if (isDir(p)) raws.push(readCopy(name, p, "repo", "user"));
  }

  // --- projects: worktrees of one repo count once ---
  const byId = new Map<string, ProjectCtx>();
  for (const root of input.projectRoots) {
    if (!isDir(root)) continue;
    const p = describeProject(root);
    if (!p) continue;
    const seen = byId.get(p.id);
    if (seen) {
      if (!seen.worktrees.includes(p.root)) seen.worktrees.push(p.root);
    } else byId.set(p.id, p);
  }
  const projectFolders = new Map<string, ProjectInfo["folders"]>();
  for (const p of byId.values()) {
    const main = p.worktrees.find((w) => resolve(w, ".git") === p.id) ?? p.root;
    if (main !== p.root) {
      p.root = main;
      const again = describeProject(main);
      if (again) {
        p.boost = again.boost;
        p.source = again.source;
      }
    }
    const folders: ProjectInfo["folders"] = [];
    for (const d of PROJECT_DIRS) {
      const rel = `${d}/skills`;
      const dir = join(main, rel);
      const names = list(dir).filter((n) => isDir(join(dir, n)) || lstat(join(dir, n))?.isSymbolicLink());
      if (!names.length) continue;
      const trackedFiles = (git(main, ["ls-files", "--", rel]) ?? "").split("\n").filter(Boolean);
      const tracked = new Set(trackedFiles.map((f) => f.slice(rel.length + 1).split("/")[0]!));
      folders.push({ dir: d, tracked: trackedFiles.length > 0, count: names.length });
      for (const n of names) raws.push(readCopy(n, join(dir, n), d, "project", p, tracked.has(n)));
    }
    projectFolders.set(p.id, folders);
  }

  // --- group copies ---
  const groups = new Map<string, RawCopy[]>();
  for (const r of raws) {
    const key = `${r.scope === "user" ? "user" : tildify(r.project!.root)}::${r.name}`;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(r);
  }

  let gstackFolders = 0;
  // The repo the gstack checkout came from, for example garrytan/gstack.
  const gstackSource = gstackRoots.map((r) => remoteKey(git(r, ["remote", "get-url", "origin"]))).find(Boolean) || "garrytan/gstack";
  const out: SkillGroup[] = [];
  for (const [key, copies] of groups) {
    const verdicts = copies.map((c) => classify(c, input, lock, gstackRoots, gstackSource));
    // gstack is installed from its repo and updates itself. It is listed under Installed and never adopted or linked.
    const gstackVerdict = verdicts.find((v) => v.origin === "gstack");
    if (gstackVerdict) gstackFolders += copies.length;
    // the most certain verdict wins; the repo copy wins over all
    const repoIdx = copies.findIndex((c) => c.dir === "repo");
    const idx = repoIdx >= 0 ? repoIdx : Math.max(0, verdicts.findIndex((v) => v.sure));
    const verdict =
      repoIdx >= 0 && !input.skillsJson.origins[copies[0]!.name]
        ? { origin: "own" as Origin, evidence: "in your skills repo", sure: true, source: null }
        : (gstackVerdict ?? verdicts[idx]!);
    const best = copies.find((c) => c.dir === "repo") ?? copies.find((c) => c.hasSkillMd) ?? copies[0]!;
    const lint = best.realPath ? lintSkill(best.realPath, { folderName: best.name }) : { issues: [], lines: 0, description: "" };
    const hashes = new Set(copies.map((c) => hash(c.text)).filter(Boolean));
    const slots = {} as Record<Harness, SlotState>;
    for (const h of ["claude", "codex", "pi"] as Harness[]) {
      const serving = copies.filter((c) => (SERVES[c.dir] ?? []).includes(h));
      if (!serving.length) slots[h] = "missing";
      else if (!serving.some((c) => c.hasSkillMd)) slots[h] = "broken";
      else {
        const servingHashes = new Set(serving.map((c) => hash(c.text)).filter(Boolean));
        const otherHashes = hashes.size > 1;
        const affected = lint.issues.some((i) => (i.level === "warn" || i.level === "error") && i.harnesses.includes(h));
        slots[h] = servingHashes.size > 1 || (otherHashes && verdict.origin !== "claude-ai" && verdict.origin !== "gstack") || affected ? "differs" : "same";
      }
    }
    const projectCtx = copies[0]!.project;
    const onlyIn = copies[0]!.scope === "user" ? (input.skillsJson.origins[copies[0]!.name]?.projects ?? []) : [];
    out.push({
      key,
      name: copies[0]!.name,
      description: lint.description,
      scope: copies[0]!.scope,
      project: projectCtx ? tildify(projectCtx.root) : null,
      origin: verdict.origin,
      originEvidence: verdict.evidence,
      originSure: verdict.sure,
      source: verdict.source,
      inRepo: repoIdx >= 0,
      copies: copies.map(
        (c): Copy => ({
          path: tildify(c.path),
          dir: c.dir,
          realPath: c.realPath ? tildify(c.realPath) : null,
          linkTarget: c.linkTarget ? tildify(c.linkTarget) : null,
          linkedToRepo: !!c.realPath && c.dir !== "repo" && c.realPath.startsWith(input.repoPath + "/"),
          hash: hash(c.text),
          modifiedAt: c.hasSkillMd ? statSync(join(c.realPath!, "SKILL.md")).mtime.toISOString() : null,
          tracked: c.tracked,
          gitDirty: !!c.realPath && existsSync(join(c.realPath, ".git")) && (git(c.realPath, ["status", "--porcelain"]) ?? "").length > 0,
          problem: c.linkTarget && !c.realPath ? "broken link" : !c.hasSkillMd ? "no SKILL.md" : null,
        }),
      ),
      versions: hashes.size,
      slots,
      issues: lint.issues,
      lines: lint.lines,
      onlyIn,
    });
  }

  const projects: ProjectInfo[] = [...byId.values()].map((p) => ({
    root: tildify(p.root),
    name: basename(p.root),
    remote: p.remote,
    worktrees: p.worktrees.length - 1,
    skills: out.filter((g) => g.project === tildify(p.root)).length,
    folders: projectFolders.get(p.id) ?? [],
  }));

  out.sort((a, b) => a.name.localeCompare(b.name));
  return { scannedAt: new Date().toISOString(), groups: out, projects: projects.sort((a, b) => b.skills - a.skills || a.name.localeCompare(b.name)), leftovers, gstackFolders };
}
