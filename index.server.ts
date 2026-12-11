import type { PluginServerContext } from "@getpaseo/plugin/server";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  accountsRpc,
  adoptRpc,
  adoptManyRpc,
  agentPreviewRpc,
  agentStartRpc,
  cleanupRpc,
  compareRpc,
  fileRpc,
  skillFilesRpc,
  fixApplyRpc,
  fixPreviewRpc,
  inventoryRpc,
  linkRpc,
  nameCheckRpc,
  originSetRpc,
  originSuggestRpc,
  repoSetupRpc,
  repoSyncRpc,
  tagsRpc,
  moveToProjectRpc,
  validateRpc,
  type SkillGroup,
} from "./shared/contracts";
import { skillSettings, type SkillSettings } from "./shared/settings";
import { fixPrompt, newSkillPrompt } from "./server/agents";
import { DEFAULT_AUTHORING_RULES } from "./server/authoring-default";
import { autoFixes, lintSkill } from "./server/lint";
import { adopt, cleanup, compare, fetchRemote, findGh, ghAccounts, linkAll, repoState, scopeTeam, setOrigin, setTags, setupRepo, sync } from "./server/repo";
import { readSkillsJson, scan, type Dirs, type Inventory } from "./server/scan";
import { installMissing } from "./server/install";
import { listSkillFiles } from "./server/files";
import { suggestOrigins } from "./server/suggest";
import { VALIDATOR_JS } from "./server/validator-bundle";
import { expandHome, homeDir, run, setHomeOverride, tildify } from "./server/util";
import { DEMO_READ_ONLY, demoHome, demoProject, demoRepoState } from "./server/demo";

const DEFAULTS: SkillSettings = skillSettings.schema.parse({});
type Paseo = Parameters<Parameters<PluginServerContext["handle"]>[1]>[1]["paseo"];

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(skillSettings);

  async function current(): Promise<SkillSettings> {
    const r = await settings.read();
    const s = r.status === "ready" ? (r.values as SkillSettings) : DEFAULTS;
    // Demo mode: "~" means the fictional demo home for every handler, so nothing real is read or shown.
    setHomeOverride(s.demoMode ? demoHome() : null);
    return s;
  }
  // Changes are off in demo mode, and nothing reaches GitHub or an agent.
  async function notInDemo(): Promise<void> {
    if ((await current()).demoMode) throw new Error(DEMO_READ_ONLY);
  }
  settings.subscribe(() => {
    cache = null;
  });
  const repoOf = (s: SkillSettings) => expandHome(s.repoPath || DEFAULTS.repoPath);
  const dirsOf = (s: SkillSettings): Dirs => ({
    claude: expandHome(s.targets.claude),
    agents: expandHome(s.targets.agents),
    codex: expandHome(s.extraDirs.codex),
    pi: expandHome(s.extraDirs.pi),
  });

  /**
   * The validator lives in the skills repo (tools/validate-skill.mjs), so any agent on any device
   * can run it, with or without Paseo. The plugin refreshes it from its own lint code.
   */
  function validateCommand(repo: string): string {
    const file = join(repo, "tools", "validate-skill.mjs");
    if (existsSync(join(repo, ".git"))) {
      const current = existsSync(file) ? readFileSync(file, "utf8") : "";
      if (current !== VALIDATOR_JS) {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, VALIDATOR_JS);
      }
    }
    return existsSync(file) ? `node ${tildify(file)}` : "(validator not found: check the rules in this prompt by hand)";
  }

  async function projectRoots(paseo: Paseo, s: SkillSettings): Promise<string[]> {
    const out = new Set(s.projectRoots.map(expandHome));
    try {
      const list = await paseo.workspaces.list();
      for (const w of list.entries) {
        const any = w as unknown as { workspaceDirectory?: string; projectRootPath?: string };
        if (any.workspaceDirectory) out.add(any.workspaceDirectory);
        if (any.projectRootPath) out.add(any.projectRootPath);
      }
    } catch (e) {
      console.error("[skills] could not list workspaces", e);
    }
    return [...out];
  }

  let cache: { at: number; inv: Inventory } | null = null;
  async function inventory(paseo: Paseo, refresh = false): Promise<Inventory> {
    if (cache && !refresh && Date.now() - cache.at < 10_000) return cache.inv;
    const s = await current();
    const repo = repoOf(s);
    const inv = s.demoMode
      ? scan({ home: homeDir(), dirs: dirsOf(DEFAULTS), repoPath: repoOf(DEFAULTS), projectRoots: [demoProject(homeDir())], skillsJson: readSkillsJson(repoOf(DEFAULTS)) })
      : scan({ home: homeDir(), dirs: dirsOf(s), repoPath: repo, projectRoots: await projectRoots(paseo, s), skillsJson: readSkillsJson(repo) });
    cache = { at: Date.now(), inv };
    return inv;
  }
  const forget = () => {
    cache = null;
  };

  async function group(paseo: Paseo, key: string): Promise<SkillGroup> {
    const g = (await inventory(paseo)).groups.find((x) => x.key === key) ?? (await inventory(paseo, true)).groups.find((x) => x.key === key);
    if (!g) throw new Error("This skill is gone. Rescan.");
    return g;
  }

  /** The folder to change for a skill: the repo copy, else the first real copy. */
  function sourceFolder(g: SkillGroup): string {
    const c = g.copies.find((x) => x.dir === "repo") ?? g.copies.find((x) => x.realPath && !x.problem);
    if (!c?.realPath) throw new Error("No readable copy of this skill.");
    return expandHome(c.realPath);
  }

  async function resolveProvider(paseo: Paseo, setting: string): Promise<string> {
    if (setting.includes("/")) return setting;
    const snapshot = await paseo.providers.snapshot();
    const entry = snapshot.entries.find((e) => e.provider === setting);
    if (!entry) throw new Error(`Provider "${setting}" is not set up in Paseo.`);
    const models = (entry.models ?? []).filter((m) => m.isSelectable !== false);
    const compact = (snapshot.compactSnapshot?.entries ?? []).find((e) => e.provider === setting)?.models ?? [];
    const list: Array<{ id: string; isDefault?: boolean }> = models.length ? models : compact;
    const model = list.find((m) => m.isDefault) ?? list[0];
    if (!model) throw new Error(`Provider "${setting}" has no model to use.`);
    return `${setting}/${model.id}`;
  }

  // ---------- RPCs ----------

  server.handle(inventoryRpc, async ({ refresh, checkRemote }, { paseo }) => {
    const s = await current();
    const remoteError = checkRemote && !s.demoMode ? await fetchRemote(repoOf(s), s.ghAccount) : null;
    const inv = await inventory(paseo, refresh === true);
    return { ...inv, remoteError, repo: s.demoMode ? demoRepoState(inv.groups.filter((g) => g.inRepo).length) : await repoState(repoOf(s)) };
  });

  server.handle(compareRpc, async ({ a, b }) => {
    const diff = await compare(expandHome(a), expandHome(b));
    const files = [...diff.matchAll(/^diff --git a\/?(\S+) b\/?(\S+)/gm)].map((m) => m[2]!.replace(/^B\/?/, ""));
    return { diff, files };
  });

  server.handle(fileRpc, async ({ path }) => ({ text: readFileSync(expandHome(path), "utf8").slice(0, 200_000) }));

  server.handle(skillFilesRpc, async ({ path }) => listSkillFiles(expandHome(path)));

  server.handle(originSetRpc, async ({ names, origin, source, installer }) => {
    await notInDemo();
    try {
      const message = await setOrigin(repoOf(await current()), names, origin, source, installer);
      forget();
      return { ok: true, message };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  });

  server.handle(originSuggestRpc, async (_input, { paseo }) => ({ clusters: await suggestOrigins((await inventory(paseo)).groups) }));

  server.handle(adoptRpc, async ({ key, from }, { paseo }) => {
    await notInDemo();
    try {
      const s = await current();
      const g = await group(paseo, key);
      if (g.scope !== "user") throw new Error("Project skills stay in their project repo.");
      const copies = g.copies.map((c) => ({ path: expandHome(c.path), dir: c.dir }));
      const message = await adopt(repoOf(s), g.name, expandHome(from), copies, dirsOf(s));
      forget();
      return { ok: true, message };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  });

  server.handle(adoptManyRpc, async ({ keys }, { paseo }) => {
    await notInDemo();
    const s = await current();
    const inv = await inventory(paseo, true);
    const adopted: string[] = [];
    const skipped: Array<{ name: string; reason: string }> = [];
    for (const key of keys) {
      const g = inv.groups.find((x) => x.key === key);
      if (!g) continue;
      if (g.scope !== "user" || g.inRepo) continue;
      if (g.versions > 1) {
        skipped.push({ name: g.name, reason: "copies differ: pick one copy first" });
        continue;
      }
      const from = g.copies.find((c) => c.hash && !c.problem);
      if (!from) {
        skipped.push({ name: g.name, reason: "no readable copy" });
        continue;
      }
      try {
        await adopt(repoOf(s), g.name, expandHome(from.path), g.copies.map((c) => ({ path: expandHome(c.path), dir: c.dir })), dirsOf(s));
        adopted.push(g.name);
      } catch (e) {
        skipped.push({ name: g.name, reason: (e as Error).message });
      }
    }
    forget();
    return {
      ok: adopted.length > 0,
      adopted,
      skipped,
      message: `Adopted ${adopted.length} skill${adopted.length === 1 ? "" : "s"}${skipped.length ? `, skipped ${skipped.length}` : ""}. Press Sync now to push them.`,
    };
  });

  server.handle(tagsRpc, async ({ key, projects }, { paseo }) => {
    await notInDemo();
    try {
      const g = await group(paseo, key);
      const message = await setTags(repoOf(await current()), g.name, projects);
      forget();
      return { ok: true, message };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  });

  server.handle(moveToProjectRpc, async ({ key, project, from }, { paseo }) => {
    await notInDemo();
    try {
      const s = await current();
      const g = await group(paseo, key);
      if (g.scope !== "user") throw new Error("This is already a project skill.");
      const readable = g.copies.filter((c) => c.hash && !c.problem);
      const src = readable.find((c) => c.path === from) ?? readable.find((c) => c.dir === "repo") ?? readable.find((c) => c.dir === "claude" && !c.gitDirty) ?? readable[0];
      if (!src) throw new Error("No readable copy of this skill.");
      const copies = g.copies.map((c) => ({ path: expandHome(c.path), dir: c.dir }));
      const message = await scopeTeam(repoOf(s), g.name, expandHome(src.realPath ?? src.path), expandHome(project), copies, dirsOf(s));
      forget();
      return { ok: true, message };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  });

  server.handle(linkRpc, async ({ dryRun }) => {
    await notInDemo();
    const s = await current();
    const actions = linkAll(repoOf(s), dirsOf(s), dryRun === true);
    if (!dryRun) forget();
    const done = actions.filter((a) => !a.startsWith("Skip")).length;
    return { ok: true, message: actions.length ? `${dryRun ? "Would do" : "Done"}: ${done} link${done === 1 ? "" : "s"}, ${actions.length - done} skipped.` : "Every repo skill is already linked.", actions };
  });

  server.handle(cleanupRpc, async ({ paths }, { paseo }) => {
    await notInDemo();
    try {
      // only paths the scan reported as leftovers
      const allowed = new Set((await inventory(paseo, true)).leftovers.map((l) => l.path));
      const message = cleanup(paths.filter((p) => allowed.has(p)));
      forget();
      return { ok: true, message };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  });

  server.handle(repoSetupRpc, async ({ remote, account }) => {
    await notInDemo();
    try {
      const s = await current();
      const message = await setupRepo(repoOf(s), remote.trim(), account ?? s.ghAccount, DEFAULT_AUTHORING_RULES);
      validateCommand(repoOf(s));
      forget();
      return { ok: true, message };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  });

  server.handle(repoSyncRpc, async ({ message }) => {
    await notInDemo();
    const s = await current();
    const repo = repoOf(s);
    const r = await sync(repo, s.ghAccount, message);
    forget();
    if (!existsSync(join(repo, ".git"))) return r;
    // A new device: install the third-party skills that skills.json lists and this device does not have.
    const inst = await installMissing(readSkillsJson(repo), dirsOf(s));
    if (!inst.steps.length) return r;
    forget();
    const failures = inst.steps.filter((x) => x.startsWith("Could not"));
    const parts = [r.message];
    if (inst.installed.length) parts.push(`Installed ${inst.installed.length} missing skill${inst.installed.length === 1 ? "" : "s"}: ${inst.installed.join(", ")}.`);
    parts.push(...failures);
    return { ok: r.ok && !inst.failed.length, message: parts.join(" "), steps: [...r.steps, ...inst.steps] };
  });

  server.handle(accountsRpc, async () => {
    const gh = await findGh();
    return { ghFound: !!gh, accounts: await ghAccounts(gh) };
  });

  server.handle(fixPreviewRpc, async ({ key }, { paseo }) => {
    const g = await group(paseo, key);
    const folder = sourceFolder(g);
    const changes = autoFixes(folder);
    let diff = "";
    for (const c of changes) {
      const before = c.before.split("\n");
      const after = c.after.split("\n");
      diff += `--- ${c.file}\n+++ ${c.file}\n`;
      const max = Math.max(before.length, after.length);
      for (let i = 0; i < max; i++) {
        if (before[i] === after[i]) continue;
        if (before[i] !== undefined && c.before) diff += `-${before[i]}\n`;
        if (after[i] !== undefined) diff += `+${after[i]}\n`;
      }
    }
    const fixedIds = new Set(["name-folder", "no-name", "codex-policy", ...(changes.some((c) => /CLAUDE_SKILL_DIR/.test(c.before)) ? ["claude-vars"] : [])]);
    return { changes, diff, remaining: g.issues.filter((i) => !fixedIds.has(i.id) || i.fix !== "auto") };
  });

  server.handle(fixApplyRpc, async ({ key }, { paseo }) => {
    await notInDemo();
    try {
      const g = await group(paseo, key);
      const folder = sourceFolder(g);
      const repo = repoOf(await current());
      if (!folder.startsWith(repo + "/")) throw new Error("Adopt this skill into the repo first. Fixes are made on the repo copy, so you can undo them with git.");
      const changes = autoFixes(folder);
      for (const c of changes) {
        const p = join(folder, c.file);
        mkdirSync(dirname(p), { recursive: true });
        writeFileSync(p, c.after);
      }
      const { commit } = await import("./server/repo");
      await commit(repo, `Portability fixes for ${g.name}`);
      forget();
      return { ok: true, message: changes.length ? `Applied ${changes.length} change${changes.length > 1 ? "s" : ""} and committed. Sync to push.` : "Nothing to fix automatically." };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  });

  server.handle(validateRpc, async ({ path, harnesses }) => {
    const { issues } = lintSkill(expandHome(path), { harnesses });
    return { ok: !issues.some((i) => i.level === "error"), issues };
  });

  server.handle(nameCheckRpc, async ({ name }, { paseo }) => {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) || name.length > 64) return { ok: false, message: "Lowercase letters, digits, and single hyphens, up to 64." };
    if (/claude|anthropic/.test(name)) return { ok: false, message: 'Do not use "claude" or "anthropic" in a name.' };
    const taken = (await inventory(paseo)).groups.some((g) => g.scope === "user" && g.name === name);
    return taken ? { ok: false, message: "A skill with this name already exists." } : { ok: true, message: "free" };
  });

  function preview(task: "new-skill" | "fix-portability", s: SkillSettings, g: SkillGroup | null, ns?: Parameters<typeof newSkillPrompt>[1]) {
    const repo = repoOf(s);
    if (task === "new-skill") {
      if (!ns) throw new Error("Describe the new skill first.");
      return newSkillPrompt(repo, ns, validateCommand(repo));
    }
    if (!g) throw new Error("Pick a skill first.");
    const p = fixPrompt(g, sourceFolder(g), validateCommand(repo));
    return { ...p, rules: "" };
  }

  server.handle(agentPreviewRpc, async ({ task, key, newSkill }, { paseo }) => {
    const s = await current();
    return preview(task, s, key ? await group(paseo, key) : null, newSkill);
  });

  server.handle(agentStartRpc, async ({ task, key, newSkill, provider, modeId, thinkingOptionId }, { paseo }) => {
    await notInDemo();
    const s = await current();
    const repo = repoOf(s);
    if (task === "new-skill" && newSkill?.target === "repo" && !existsSync(join(repo, ".git"))) throw new Error("Set up the skills repo first.");
    const g = key ? await group(paseo, key) : null;
    const p = preview(task, s, g, newSkill);
    if (task === "new-skill" && newSkill?.target === "repo") mkdirSync(join(repo, "skills"), { recursive: true });
    const resolved = await resolveProvider(paseo, provider || s.agentProvider || "claude");
    // Run in the repo (or project) so the agent sees the shared rules and other skills as examples.
    const cwd = task === "new-skill" ? expandHome(p.cwd) : g && sourceFolder(g).startsWith(repo + "/") ? repo : expandHome(p.cwd);
    const workspace = await paseo.workspaces.open(cwd);
    const vars = Object.keys(s.vars).length ? `\n\nDevice values already set on this machine: ${Object.keys(s.vars).join(", ")}.` : "";
    const agent = await workspace.agents.create({
      title: p.title,
      config: { provider: resolved, ...(modeId ? { modeId } : {}), ...(thinkingOptionId ? { thinkingOptionId } : {}) },
      prompt: p.prompt + vars,
    });
    return { agentId: agent.id, workspaceId: workspace.id, title: p.title, provider: resolved };
  });

  // Device values reach agents as environment variables, so skills can read them on every device.
  server.addHook("agent.open.before", async ({ request }) => {
    const s = await current();
    const vars = Object.fromEntries(Object.entries(s.vars).filter(([k, v]) => /^[A-Z_][A-Z0-9_]*$/.test(k) && v));
    if (!Object.keys(vars).length) return undefined;
    return { ...request, env: { ...(request.env ?? {}), ...vars } };
  });

  void run; // keep util import for future use
  return () => {};
}
