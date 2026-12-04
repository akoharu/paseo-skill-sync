import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * Host settings. Every machine-specific value lives here, never in source,
 * so the plugin stays safe to publish. "~/" paths are expanded on the daemon.
 */
export const skillSettings = defineSettings({
  id: "skills",
  scope: "host",
  version: 1,
  schema: z.object({
    /** Local checkout of the skills repo. */
    repoPath: z.string().default("~/.agent-skills"),
    /** GitHub account whose gh token pushes the repo. Empty: the owner in the remote URL. */
    ghAccount: z.string().default(""),
    /** Folders the plugin links repo skills into. Codex and pi both read ~/.agents/skills. */
    targets: z
      .object({ claude: z.string().default("~/.claude/skills"), agents: z.string().default("~/.agents/skills") })
      .default({ claude: "~/.claude/skills", agents: "~/.agents/skills" }),
    /** Other folders that agents read. Scanned, never written to by links. */
    extraDirs: z
      .object({ codex: z.string().default("~/.codex/skills"), pi: z.string().default("~/.pi/agent/skills") })
      .default({ codex: "~/.codex/skills", pi: "~/.pi/agent/skills" }),
    /** Extra project folders to scan, besides the projects open in Paseo. */
    projectRoots: z.array(z.string()).default([]),
    /** Device values that skills read from environment variables (name -> value). Never committed. */
    vars: z.record(z.string(), z.string()).default({}),
    /** Last agent choice: "provider/model", mode id, thinking id. */
    agentProvider: z.string().default("claude"),
    agentModeId: z.string().default(""),
    agentThinkingId: z.string().default(""),
    /** Shows a fictional set of skills instead of this device's skills, for screenshots and trying the plugin. */
    demoMode: z.boolean().default(false),
  }),
});

export type SkillSettings = z.infer<typeof skillSettings.schema>;
