// Demo mode: a small fictional home folder with sample skills, so screenshots and first tries never show real data.
// The real scanner runs on it, so the screen shows real plugin behavior on fake content.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { RepoState } from "../shared/contracts";

const VERSION = "2";

function skill(dir: string, name: string, description: string, body: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\n${body}\n`);
}

/** Creates the demo home once and returns its real path. */
export function demoHome(): string {
  const base = join(process.env.PASEO_HOME ?? join(homedir(), ".paseo"), "plugin-data", "skill-sync", "demo-home");
  if (existsSync(join(base, ".demo-version")) && readFileSync(join(base, ".demo-version"), "utf8").trim() === VERSION) return realpathSync(base);
  rmSync(base, { recursive: true, force: true });
  const claude = join(base, ".claude", "skills");
  const agents = join(base, ".agents", "skills");
  const repo = join(base, ".agent-skills");
  mkdirSync(claude, { recursive: true });
  mkdirSync(agents, { recursive: true });
  mkdirSync(join(base, ".codex", "skills"), { recursive: true });

  // Your own skills, in the skills repo and linked into both agent folders.
  const own: Array<[string, string, string]> = [
    ["review-migration", "Reviews a database migration for locks, data loss, and rollback. Use when a pull request adds or changes a migration file.", "1. Read the migration.\n2. List the tables it locks and for how long.\n3. Check that the down step restores the data."],
    ["release-notes", "Writes short release notes from merged pull requests. Use when the user asks for release notes or a changelog entry.", "Group changes by user impact. One line per change. Link each pull request."],
    ["incident-triage", "Collects logs, recent deploys, and error counts for a production incident. Use when the user reports an outage or an error spike.", "Start with the newest deploy. Compare error counts before and after it."],
    ["deploy-preview", "Opens the preview deployment of a branch and checks the main pages. Use when the user asks to check a preview or a staging build.", "Open the preview with mcp__browser__navigate, then take a screenshot of each main page."],
    ["db-backup-check", "Checks that last night's database backup exists and can be restored. Use when the user asks about backups.", "Run /Users/alex/bin/check-backup.sh and report the size and the time of the newest backup."],
  ];
  for (const [name, desc, body] of own) {
    skill(join(repo, "skills", name), name, desc, body);
    symlinkSync(join(repo, "skills", name), join(claude, name));
    symlinkSync(join(repo, "skills", name), join(agents, name));
  }
  // Only on this device: not adopted yet.
  skill(join(claude, "weekly-report"), "weekly-report", "Drafts a weekly status report from closed tickets and merged pull requests. Use when the user asks for a weekly update.", "Keep it under 10 lines. Start with what shipped.");
  // Two different copies of the same skill.
  skill(join(claude, "api-docs"), "api-docs", "Updates the API reference after an endpoint changes. Use when a route, request, or response shape changes.", "Update the OpenAPI file first, then the examples.");
  skill(join(agents, "api-docs"), "api-docs", "Updates the API reference after an endpoint changes. Use when a route changes.", "Update the examples.");
  // Origin not known yet.
  skill(join(agents, "csv-cleaner"), "csv-cleaner", "Cleans a CSV export: trims spaces, fixes dates, and removes empty rows. Use when the user shares a messy CSV file.", "Never change the column order.");
  // Installed from public repos.
  for (const [name, desc] of [
    ["pdf-tools", "Reads, merges, and fills PDF files. Use when the user works with PDF documents."],
    ["spreadsheet-tools", "Reads and edits spreadsheets, formulas, and charts. Use when the user works with xlsx or csv files."],
  ]) {
    skill(join(claude, name!), name!, desc!, "See the reference files for each task.");
    skill(join(agents, name!), name!, desc!, "See the reference files for each task.");
  }
  skill(join(claude, "gstack"), "gstack", "Picks the gstack skill that fits a request. (gstack)", "Router.");
  skill(join(claude, "gstack-ship"), "gstack-ship", "Ships a branch: tests, review, version bump, pull request. (gstack)", "Steps.");
  // claude.ai account skills.
  skill(join(claude, "synced", "account", "brand-voice"), "brand-voice", "Writes in the company brand voice. Use for any customer-facing text.", "Short sentences. No jargon.");
  skill(join(claude, "synced", "account", "meeting-notes"), "meeting-notes", "Turns a meeting transcript into decisions and action items. Use when the user shares a transcript.", "Decisions first.");
  // A leftover folder without SKILL.md.
  mkdirSync(join(agents, "old-helper"), { recursive: true });

  writeFileSync(
    join(repo, "skills.json"),
    JSON.stringify(
      {
        version: 1,
        origins: {
          ...Object.fromEntries(own.map(([n]) => [n, { origin: "own" }])),
          "weekly-report": { origin: "own" },
          "api-docs": { origin: "own" },
          "pdf-tools": { origin: "installed", source: "example/office-skills", installer: "npx skills" },
          "spreadsheet-tools": { origin: "installed", source: "example/office-skills", installer: "npx skills" },
        },
        sources: [],
      },
      null,
      2,
    ),
  );

  // A project that commits its own skills, so the project view has data.
  const project = join(base, "Projects", "acme-web");
  skill(join(project, ".claude", "skills", "run-e2e"), "run-e2e", "Runs the end-to-end tests for one page. Use when the user changes a page and wants to check it.", "Run the tests for the changed page only.");
  try {
    const git = (args: string[]) => execFileSync("git", ["-C", project, ...args], { stdio: "ignore", env: { ...process.env, GIT_AUTHOR_NAME: "Demo", GIT_AUTHOR_EMAIL: "demo@example.com", GIT_COMMITTER_NAME: "Demo", GIT_COMMITTER_EMAIL: "demo@example.com" } });
    git(["init", "-q", "-b", "main"]);
    git(["add", "-A"]);
    git(["commit", "-q", "-m", "Add run-e2e skill"]);
    // A fictional remote, so project tags show in the demo. Nothing is ever pushed in demo mode.
    git(["remote", "add", "origin", "https://github.com/acme/web.git"]);
  } catch (e) {
    console.error("[skills] demo project git init failed", e);
  }
  mkdirSync(dirname(join(base, ".demo-version")), { recursive: true });
  writeFileSync(join(base, ".demo-version"), VERSION);
  return realpathSync(base);
}

export function demoProject(home: string): string {
  return join(home, "Projects", "acme-web");
}

/** A pushed repo, so the sync strip looks like a normal day. */
export function demoRepoState(skills: number): RepoState {
  return {
    path: "~/.agent-skills",
    exists: true,
    isGit: true,
    remote: "https://github.com/you/agent-skills.git",
    branch: "main",
    dirty: 0,
    ahead: 0,
    behind: 0,
    lastCommit: { hash: "a1b2c3d", subject: "Adopt review-migration", at: new Date(Date.now() - 40 * 60_000).toISOString() },
    lastFetchAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    skills,
  };
}

export const DEMO_READ_ONLY = "Demo data is on, so changes are off. Turn it off in Settings → Plugins → Skills.";
