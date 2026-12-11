import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { installArgs, installMissing, paseoManagesSkills, planInstall, type Runner } from "../server/install";
import type { SkillsJson } from "../server/scan";

function device() {
  const home = mkdtempSync(join(tmpdir(), "skills-install-"));
  const dirs = { claude: join(home, ".claude/skills"), agents: join(home, ".agents/skills") };
  mkdirSync(dirs.claude, { recursive: true });
  mkdirSync(dirs.agents, { recursive: true });
  return { home, dirs };
}

function skill(dir: string, name: string, extra: Record<string, string> = {}) {
  mkdirSync(join(dir, name), { recursive: true });
  writeFileSync(join(dir, name, "SKILL.md"), `---\nname: ${name}\ndescription: test\n---\n`);
  for (const [f, text] of Object.entries(extra)) writeFileSync(join(dir, name, f), text);
}

const json = (sources: SkillsJson["sources"]): SkillsJson => ({ version: 1, origins: {}, sources });

test("a missing npx-skills skill gets one skills add call per source, for Claude Code and Codex", () => {
  const { dirs } = device();
  skill(dirs.agents, "no-ai-slop");
  const plan = planInstall(
    json([
      { installer: "npx skills", source: "pbakaus/impeccable", skills: ["impeccable"] },
      { installer: "npx skills", source: "remotion-dev/skills", skills: ["remotion-best-practices"] },
      { installer: "npx skills", source: "petergyang/no-ai-slop", skills: ["no-ai-slop"] },
    ]),
    dirs,
  );
  assert.deepEqual(
    plan.installs.map((i) => i.args.join(" ")),
    [
      "-y skills add pbakaus/impeccable --skill impeccable -g -y -a claude-code -a codex",
      "-y skills add remotion-dev/skills --skill remotion-best-practices -g -y -a claude-code -a codex",
    ],
  );
  assert.deepEqual(plan.skipped, []);
});

test("several missing skills from one source go in one call", () => {
  assert.deepEqual(installArgs("cloudflare/skills", ["k2", "wrangler"]), [
    "-y", "skills", "add", "cloudflare/skills", "--skill", "k2", "--skill", "wrangler", "-g", "-y", "-a", "claude-code", "-a", "codex",
  ]);
});

test("a skill in the Claude folder only, or a broken link, counts as present: nothing is written over it", () => {
  const { home, dirs } = device();
  skill(dirs.claude, "basin");
  symlinkSync(join(home, "gone"), join(dirs.agents, "k2"));
  const plan = planInstall(json([{ installer: "npx skills", source: "cloudflare/skills", skills: ["basin", "k2", "wrangler"] }]), dirs);
  assert.deepEqual(plan.installs.map((i) => i.skills), [["wrangler"]]);
});

test("paseo skills are skipped where the Paseo app manages them, and installed where it does not", () => {
  const sources = json([{ installer: "npx skills", source: "getpaseo/paseo", skills: ["paseo", "paseo-help", "paseo-plugin"] }]);

  const managed = device();
  skill(managed.dirs.claude, "paseo", { ".paseo-managed-files.json": '{"version":1}' });
  assert.equal(paseoManagesSkills(managed.dirs), true);
  const a = planInstall(sources, managed.dirs);
  assert.deepEqual(a.installs, []);
  assert.deepEqual(a.skipped.map((s) => s.name), ["paseo-help", "paseo-plugin"]);
  assert.match(a.skipped[0]!.reason, /Paseo app manages/);

  const server = device();
  assert.equal(paseoManagesSkills(server.dirs), false);
  assert.deepEqual(planInstall(sources, server.dirs).installs.map((i) => i.skills), [["paseo", "paseo-help", "paseo-plugin"]]);
});

test("sources from other installers, bad sources and bad names are never run", () => {
  const { dirs } = device();
  const plan = planInstall(
    json([
      { installer: "by hand", source: "someone/thing", skills: ["thing"] },
      { installer: "npx skills", source: "--help", skills: ["x"] },
      { installer: "npx skills", source: "owner/repo", skills: ["Bad Name", "--all", "good"] },
    ]),
    dirs,
  );
  assert.deepEqual(plan.installs.map((i) => i.args), [installArgs("owner/repo", ["good"])]);
  assert.deepEqual(plan.skipped.map((s) => s.name).sort(), ["--all", "Bad Name", "x"].sort());
});

test("installMissing reports installed and failed skills, and runs npx with a usable PATH and no NODE_ENV", async () => {
  const { dirs } = device();
  const calls: Array<{ cmd: string; args: string[]; env: Record<string, string> }> = [];
  const runner: Runner = async (cmd, args, env) => {
    calls.push({ cmd, args, env });
    if (args.includes("pbakaus/impeccable")) {
      skill(dirs.agents, "impeccable");
      return { code: 0, stdout: "Installed", stderr: "" };
    }
    return { code: 1, stdout: "", stderr: "\x1b[31mError: repository not found\x1b[0m\n" };
  };
  const r = await installMissing(
    json([
      { installer: "npx skills", source: "pbakaus/impeccable", skills: ["impeccable"] },
      { installer: "npx skills", source: "nobody/missing", skills: ["ghost"] },
    ]),
    dirs,
    { npx: "/opt/node/bin/npx", env: { PATH: "/usr/bin:/bin", NODE_ENV: "production", HOME: "/h" }, runner },
  );
  assert.deepEqual(r.installed, ["impeccable"]);
  assert.deepEqual(r.failed, ["ghost"]);
  assert.deepEqual(r.steps, ["Installed impeccable from pbakaus/impeccable.", "Could not install ghost from nobody/missing: Error: repository not found"]);
  assert.equal(calls[0]!.cmd, "/opt/node/bin/npx");
  assert.equal(calls[0]!.env.PATH, "/opt/node/bin:/usr/bin:/bin");
  assert.equal(calls[0]!.env.NODE_ENV, "");
  assert.equal(calls[0]!.env.HOME, "/h");
});

test("a zero exit code without the skill folder is a failure", async () => {
  const { dirs } = device();
  const r = await installMissing(json([{ installer: "npx skills", source: "o/r", skills: ["nope"] }]), dirs, {
    npx: "/x/npx",
    env: {},
    runner: async () => ({ code: 0, stdout: "No matching skills found", stderr: "" }),
  });
  assert.deepEqual(r.failed, ["nope"]);
  assert.match(r.steps[0]!, /No matching skills found/);
});

test("nothing missing: no call and no steps", async () => {
  const { dirs } = device();
  skill(dirs.agents, "impeccable");
  let called = false;
  const r = await installMissing(json([{ installer: "npx skills", source: "pbakaus/impeccable", skills: ["impeccable"] }]), dirs, {
    npx: "/x/npx",
    runner: async () => ((called = true), { code: 0, stdout: "", stderr: "" }),
  });
  assert.equal(called, false);
  assert.deepEqual(r, { installed: [], failed: [], steps: [] });
});
