Skills keeps your own agent skills in one git repo and links them into Claude Code, Codex, and pi on every device. It also checks each skill against the open Agent Skills spec, so you can see where a skill works the same on every agent and where it does not.

## How it works

The plugin scans the skill folders that agents read (`~/.claude/skills`, `~/.agents/skills`, `~/.codex/skills`, and `~/.pi/agent/skills`), plus the projects open in Paseo. It groups every skill by origin: your own skills, skills installed from another repo or tool (grouped by source, for example cloudflare/skills or garrytan/gstack), and claude.ai account skills.

Your own skills live in a git repo on GitHub. Adopting a skill moves it into the repo and replaces the agent folders' copies with links to it. Sync now commits and pushes the repo, and pulls changes made on your other devices. Each skill row shows a strip for Claude, Codex, and pi: works the same, behaves differently, missing, or broken.

Needs you lists the work left to do: skills whose origin is a guess, skills with different copies in different folders, skills that are not portable, and empty leftover folders.

A New skill sheet and a Make portable action start a Paseo agent with a shared set of writing rules. The agent writes or fixes the skill and runs the built-in validator until it passes. It does not commit.

## Setup

You need git and the GitHub CLI (gh) signed in on the daemon machine. Open Settings, then Plugins, then Skills to choose the repo folder (default `~/.agent-skills`), the GitHub account used to push, and the agent folders. The first time, the Skills screen helps you create the repo or connect an existing one.

To try the plugin first, turn on Show demo data in the same settings screen. It shows a fictional set of skills. Changes, sync, and agents are off while it is on, and your real skills are not touched.

Requires Paseo 0.18.2 or later. Tested on a macOS daemon with Claude Code, Codex, and pi.

## Data and permissions

- The plugin reads and writes only skill folders, the skills repo, and its own trash folder. It never deletes: replaced copies and leftovers move to `~/.agent-skills-trash/<date>/`.
- Links are added only where no other copy exists. A different copy is never overwritten; you compare and pick one first.
- Sync runs git and gh on the daemon machine and pushes to the GitHub repo you choose. Keep it private if your skills hold private details.
- To suggest where a skill came from, the plugin reads the public skill lists of cloudflare/skills, anthropics/skills, vercel-labs/agent-skills, and remotion-dev/skills through gh, once a day. Nothing about your skills is sent.
- Device values in settings (such as tool paths) are added as environment variables to every agent that Paseo starts, so skills can read them. They are stored on the daemon machine and never committed.
- Starting a New skill or Make portable agent sends your request and the skill text to the agent provider you choose.

## Limits

- Skills that update themselves (gstack) and claude.ai account skills are shown but never adopted, linked, or edited.
- Skills inside a project repo are shown per project; the team's git already syncs them.
- The validator checks the spec and common portability problems. It cannot prove that a skill behaves the same on every agent.
