# Skills for Paseo

A [Paseo](https://paseo.sh) plugin that keeps your own agent skills in one git repo, links them into Claude Code, Codex, and pi on every device, and checks that each skill works the same on every agent.

<p align="center"><img src="assets/icon.png" width="96" alt="Skills icon"></p>

![Your skills with the Claude, Codex, and pi strip, the skills repo status, and the skill detail](assets/screenshots/main.png)

| Not portable | Installed, by source |
| --- | --- |
| ![A skill with an absolute home path, flagged for every agent](assets/screenshots/portable.png) | ![Installed skills grouped by source repo, including gstack](assets/screenshots/installed.png) |
| **Copies differ** | **Phone** |
| ![Two different copies of one skill](assets/screenshots/differ.png) | <img src="assets/screenshots/phone.png" width="280" alt="The Skills screen on a phone"> |

Screenshots use the built-in demo data. All names in them are fictional.

## Why

Skills tend to live in one folder on one machine. Each agent reads a different folder (`~/.claude/skills`, `~/.agents/skills`, `~/.codex/skills`, `~/.pi/agent/skills`), and copies drift apart. Skills written for Claude Code often use things only Claude Code understands, so they behave differently in Codex or pi.

## Features

- **One inventory.** Every skill the agents can see, grouped by origin: Mine, Installed (grouped by source repo, for example `cloudflare/skills` or `garrytan/gstack`), and From claude.ai. gstack updates itself, so it is shown but never adopted, linked, or edited. Projects open in Paseo are listed too.
- **Agent strip.** Each skill shows Claude, Codex, and pi: works the same, behaves differently, missing, or broken.
- **One repo, many devices.** Adopt your skills into a git repo (default `~/.agent-skills`). The agent folders get links to the repo. **Sync now** commits, pulls, and pushes, so every device has the same skills.
- **Third-party skills on a new device.** `skills.json` records where each installed skill comes from. After it pulls, **Sync now** installs the ones this device does not have, with the open [skills CLI](https://github.com/vercel-labs/skills) (see [Third-party skills](#third-party-skills)).
- **Needs you.** Origin is a guess, Copies differ (compare and pick one), Not portable, and Leftovers (empty or broken folders).
- **Portability validator.** Checks the [Agent Skills spec](https://agentskills.io) (name, description, length) and portability: Claude tool names, `$ARGUMENTS`, `` !`command` ``, `${CLAUDE_...}` variables, absolute home paths, and secrets. The validator is also written into your repo as `tools/validate-skill.mjs`, so agents can run it.
- **Agent help.** **New skill** and **Make portable** start a Paseo agent with shared writing rules (`skill-authoring.md` in your repo, editable). The agent works until the validator passes. It does not commit.
- **Device values.** Values that differ per device (for example a CLI path) are stored in settings and given to every agent as environment variables, so skills never contain absolute paths.
- **Safe by default.** Nothing is deleted. Replaced copies and leftovers move to `~/.agent-skills-trash/<date>/`. A link is never written over a different copy.

## Requirements

- Paseo 0.18.2 or later, with plugins turned on.
- git, and the [GitHub CLI](https://cli.github.com) (`gh`) signed in on the daemon machine.

## Install

```bash
paseo plugin add git:akoharu/paseo-skill-sync
```

Paseo plugins are trusted, unsandboxed code. Please read the source before you install it.

## Setup

1. Open **Skills** in the sidebar. Create a new skills repo or connect an existing one (for example a private `you/agent-skills`).
2. In **Settings → Plugins → Skills**, check the repo folder, the GitHub account used to push, and the agent folders.
3. Review **Origin is a guess**, adopt your own skills, and press **Sync now**.
4. Optional: turn on **Show demo data** in the settings to try the plugin with fictional skills first. Changes, sync, and agents are off while it is on, and your real skills are not touched.
5. On another device, install the plugin and connect the same repo. **Link all** links the skills into that device's agent folders.

## Repo layout

```text
skills/<name>/          one skill per folder (Agent Skills format)
evals/<name>/evals.json test cases, kept outside the skill so agents never load them
skills.json             origin choices and third-party sources
skill-authoring.md      shared rules for agents that write skills
tools/validate-skill.mjs the validator (written by the plugin)
```

## Third-party skills

Third-party skills are not copied into the repo. `skills.json` records their source in `sources`:

```json
{ "installer": "npx skills", "source": "pbakaus/impeccable", "skills": ["impeccable"] }
```

Mark a skill as installed from a source on the Skills screen, or edit `skills.json` and sync.

On every **Sync now**, after the pull, the plugin looks for each skill of an `npx skills` source in `~/.claude/skills` and `~/.agents/skills`. For the skills that are in neither folder, it runs one command per source:

```bash
npx -y skills add <source> --skill <name> [--skill <name> ...] -g -y -a claude-code -a codex
```

The skills CLI puts the files in `~/.agents/skills`, links them into `~/.claude/skills`, and records the source in `~/.agents/.skill-lock.json`, so `npx skills update -g -y` can update them later. The Sync result names the installed skills, and any that failed with the reason.

Rules:

- Nothing is written over a folder or link that is already there, even a broken link. Clean it up first (Leftovers).
- Only sources with the installer `npx skills` are installed. Sources marked `by hand` are only labels.
- `paseo` and `paseo-*` skills are not installed on a device where the Paseo desktop app manages them (a skill folder has `.paseo-managed-files.json`). Paseo installs and updates them there. A server without the desktop app installs them like any other source.
- The first Sync on a new device can take a minute or two, because the CLI downloads each source from GitHub.

## Data and privacy

- Reads and writes only skill folders, the skills repo, and `~/.agent-skills-trash/`.
- Pushes only to the GitHub repo you choose. Keep it private if your skills contain private details.
- Runs `npx skills add` for missing third-party skills on Sync. It downloads the skills CLI from npm and each source from GitHub.
- Reads the public skill lists of `cloudflare/skills`, `anthropics/skills`, `vercel-labs/agent-skills`, and `remotion-dev/skills` through `gh` (once a day) to suggest where a skill came from.
- Device values are stored in the daemon's plugin settings, added to every agent Paseo starts, and never committed.

## Development

```bash
git clone https://github.com/akoharu/paseo-skill-sync.git
cd paseo-skill-sync
npm install
npm run typecheck
npm test
paseo plugin install "$(pwd)"
```

After changing `server/lint.ts`, run `npm run gen:validator` to rebuild `server/validator-bundle.ts`. After any change, run `npm run typecheck`, `npm test`, and `paseo plugin reload skill-sync`. Read daemon-side output with `paseo plugin logs skill-sync`.

```text
index.client.tsx  Skills screen, sidebar item, settings, Command Center item
index.server.ts   RPC handlers and the agent.open.before hook (device values)
client/           React Native UI
server/           scan, lint (validator), repo (adopt, link, sync, trash), install (missing third-party skills), suggest, agents
tests/            node --test with tsx
shared/           Zod contracts and the settings schema
scripts/          gen-validator.mjs
```

## License

[MIT](LICENSE)
