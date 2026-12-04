// Skill checks: the open Agent Skills spec, portability across Claude Code / Codex / pi,
// and secrets or machine paths. Only node: imports, so validate-cli.ts can run this file alone.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative } from "node:path";

export type Harness = "claude" | "codex" | "pi";
export interface Issue {
  id: string;
  level: "error" | "warn" | "info";
  text: string;
  why: string;
  harnesses: Harness[];
  fix: "auto" | "agent" | "none";
}

const ALL: Harness[] = ["claude", "codex", "pi"];
const NOT_CLAUDE: Harness[] = ["codex", "pi"];

/** Frontmatter fields only Claude Code acts on. Codex and pi ignore them. */
const CLAUDE_ONLY_FIELDS = [
  "when_to_use",
  "argument-hint",
  "arguments",
  "user-invocable",
  "disallowed-tools",
  "model",
  "effort",
  "context",
  "agent",
  "background",
  "hooks",
  "paths",
  "shell",
];

const SECRET_PATTERNS: Array<[string, RegExp]> = [
  ["GitHub token", /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],
  ["OpenAI or Anthropic key", /\bsk-(?:ant-)?[A-Za-z0-9_-]{24,}\b/],
  ["Slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/],
  ["AWS access key", /\bAKIA[0-9A-Z]{16}\b/],
  ["Private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["Linear key", /\blin_api_[A-Za-z0-9]{20,}\b/],
];

export function parseFrontmatter(text: string): { fields: Record<string, string>; body: string; raw: string } {
  const fields: Record<string, string> = {};
  if (!text.startsWith("---")) return { fields, body: text, raw: "" };
  const end = text.indexOf("\n---", 3);
  if (end < 0) return { fields, body: text, raw: "" };
  const raw = text.slice(3, end);
  let key: string | null = null;
  for (const line of raw.split("\n")) {
    const m = /^([A-Za-z0-9_-]+):\s?(.*)$/.exec(line);
    if (m) {
      key = m[1]!;
      fields[key] = m[2]!.replace(/^["']|["']$/g, "").trim();
    } else if (key && /^\s+/.test(line)) {
      const v = line.trim().replace(/^-\s*/, "");
      fields[key] = `${fields[key]} ${v}`.trim();
    }
  }
  const nl = text.indexOf("\n", end + 4);
  return { fields, body: nl < 0 ? "" : text.slice(nl + 1), raw };
}

/** Text files of a skill, skipping big, binary, vendored, and git files. */
export function skillFiles(dir: string, max = 400): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    let entries: string[] = [];
    try {
      entries = readdirSync(d);
    } catch {
      return;
    }
    for (const n of entries) {
      if (out.length >= max) return;
      if (n === ".git" || n === "node_modules" || n === ".DS_Store" || n === "__pycache__") continue;
      const p = join(d, n);
      let st;
      try {
        st = statSync(p);
      } catch {
        continue;
      }
      if (st.isDirectory()) walk(p);
      else if (st.size < 512_000 && /\.(md|txt|sh|bash|zsh|py|js|mjs|cjs|ts|tsx|json|ya?ml|toml|rb|php|tmpl)$|^[^.]+$/i.test(n)) out.push(p);
    }
  };
  walk(dir);
  return out;
}

function read(p: string): string {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return "";
  }
}

export interface LintOptions {
  /** Harnesses that must behave the same. Default: all three. */
  harnesses?: Harness[];
  /** Folder name to compare with `name` (default: the folder's own name). */
  folderName?: string;
}

export function lintSkill(dir: string, opts: LintOptions = {}): { issues: Issue[]; lines: number; description: string } {
  const issues: Issue[] = [];
  const must = opts.harnesses ?? ALL;
  const only = (hs: Harness[]) => hs.filter((h) => must.includes(h));
  const skillMd = join(dir, "SKILL.md");
  if (!existsSync(skillMd)) {
    return {
      issues: [{ id: "no-skill-md", level: "error", text: "No SKILL.md", why: "Without SKILL.md no agent loads this folder.", harnesses: ALL, fix: "none" }],
      lines: 0,
      description: "",
    };
  }
  const text = read(skillMd);
  const lines = text.split("\n").length;
  const { fields, body } = parseFrontmatter(text);
  const folder = opts.folderName ?? basename(dir);
  const name = fields.name ?? "";
  const description = fields.description ?? "";

  // --- the open spec ---
  if (!text.startsWith("---")) {
    issues.push({ id: "no-frontmatter", level: "error", text: "No frontmatter", why: "SKILL.md must start with --- and a name and description.", harnesses: ALL, fix: "agent" });
  }
  if (!name) issues.push({ id: "no-name", level: "error", text: "No name field", why: "The spec needs a name that matches the folder.", harnesses: ALL, fix: "auto" });
  else {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) || name.length > 64)
      issues.push({ id: "bad-name", level: "error", text: `Name "${name}" breaks the spec`, why: "Lowercase letters, digits, and single hyphens, 1 to 64 characters.", harnesses: ALL, fix: "agent" });
    if (name !== folder)
      issues.push({ id: "name-folder", level: "warn", text: `Name "${name}" is not the folder name "${folder}"`, why: "The spec says they must match. Some agents use the folder name.", harnesses: ALL, fix: "auto" });
  }
  if (!description) issues.push({ id: "no-description", level: "error", text: "No description", why: "Agents pick a skill by its description. pi does not load a skill without one.", harnesses: ALL, fix: "agent" });
  else if (description.length > 1024)
    issues.push({ id: "long-description", level: "warn", text: `Description is ${description.length} characters`, why: "The spec allows 1024. Longer text may be cut.", harnesses: only(NOT_CLAUDE), fix: "agent" });
  if (lines > 500)
    issues.push({ id: "long", level: "warn", text: `SKILL.md is ${lines} lines`, why: "The spec advises under 500. Move details to references/.", harnesses: [], fix: "agent" });

  // --- harness-only frontmatter ---
  const claudeFields = CLAUDE_ONLY_FIELDS.filter((f) => f in fields);
  if (claudeFields.length)
    issues.push({
      id: "claude-fields",
      level: "info",
      text: `Claude-only fields: ${claudeFields.join(", ")}`,
      why: "Claude Code acts on them. Codex and pi ignore them, so the skill behaves a little differently there.",
      harnesses: only(NOT_CLAUDE),
      fix: "none",
    });
  if ("disable-model-invocation" in fields && fields["disable-model-invocation"] === "true" && !existsSync(join(dir, "agents", "openai.yaml")))
    issues.push({
      id: "codex-policy",
      level: "warn",
      text: "Codex may start this skill on its own",
      why: "disable-model-invocation works in Claude Code and pi. Codex needs agents/openai.yaml with allow_implicit_invocation: false.",
      harnesses: only(["codex"]),
      fix: "auto",
    });

  // --- body and bundled files ---
  const files = skillFiles(dir);
  const all = files.map((f) => ({ rel: relative(dir, f), text: f === skillMd ? text : read(f) }));
  const md = all.filter((f) => /\.md$/i.test(f.rel));
  const hit = (re: RegExp, set = all) => set.filter((f) => re.test(f.text)).map((f) => f.rel);

  const inject = hit(/!`[^`\n]+`|^```!/m, md);
  if (inject.length)
    issues.push({ id: "inject", level: "warn", text: "Uses !`command` to inject output", why: "Claude Code runs it before reading. Codex and pi show the raw text.", harnesses: only(NOT_CLAUDE), fix: "agent" });
  const args = hit(/\$ARGUMENTS\b|\$ARGUMENTS\[\d+\]/, md);
  if (args.length)
    issues.push({ id: "arguments", level: "warn", text: "Uses $ARGUMENTS", why: "Only Claude Code fills it in. Describe the input in words instead.", harnesses: only(NOT_CLAUDE), fix: "agent" });
  const skillDir = hit(/\$\{CLAUDE_(SKILL_DIR|PLUGIN_ROOT|PROJECT_DIR|SESSION_ID|EFFORT|PLUGIN_DATA)\}/);
  if (skillDir.length)
    issues.push({ id: "claude-vars", level: "warn", text: "Uses ${CLAUDE_...} variables", why: "Codex and pi do not set them. Use paths relative to the skill folder.", harnesses: only(NOT_CLAUDE), fix: hit(/\$\{CLAUDE_(PROJECT_DIR|SESSION_ID|EFFORT|PLUGIN_ROOT|PLUGIN_DATA)\}/).length ? "agent" : "auto" });
  const mcp = [...new Set(md.flatMap((f) => f.text.match(/\bmcp__[A-Za-z0-9_]+/g) ?? []))];
  if (mcp.length)
    issues.push({
      id: "mcp-names",
      level: "warn",
      text: `${mcp.length} Claude tool name${mcp.length > 1 ? "s" : ""} (${mcp[0]}${mcp.length > 1 ? ", …" : ""})`,
      why: "Other harnesses name tools differently. Say the action, not the tool.",
      harnesses: only(NOT_CLAUDE),
      fix: "agent",
    });
  const toolNames = hit(/\bAskUserQuestion\b|\bTodoWrite\b|\bExitPlanMode\b|\bSlashCommand\b/, md);
  if (toolNames.length)
    issues.push({ id: "tool-names", level: "warn", text: "Names Claude tools (AskUserQuestion, TodoWrite, …)", why: "Other harnesses have no tools with these names. Write \"ask the user\" instead.", harnesses: only(NOT_CLAUDE), fix: "agent" });

  const abs = hit(/(?:^|[\s"'`(=])\/(?:Users|home)\/[A-Za-z0-9._-]+\//m);
  if (abs.length)
    issues.push({
      id: "abs-path",
      level: "error",
      text: `Absolute home path in ${abs.length} file${abs.length > 1 ? "s" : ""} (${abs[0]})`,
      why: "Breaks on any other device or user. Use a path relative to the skill or a named variable.",
      harnesses: ALL,
      fix: "agent",
    });
  for (const [label, re] of SECRET_PATTERNS) {
    const s = hit(re);
    if (s.length) issues.push({ id: `secret-${label}`, level: "error", text: `Looks like a ${label} in ${s[0]}`, why: "Secrets must never be in a skill or the repo. Remove it and rotate the key.", harnesses: ALL, fix: "none" });
  }
  return { issues, lines, description };
}

/** Changes the plugin can make without an agent. Returns the new text per file. */
export function autoFixes(dir: string): Array<{ file: string; before: string; after: string }> {
  const out: Array<{ file: string; before: string; after: string }> = [];
  const skillMd = join(dir, "SKILL.md");
  const text = read(skillMd);
  const { fields } = parseFrontmatter(text);
  const folder = basename(dir);
  let next = text;
  if (text.startsWith("---")) {
    if (!fields.name) next = next.replace(/^---\n/, `---\nname: ${folder}\n`);
    else if (fields.name !== folder && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(folder)) next = next.replace(/^name:.*$/m, `name: ${folder}`);
  }
  for (const f of skillFiles(dir)) {
    const before = f === skillMd ? next : read(f);
    const after = before.replace(/\$\{CLAUDE_SKILL_DIR\}\//g, "").replace(/"\$\{CLAUDE_SKILL_DIR\}"/g, '"."').replace(/\$\{CLAUDE_SKILL_DIR\}/g, ".");
    const original = f === skillMd ? text : before;
    if (after !== original) out.push({ file: relative(dir, f), before: original, after });
  }
  if (fields["disable-model-invocation"] === "true" && !existsSync(join(dir, "agents", "openai.yaml"))) {
    out.push({ file: "agents/openai.yaml", before: "", after: "policy:\n  allow_implicit_invocation: false\n" });
  }
  return out;
}
