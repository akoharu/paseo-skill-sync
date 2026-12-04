import { type PluginSurfaceProps, useRpc, useSettings } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsRow, SettingsSection, SettingsSwitch, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { accountsRpc } from "../shared/contracts";
import { type SkillSettings, skillSettings } from "../shared/settings";
import { Button, Chip, Muted } from "./kit";

export function GeneralSettings({ theme }: PluginSurfaceProps) {
  const settings = useSettings(skillSettings);
  const toast = useToast();
  const qc = useQueryClient();
  const accountsCall = useRpc(accountsRpc);
  const accounts = useQuery({ queryKey: ["gh-accounts"], queryFn: () => accountsCall({}) });
  const c = theme.colors;
  if (settings.status === "loading") return <ActivityIndicator color={c.foregroundMuted} />;
  if (settings.status !== "ready") return <Text style={{ color: c.statusDanger }}>Settings could not be read.</Text>;
  const v = settings.values as SkillSettings;
  const save = async (next: SkillSettings) => {
    const ok = await settings.save(next, settings.revision);
    if (ok) {
      toast.show("Saved", { variant: "success" });
      void qc.invalidateQueries();
    } else toast.error(settings.saveError ? String(settings.saveError) : "Could not save.");
  };
  const varsText = Object.entries(v.vars).map(([k, x]) => `${k}=${x}`).join("\n");
  return (
    <View style={{ gap: 24 }}>
      <SettingsSection title="Skills repo">
        <SettingsCard>
          <Draft theme={theme} label="Repo folder" hint="Local checkout of your skills repo. Use ~ for your home folder." initial={v.repoPath} onSave={(x) => save({ ...v, repoPath: x.trim() || "~/.agent-skills" })} />
          <SettingsRow label="GitHub account for sync" hint="The plugin asks gh for this account's token when it pushes. Empty: the owner in the repo URL.">
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {(accounts.data?.accounts ?? []).map((a) => (
                <Chip key={a.login} theme={theme} label={a.login} selected={v.ghAccount === a.login} onPress={() => void save({ ...v, ghAccount: a.login })} />
              ))}
              {accounts.data && !accounts.data.ghFound ? <Muted theme={theme}>gh was not found. Install the GitHub CLI to push.</Muted> : null}
            </View>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Agent folders">
        <SettingsCard>
          <Draft theme={theme} label="Claude Code" hint="Repo skills are linked here." initial={v.targets.claude} onSave={(x) => save({ ...v, targets: { ...v.targets, claude: x.trim() } })} />
          <Draft theme={theme} label="Codex and pi" hint="Both read this folder. Repo skills are linked here." initial={v.targets.agents} onSave={(x) => save({ ...v, targets: { ...v.targets, agents: x.trim() } })} />
          <Draft theme={theme} label="Codex (old folder)" hint="Scanned only. Codex's own installer still writes here." initial={v.extraDirs.codex} onSave={(x) => save({ ...v, extraDirs: { ...v.extraDirs, codex: x.trim() } })} />
          <Draft theme={theme} label="pi (own folder)" hint="Scanned only." initial={v.extraDirs.pi} onSave={(x) => save({ ...v, extraDirs: { ...v.extraDirs, pi: x.trim() } })} />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Projects">
        <SettingsCard>
          <Draft
            theme={theme}
            label="Extra project folders"
            hint="Projects open in Paseo are scanned already. Add other repos here, one per line."
            initial={v.projectRoots.join("\n")}
            multiline
            onSave={(x) => save({ ...v, projectRoots: x.split("\n").map((s) => s.trim()).filter(Boolean) })}
          />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Device values">
        <SettingsCard>
          <Draft
            theme={theme}
            label="Environment variables for skills"
            hint="One NAME=value per line. Agents started by Paseo on this device get them. They stay on this device and never go to git."
            initial={varsText}
            multiline
            onSave={(x) => {
              const vars: Record<string, string> = {};
              for (const line of x.split("\n")) {
                const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/.exec(line);
                if (m) vars[m[1]!] = m[2]!.trim();
              }
              return save({ ...v, vars });
            }}
          />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Demo">
        <SettingsCard>
          <SettingsSwitch
            label="Show demo data"
            hint="Shows a fictional set of skills instead of the skills on this device, for screenshots or to try the plugin. Changes, sync, and agents are off while it is on. Your real skills are not touched."
            value={v.demoMode}
            onValueChange={(demoMode) => void save({ ...v, demoMode })}
          />
        </SettingsCard>
      </SettingsSection>
    </View>
  );
}

function Draft({ theme, label, hint, initial, multiline, onSave }: { theme: PluginSurfaceProps["theme"]; label: string; hint?: string; initial: string; multiline?: boolean; onSave(v: string): void }) {
  const [draft, setDraft] = useState(initial);
  useEffect(() => setDraft(initial), [initial]);
  const c = theme.colors;
  return (
    <SettingsRow label={label} hint={hint}>
      <View style={{ flexDirection: "row", alignItems: multiline ? "flex-start" : "center", gap: 8 }}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          multiline={multiline}
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel={label}
          style={{ flex: 1, minWidth: 200, minHeight: multiline ? 72 : 32, paddingHorizontal: 10, paddingVertical: multiline ? 8 : 0, borderRadius: 8, borderWidth: 1, borderColor: c.border, color: c.foreground, backgroundColor: c.surface0, fontSize: 13, textAlignVertical: "top" }}
        />
        <Button theme={theme} compact label="Save" disabled={draft === initial} onPress={() => onSave(draft)} />
      </View>
    </SettingsRow>
  );
}
