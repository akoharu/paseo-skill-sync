# Changelog

## 0.3.0 - 2026-12-11

- Sync now installs missing third-party skills. For each `npx skills` source in `skills.json`, skills that are in neither `~/.claude/skills` nor `~/.agents/skills` are installed with `npx -y skills add <source> --skill <names> -g -y -a claude-code -a codex`. The Sync result names what was installed and what failed.
- `paseo` and `paseo-*` skills are not installed where the Paseo desktop app manages them (`.paseo-managed-files.json`).
- Tests: `npm test` (node --test with tsx).

## 0.2.0 - 2026-12-10

- View skill files: a full page for one skill instead of a modal. It lists every file in the skill folder (SKILL.md, references/, scripts/, and more) and shows the one you pick. Markdown and Mermaid diagrams get the full width, and SKILL.md frontmatter is shown as a table. "All skills" goes back to the same skill in the list.
- Rescan shows a busy state, checks the skills repo on GitHub, and reports how many skills are new, changed, or gone.

## 0.1.0 - 2026-12-04

First release.

- Skills screen: inventory of every skill the agents can see, grouped by origin (Mine, Installed, From claude.ai), plus projects open in Paseo. Installed skills are grouped by source repo, for example cloudflare/skills or garrytan/gstack.
- Claude · Codex · pi strip on every skill: works the same, behaves differently, missing, or broken.
- Skills repo: adopt your own skills, link them into the agent folders, and sync with GitHub.
- Needs you: origin is a guess, copies differ, not portable, leftovers.
- Agent Skills spec and portability validator, also written into the repo as tools/validate-skill.mjs.
- New skill and Make portable start a Paseo agent with shared writing rules.
- Device values are given to every agent as environment variables.
- Nothing is deleted: replaced copies and leftovers move to a dated trash folder.
- Demo mode with fictional skills, for screenshots and trying the plugin. Changes, sync, and agents are off while it is on.
