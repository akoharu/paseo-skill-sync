# Changelog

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
