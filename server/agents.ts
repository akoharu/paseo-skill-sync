// Prompts for the agents the plugin starts: write a new skill, or fix a skill's portability.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Issue, NewSkill, SkillGroup } from "../shared/contracts";
import { DEFAULT_AUTHORING_RULES } from "./authoring-default";
import { expandHome, tildify } from "./util";

const HARNESS_LABEL: Record<string, string> = { claude: "Claude Code", codex: "Codex", pi: "pi" };

export function authoringRules(repo: string): { text: string; from: string } {
  const p = join(repo, "skill-authoring.md");
  if (existsSync(p)) return { text: readFileSync(p, "utf8"), from: `${tildify(p)} (shared in the repo)` };
  return { text: DEFAULT_AUTHORING_RULES, from: "the plugin default (no skill-authoring.md in the repo yet)" };
}

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{([A-Z_]+)\}\}/g, (m, k: string) => values[k] ?? m);
}

export function newSkillPrompt(repo: string, s: NewSkill, validate: string): { title: string; prompt: string; cwd: string; rules: string } {
  const inRepo = s.target === "repo";
  const root = inRepo ? repo : expandHome(s.target);
  const targetDir = inRepo ? join(repo, "skills") : join(root, ".agents", "skills");
  const evalsDir = inRepo ? join(repo, "evals") : join(root, ".agents", "evals");
  const rules = authoringRules(repo);
  const harnesses = (s.harnesses.length ? s.harnesses : ["claude", "codex", "pi"]).map((h) => HARNESS_LABEL[h]).join(", ");
  const prompt = fill(rules.text, {
    WHAT: s.what.trim() || "(not given)",
    WHEN: s.when.trim() || "(not given: write it yourself)",
    CONTEXT: s.context.trim() || "(none)",
    NAME: s.name,
    TARGET_DIR: tildify(targetDir),
    EVALS_DIR: tildify(evalsDir),
    HARNESSES: harnesses,
    VALIDATE_COMMAND: validate,
  });
  const tail = inRepo
    ? "\n\n## When you are done\n\nDo not commit and do not push. The user reviews the files in the Paseo Skills plugin, which links the skill into every agent folder and syncs the repo."
    : `\n\n## When you are done\n\nThis is a project skill in ${tildify(root)}. Do not commit. Tell the user which agent folders of this project should also get the skill (for example .claude/skills for Claude Code).`;
  return { title: `Write skill: ${s.name}`, prompt: prompt + tail, cwd: tildify(root), rules: rules.from };
}

function issueLine(i: Issue): string {
  const on = i.harnesses.length ? ` (affects ${i.harnesses.map((h) => HARNESS_LABEL[h]).join(", ")})` : "";
  return `- ${i.level.toUpperCase()}: ${i.text}${on}. ${i.why}`;
}

export function fixPrompt(g: SkillGroup, folder: string, validate: string): { title: string; prompt: string; cwd: string } {
  const todo = g.issues.filter((i) => i.fix !== "none" && i.level !== "info");
  const prompt = `Make the agent skill "${g.name}" behave the same on Claude Code, Codex, and pi. Keep what the skill does exactly the same.

Skill folder: ${tildify(folder)}

Problems found by the Paseo Skills plugin:
${todo.map(issueLine).join("\n") || "- none with a fix (check the info items below)"}
${g.issues.filter((i) => i.level === "info").map(issueLine).join("\n")}

How to fix:
- Claude tool names (mcp__..., AskUserQuestion, TodoWrite): describe the action instead ("ask the user", "create the Linear issue with the Linear tools you have"). If one MCP server is required, name the server and say so in the \`compatibility\` field.
- $ARGUMENTS or !\`command\`: describe the input in words, and tell the agent to run the command itself as a normal step.
- \${CLAUDE_SKILL_DIR} and similar: use paths relative to the skill folder, like scripts/run.sh.
- Absolute paths such as /Users/<name>/...: use a named environment variable (for example LINEAR_CLI). In SKILL.md, say what the variable is and what to do when it is not set. List every new variable in your report.
- A SKILL.md over 500 lines: move details to references/ and say when to read each file.
- Do not add harness-only frontmatter fields. Keep name and description valid (name = folder name, description under 1024 characters with "Use when ...").
- Plain English for readers who use English as a second language.

Then run the validator and fix what it reports, until it prints PASS:

${validate} ${tildify(folder)}

Do not commit and do not push. End with a short report: what you changed per file, new environment variables, and the validator result. Never say it passed if it did not.`;
  return { title: `Make ${g.name} portable`, prompt, cwd: tildify(folder) };
}
