import { type PluginScreenProps, useRpc, useSettings } from "@getpaseo/plugin/client";
import { Icon, Modal, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import {
  accountsRpc,
  adoptManyRpc,
  cleanupRpc,
  inventoryRpc,
  linkRpc,
  originSetRpc,
  originSuggestRpc,
  repoSetupRpc,
  repoSyncRpc,
  type Leftover,
  type NewSkill,
  type ProjectInfo,
  type RepoState,
  type SkillGroup,
} from "../shared/contracts";
import { type SkillSettings, skillSettings } from "../shared/settings";
import { AgentSheet, type AgentRequest } from "./agent-sheet";
import { SkillDetail } from "./detail";
import { host } from "./host";
import { Alert, Box, Button, Chip, errorText, IconButton, mono, Muted, ORIGIN_LABEL, originColor, relativeTime, SectionTitle, Slots, StatusDot, tabular, type Theme } from "./kit";
import { NewSkillSheet } from "./new-skill";

type Inventory = { groups: SkillGroup[]; projects: ProjectInfo[]; leftovers: Leftover[]; repo: RepoState; gstackFolders: number };

type Section = "mine" | "installed" | "claude-ai" | "attn:origin" | "attn:drift" | "attn:portable" | "attn:leftovers" | `project:${string}`;

const INSTALLED = new Set(["installed", "skills-cli", "paseo", "claude-plugin", "gstack"]);

function isMine(g: SkillGroup) {
  return g.scope === "user" && (g.origin === "own" || g.origin === "own-git");
}
function notPortable(g: SkillGroup) {
  return isMine(g) && g.issues.some((i) => (i.level === "error" || i.level === "warn") && i.harnesses.length > 0);
}

function sectionGroups(inv: Inventory, s: Section): SkillGroup[] {
  const user = inv.groups.filter((g) => g.scope === "user");
  switch (s) {
    case "mine":
      return user.filter(isMine);
    case "installed":
      return user.filter((g) => INSTALLED.has(g.origin));
    case "claude-ai":
      return user.filter((g) => g.origin === "claude-ai");
    case "attn:origin":
      return user.filter((g) => !g.originSure && !g.inRepo);
    case "attn:drift":
      // claude.ai and gstack update their own copies, so differing copies are not yours to fix.
      return user.filter((g) => g.versions > 1 && g.origin !== "claude-ai" && g.origin !== "gstack");
    case "attn:portable":
      return user.filter(notPortable);
    case "attn:leftovers":
      return [];
    default:
      return inv.groups.filter((g) => g.project === s.slice("project:".length));
  }
}

function rowStatus(theme: Theme, g: SkillGroup): { text: string; color: string; icon: string } {
  const c = theme.colors;
  // gstack and claude.ai update their own copies; drift there is theirs to settle, not yours.
  if (g.origin === "gstack") return { text: "gstack", color: c.foregroundMuted, icon: "Package" };
  if (g.versions > 1 && g.copies.some((x) => x.gitDirty)) return { text: "Conflict", color: c.statusWarning, icon: "TriangleAlert" };
  if (g.versions > 1) return { text: "Copies differ", color: c.statusWarning, icon: "GitCompare" };
  if (g.inRepo) return { text: "In repo", color: c.statusSuccess, icon: "CircleCheck" };
  if (isMine(g)) return { text: "Local only", color: c.foregroundMuted, icon: "HardDrive" };
  if (g.scope === "project") return { text: g.copies.some((x) => x.tracked) ? "In project git" : "Not in git", color: c.foregroundMuted, icon: "FolderGit2" };
  return { text: ORIGIN_LABEL[g.origin], color: c.foregroundMuted, icon: "Package" };
}

function subline(g: SkillGroup): string {
  const issue = g.issues.find((i) => i.level === "error") ?? g.issues.find((i) => i.level === "warn");
  const where = g.copies.length === 1 ? `Only in ${g.copies[0]!.path.replace(/\/[^/]+$/, "")}` : `${g.copies.length} folders`;
  const tags = g.onlyIn.length ? `#${g.onlyIn.map((k) => k.split("/")[1]).join(" #")}` : null;
  return [tags, g.versions > 1 ? `${g.versions} versions` : where, issue?.text].filter(Boolean).join(" · ");
}

export function MainScreen({ theme, layout, params }: PluginScreenProps) {
  const c = theme.colors;
  const compact = layout.compact;
  const toast = useToast();
  const qc = useQueryClient();
  const getInventory = useRpc(inventoryRpc);
  const syncCall = useRpc(repoSyncRpc);
  const linkCall = useRpc(linkRpc);
  const settings = useSettings(skillSettings);
  const values = settings.status === "ready" ? (settings.values as SkillSettings) : null;

  const inv = useQuery({ queryKey: ["inventory"], queryFn: () => getInventory({}), staleTime: 15_000 });
  const [section, setSection] = useState<Section>(() => (params?.section as Section | undefined) ?? "mine");
  const [selected, setSelected] = useState<string | null>(() => params?.skill ?? null);
  const [search, setSearch] = useState("");
  // Coming back from the skill files page: show the same skill and list again.
  useEffect(() => {
    if (params?.skill) setSelected(params.skill);
    if (params?.section) setSection(params.section as Section);
  }, [params?.skill, params?.section]);
  const [agent, setAgent] = useState<AgentRequest | null>(null);
  const [newOpen, setNewOpen] = useState(false);

  const refresh = async () => {
    const data = await getInventory({ refresh: true });
    qc.setQueryData(["inventory"], data);
    void qc.invalidateQueries({ queryKey: ["origin-suggest"] });
  };
  const changed = () => void refresh().catch((e) => toast.error(errorText(e)));

  /** Rescan: read every skill folder again and ask GitHub for new commits, then say what changed. */
  const rescanM = useMutation({
    mutationFn: async () => {
      const before = qc.getQueryData<{ groups: SkillGroup[] }>(["inventory"]);
      const data = await getInventory({ refresh: true, checkRemote: true });
      return { before, data };
    },
    onSuccess: ({ before, data }) => {
      qc.setQueryData(["inventory"], data);
      void qc.invalidateQueries({ queryKey: ["origin-suggest"] });
      const sig = (g: SkillGroup) => `${g.versions}|${g.copies.map((x) => x.path + x.hash).join(",")}|${g.issues.length}|${g.onlyIn.join(",")}`;
      const old = new Map((before?.groups ?? []).map((g) => [g.key, sig(g)]));
      const added = data.groups.filter((g) => !old.has(g.key)).length;
      const changedCount = data.groups.filter((g) => old.has(g.key) && old.get(g.key) !== sig(g)).length;
      const removed = (before?.groups ?? []).filter((g) => !data.groups.some((x) => x.key === g.key)).length;
      const diffs = [added && `${added} new`, changedCount && `${changedCount} changed`, removed && `${removed} gone`].filter(Boolean).join(", ");
      const behind = data.repo.behind ?? 0;
      const remote = data.remoteError ? ` ${data.remoteError}` : behind ? ` GitHub has ${behind} new commit${behind > 1 ? "s" : ""}: press Sync now to pull.` : data.repo.remote ? " GitHub: up to date." : "";
      const text = `Rescanned ${data.groups.length} skills: ${diffs || "no changes"}.${remote}`;
      data.remoteError ? toast.error(text) : toast.show(text, { variant: "success" });
    },
    onError: (e) => toast.error(errorText(e)),
  });

  const syncM = useMutation({
    mutationFn: () => syncCall({}),
    onSuccess: (r) => {
      r.ok ? toast.show(r.message, { variant: "success" }) : toast.error(r.message);
      changed();
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const linkM = useMutation({
    mutationFn: () => linkCall({}),
    onSuccess: (r) => {
      toast.show(r.message, { variant: r.ok ? "success" : "error" });
      changed();
    },
  });

  const data = inv.data;
  const list = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return sectionGroups(data, section).filter((g) => !q || g.name.includes(q) || g.description.toLowerCase().includes(q));
  }, [data, section, search]);
  const current = data?.groups.find((g) => g.key === selected) ?? null;
  useEffect(() => {
    if (!compact && !current && list.length) setSelected(list[0]!.key);
  }, [list, compact]); // eslint-disable-line react-hooks/exhaustive-deps

  if (inv.isLoading) return <Center theme={theme}><ActivityIndicator color={c.foregroundMuted} /><Muted theme={theme}>Scanning skill folders…</Muted></Center>;
  if (inv.error || !data) return <Center theme={theme}><Text style={{ color: c.statusDanger }}>{errorText(inv.error)}</Text><Button theme={theme} label="Try again" onPress={() => void inv.refetch()} /></Center>;

  const counts = {
    mine: sectionGroups(data, "mine").length,
    installed: sectionGroups(data, "installed").length,
    claudeAi: sectionGroups(data, "claude-ai").length,
    origin: sectionGroups(data, "attn:origin").length,
    drift: sectionGroups(data, "attn:drift").length,
    portable: sectionGroups(data, "attn:portable").length,
    leftovers: data.leftovers.length,
  };
  const localMine = sectionGroups(data, "mine").filter((g) => !g.inRepo);
  const pick = (s: Section) => {
    setSection(s);
    setSelected(null);
  };
  const projectFor = section.startsWith("project:") ? data.projects.find((p) => p.root === section.slice(8)) ?? null : null;

  const strip = (
    <RepoStrip
      theme={theme}
      compact={compact}
      repo={data.repo}
      localOnly={localMine.length}
      syncing={syncM.isPending}
      onSync={() => syncM.mutate()}
      onRescan={() => rescanM.mutate()}
      rescanning={rescanM.isPending}
      onLink={() => linkM.mutate()}
      onNew={() => setNewOpen(true)}
      account={values?.ghAccount ?? ""}
      onSaveAccount={(a) => values && settings.status === "ready" && void settings.save({ ...values, ghAccount: a }, settings.revision)}
      onDone={changed}
    />
  );

  const rail = (
    <View style={{ width: 230, flexGrow: 0, flexShrink: 0, borderRightWidth: 1, borderRightColor: c.border }}>
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 8, gap: 2 }}>
      <RailHead theme={theme}>On this device</RailHead>
      <RailItem theme={theme} label="Mine" count={counts.mine} dot={originColor(theme, "own")} active={section === "mine"} onPress={() => pick("mine")} />
      <RailItem theme={theme} label="Installed" count={counts.installed} dot={originColor(theme, "installed")} active={section === "installed"} onPress={() => pick("installed")} />
      <RailItem theme={theme} label="From claude.ai" count={counts.claudeAi} dot={originColor(theme, "claude-ai")} active={section === "claude-ai"} onPress={() => pick("claude-ai")} />
      <RailHead theme={theme}>Needs you</RailHead>
      <RailItem theme={theme} icon="CircleHelp" label="Origin is a guess" count={counts.origin} attn active={section === "attn:origin"} onPress={() => pick("attn:origin")} />
      <RailItem theme={theme} icon="GitCompare" label="Copies differ" count={counts.drift} attn active={section === "attn:drift"} onPress={() => pick("attn:drift")} />
      <RailItem theme={theme} icon="Shuffle" label="Not portable" count={counts.portable} attn active={section === "attn:portable"} onPress={() => pick("attn:portable")} />
      <RailItem theme={theme} icon="Trash2" label="Leftovers" count={counts.leftovers} attn active={section === "attn:leftovers"} onPress={() => pick("attn:leftovers")} />
      <RailHead theme={theme}>Projects</RailHead>
      {data.projects.filter((p) => p.skills > 0).map((p) => (
        <RailItem key={p.root} theme={theme} icon="FolderGit2" label={p.name} count={p.skills} active={section === `project:${p.root}`} onPress={() => pick(`project:${p.root}`)} />
      ))}
      {data.projects.every((p) => p.skills === 0) ? <Muted theme={theme}>No project skills found. Open projects in Paseo or add folders in Settings.</Muted> : null}
    </ScrollView>
    </View>
  );

  const chips = (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingVertical: 2 }}>
      <Chip theme={theme} label="Mine" count={counts.mine} selected={section === "mine"} onPress={() => pick("mine")} />
      <Chip theme={theme} label="Installed" count={counts.installed} selected={section === "installed"} onPress={() => pick("installed")} />
      <Chip theme={theme} label="claude.ai" count={counts.claudeAi} selected={section === "claude-ai"} onPress={() => pick("claude-ai")} />
      <Chip theme={theme} label="Origin?" count={counts.origin} selected={section === "attn:origin"} onPress={() => pick("attn:origin")} />
      <Chip theme={theme} label="Differ" count={counts.drift} selected={section === "attn:drift"} onPress={() => pick("attn:drift")} />
      <Chip theme={theme} label="Not portable" count={counts.portable} selected={section === "attn:portable"} onPress={() => pick("attn:portable")} />
      <Chip theme={theme} label="Leftovers" count={counts.leftovers} selected={section === "attn:leftovers"} onPress={() => pick("attn:leftovers")} />
      {data.projects.filter((p) => p.skills > 0).map((p) => (
        <Chip key={p.root} theme={theme} label={p.name} count={p.skills} selected={section === `project:${p.root}`} onPress={() => pick(`project:${p.root}`)} />
      ))}
    </ScrollView>
  );

  const listArea =
    section === "attn:leftovers" ? (
      <CleanupPanel theme={theme} leftovers={data.leftovers} onDone={changed} />
    ) : (
      <View style={{ flex: 1, minWidth: 0 }}>
        {section === "mine" && localMine.length ? <LocalBanner theme={theme} groups={localMine} onConfirm={() => pick("attn:origin")} onDone={changed} /> : null}
        {section === "attn:origin" ? <ReviewPanel theme={theme} repoReady={data.repo.isGit} onDone={changed} /> : null}
        {projectFor ? <ProjectHead theme={theme} project={projectFor} groups={list} /> : null}
        <View style={{ flexDirection: "row", gap: 8, padding: 12, borderBottomWidth: 1, borderBottomColor: c.border, alignItems: "center" }}>
          <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8, height: 32, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface1 }}>
            <Icon name="Search" size={14} color={c.foregroundMuted} />
            <TextInput value={search} onChangeText={setSearch} placeholder={`Search ${list.length} skills`} placeholderTextColor={c.foregroundMuted} accessibilityLabel="Search skills" style={{ flex: 1, color: c.foreground, fontSize: 13 }} />
          </View>
        </View>
        {!compact ? (
          <View style={{ flexDirection: "row", paddingHorizontal: 14, paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: c.border }}>
            <Muted theme={theme}>Skill</Muted>
            <View style={{ flex: 1 }} />
            <Muted theme={theme}>Status · Claude · Codex · pi</Muted>
          </View>
        ) : null}
        <ScrollView style={{ flex: 1 }}>
          {list.length === 0 ? (
            <View style={{ padding: 16 }}>
              <Muted theme={theme} size={13}>{emptyText(section)}</Muted>
            </View>
          ) : (
            groupedRows(section, list).map((item) =>
              typeof item === "string" ? (
                <View key={item} style={{ paddingHorizontal: 14, paddingVertical: 6, backgroundColor: c.surface1, borderBottomWidth: 1, borderBottomColor: c.border }}>
                  <Muted theme={theme} size={11.5}>{item}</Muted>
                </View>
              ) : (
                <SkillRow key={item.key} theme={theme} group={item} compact={compact} selected={item.key === selected} onPress={() => setSelected(item.key)} />
              ),
            )
          )}
        </ScrollView>
      </View>
    );

  const detail = current ? <SkillDetail theme={theme} group={current} compact={compact} projects={data.projects} onChanged={changed} openAgent={setAgent} openFiles={(path) => host.openScreen("skill", { path, name: current.name, back: current.key, section })} /> : null;

  return (
    <View style={{ flex: 1, backgroundColor: c.surface0 }}>
      <View style={{ padding: compact ? 12 : 16, paddingBottom: 0, gap: 12 }}>
        {values?.demoMode ? (
          <Alert theme={theme} level="info" title="Demo data is on">
            These are sample skills, not the skills on this device. Changes, sync, and agents are off. Turn it off in Settings → Plugins → Skills.
          </Alert>
        ) : null}
        {strip}
        {compact ? chips : null}
      </View>
      <View style={{ flex: 1, flexDirection: "row", margin: compact ? 12 : 16, borderWidth: 1, borderColor: c.border, borderRadius: 10, overflow: "hidden" }}>
        {!compact ? rail : null}
        {listArea}
        {!compact && section !== "attn:leftovers" ? (
          <View style={{ flexBasis: 460, flexGrow: 0, flexShrink: 1, minWidth: 380, borderLeftWidth: 1, borderLeftColor: c.border }}>
            <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16 }}>
              {detail ?? <Muted theme={theme}>Pick a skill to see where it loads and how portable it is.</Muted>}
            </ScrollView>
          </View>
        ) : null}
      </View>
      {compact && current ? (
        <Modal title={current.name} open onOpenChange={(o) => !o && setSelected(null)}>
          <Modal.Content>{detail}</Modal.Content>
        </Modal>
      ) : null}
      <NewSkillSheet
        theme={theme}
        open={newOpen}
        projects={data.projects}
        repoReady={data.repo.isGit}
        onClose={() => setNewOpen(false)}
        onNext={(s: NewSkill) => {
          setNewOpen(false);
          setAgent({ task: "new-skill", newSkill: s });
        }}
      />
      <AgentSheet theme={theme} request={agent} onClose={() => setAgent(null)} onStarted={() => setAgent(null)} />
    </View>
  );
}

function emptyText(s: Section): string {
  if (s === "mine") return "No skills of your own yet. Press New skill, or mark a skill as yours under Origin is a guess.";
  if (s === "attn:origin") return "Every origin is settled.";
  if (s === "attn:drift") return "Every skill has one version everywhere.";
  if (s === "attn:portable") return "All your skills follow the spec and use nothing Claude-only.";
  return "Nothing here.";
}

function groupedRows(s: Section, list: SkillGroup[]): Array<string | SkillGroup> {
  if (s === "installed") {
    // One group per source repo or tool, largest first, so gstack and the Cloudflare skills each read as one set.
    const bySource = new Map<string, SkillGroup[]>();
    for (const g of list) {
      const head = g.source ? `From ${g.source}` : g.origin === "paseo" ? "From Paseo" : g.origin === "claude-plugin" ? "From Claude Code plugins" : "Source not known";
      (bySource.get(head) ?? bySource.set(head, []).get(head)!).push(g);
    }
    return [...bySource.entries()]
      .sort((a, b) => (a[0] === "Source not known" ? 1 : b[0] === "Source not known" ? -1 : b[1].length - a[1].length))
      .flatMap(([head, groups]) => [
        `${head}: ${groups.length}${groups[0]!.origin === "gstack" ? " · updates itself, not managed here" : ""}`,
        ...groups,
      ]);
  }
  if (s !== "mine") return list;
  const out: Array<string | SkillGroup> = [];
  const local = list.filter((g) => !g.inRepo);
  const repo = list.filter((g) => g.inRepo);
  if (local.length) out.push(`Not in the repo yet: ${local.length}`, ...local);
  if (repo.length) out.push(`In the repo: ${repo.length}`, ...repo);
  return out;
}

function Center({ theme, children }: { theme: Theme; children: React.ReactNode }) {
  return <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 10, backgroundColor: theme.colors.surface0 }}>{children}</View>;
}

function RailHead({ theme, children }: { theme: Theme; children: string }) {
  return <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600", marginTop: 14, marginBottom: 4, marginHorizontal: 8 }}>{children}</Text>;
}

function RailItem({ theme, label, count, dot, icon, active, attn, muted, onPress }: { theme: Theme; label: string; count: number; dot?: string; icon?: string; active: boolean; attn?: boolean; muted?: boolean; onPress(): void }) {
  const c = theme.colors;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={`${label}, ${count}`}
      onPress={onPress}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 8, height: 30, paddingHorizontal: 8, borderRadius: 7, backgroundColor: active ? c.surface2 : "transparent", opacity: pressed ? 0.8 : 1 })}
    >
      {dot ? <StatusDot color={dot} /> : icon ? <Icon name={icon} size={14} color={c.foregroundMuted} /> : null}
      <Text style={{ flex: 1, color: muted ? c.foregroundMuted : c.foreground, fontSize: 12.5, fontWeight: active ? "600" : "400" }} numberOfLines={1}>
        {label}
      </Text>
      <Text style={[{ fontSize: 12, color: attn && count ? c.statusWarning : c.foregroundMuted, fontWeight: attn && count ? "600" : "400" }, tabular]}>{count}</Text>
    </Pressable>
  );
}

function SkillRow({ theme, group: g, compact, selected, onPress }: { theme: Theme; group: SkillGroup; compact: boolean; selected: boolean; onPress(): void }) {
  const c = theme.colors;
  const st = rowStatus(theme, g);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={`${g.name}, ${st.text}`}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: compact ? "column" : "row",
        alignItems: compact ? "stretch" : "center",
        gap: compact ? 6 : 10,
        paddingHorizontal: 14,
        paddingVertical: 9,
        borderBottomWidth: 1,
        borderBottomColor: c.border,
        backgroundColor: selected ? c.surface2 : "transparent",
        borderLeftWidth: 2,
        borderLeftColor: selected ? c.accent : "transparent",
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <View style={{ ...(compact ? {} : { flex: 1 }), minWidth: 0, flexDirection: compact ? "row" : "column", alignItems: compact ? "center" : "stretch", gap: compact ? 8 : 1 }}>
        <Text style={{ color: c.foreground, fontSize: 13, fontWeight: "600", ...(compact ? { flex: 1 } : {}) }} numberOfLines={1}>
          {g.name}
        </Text>
        {compact ? (
          <Text style={{ color: st.color, fontSize: 12 }}>{st.text}</Text>
        ) : (
          <Text style={{ color: c.foregroundMuted, fontSize: 12 }} numberOfLines={1}>
            {subline(g)}
          </Text>
        )}
      </View>
      {/* Status above the agent chips, so the skill name keeps its room when the list column is narrow. */}
      <View style={{ flexShrink: 0, alignItems: compact ? "flex-start" : "flex-end", gap: 5 }}>
        {!compact ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Icon name={st.icon} size={13} color={st.color} />
            <Text style={{ color: st.color, fontSize: 12 }} numberOfLines={1}>
              {st.text}
            </Text>
          </View>
        ) : null}
        <Slots theme={theme} slots={g.slots} />
      </View>
    </Pressable>
  );
}

// ---------- repo strip and setup ----------

function RepoStrip({
  theme,
  compact,
  repo,
  localOnly,
  syncing,
  onSync,
  onRescan,
  rescanning,
  onLink,
  onNew,
  account,
  onSaveAccount,
  onDone,
}: {
  theme: Theme;
  compact: boolean;
  repo: RepoState;
  localOnly: number;
  syncing: boolean;
  onSync(): void;
  onRescan(): void;
  rescanning: boolean;
  onLink(): void;
  onNew(): void;
  account: string;
  onSaveAccount(a: string): void;
  onDone(): void;
}) {
  const c = theme.colors;
  if (!repo.isGit) return <SetupCard theme={theme} repo={repo} account={account} onSaveAccount={onSaveAccount} onDone={onDone} />;
  const name = repo.remote?.replace(/^https:\/\/github\.com\//, "").replace(/^git@github\.com:/, "").replace(/\.git$/, "") ?? repo.path;
  const pending = repo.dirty > 0 || (repo.ahead ?? 0) > 0;
  const behind = (repo.behind ?? 0) > 0;
  const title = localOnly && !pending && !behind && repo.remote ? `Repo is pushed, but ${localOnly === 1 ? "1 of your skills is" : `${localOnly} of your skills are`} not in it yet` : !repo.remote ? `Skills repo: ${repo.path} (no remote yet)` : pending ? `Skills repo has changes to sync: ${name}` : behind ? `New changes on GitHub: ${name}` : `Skills repo in sync: ${name}`;
  const meta = [
    `${repo.skills} skill${repo.skills === 1 ? "" : "s"} in repo`,
    localOnly ? `${localOnly} of yours only on this device (not synced)` : null,
    repo.dirty ? `${repo.dirty} changed file${repo.dirty > 1 ? "s" : ""}` : null,
    repo.ahead ? `${repo.ahead} to push` : null,
    repo.behind ? `${repo.behind} to pull` : null,
    repo.lastCommit ? `last commit ${relativeTime(repo.lastCommit.at)}` : null,
    repo.lastFetchAt ? `checked ${relativeTime(repo.lastFetchAt)}` : "not checked with GitHub yet",
  ].filter(Boolean);
  return (
    <View style={{ flexDirection: compact ? "column" : "row", alignItems: compact ? "stretch" : "center", gap: 12, padding: 12, borderRadius: 10, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface1 }}>
      <View style={{ ...(compact ? {} : { flex: 1 }), flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
        <View style={{ marginTop: 5 }}>
          <StatusDot color={pending || behind || localOnly ? c.statusWarning : c.statusSuccess} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: c.foreground, fontSize: 13.5, fontWeight: "600" }} numberOfLines={1}>
            {title}
          </Text>
          <Text style={[{ color: c.foregroundMuted, fontSize: 12 }, tabular]} numberOfLines={compact ? 2 : 1}>
            {meta.join(" · ")}
          </Text>
        </View>
      </View>
      <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
        <Button theme={theme} icon="RefreshCw" label={rescanning ? "Scanning…" : "Rescan"} busy={rescanning} onPress={onRescan} />
        <Button theme={theme} icon="Link" label="Link all" onPress={onLink} />
        <Button theme={theme} icon="Sparkles" label="New skill" onPress={onNew} />
        <Button theme={theme} variant="primary" icon="CloudUpload" label="Sync now" busy={syncing} onPress={onSync} />
        {!compact ? <IconButton theme={theme} icon="Settings" label="Skills settings" onPress={() => host.openSettings("general")} /> : null}
      </View>
    </View>
  );
}

function SetupCard({ theme, repo, account, onSaveAccount, onDone }: { theme: Theme; repo: RepoState; account: string; onSaveAccount(a: string): void; onDone(): void }) {
  const c = theme.colors;
  const toast = useToast();
  const setup = useRpc(repoSetupRpc);
  const accountsCall = useRpc(accountsRpc);
  const accounts = useQuery({ queryKey: ["gh-accounts"], queryFn: () => accountsCall({}) });
  const [remote, setRemote] = useState("");
  const [acct, setAcct] = useState(account);
  useEffect(() => {
    if (!acct && accounts.data?.accounts.length) setAcct(accounts.data.accounts.find((a) => a.active)?.login ?? accounts.data.accounts[0]!.login);
  }, [accounts.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const m = useMutation({
    mutationFn: () => setup({ remote, account: acct }),
    onSuccess: (r) => {
      r.ok ? toast.show(r.message, { variant: "success" }) : toast.error(r.message);
      if (r.ok && acct) onSaveAccount(acct);
      onDone();
    },
  });
  return (
    <View style={{ gap: 12, padding: 14, borderRadius: 10, borderWidth: 1, borderColor: c.statusWarning, backgroundColor: c.surface1 }}>
      <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
        <Icon name="FolderGit2" size={16} color={c.statusWarning} />
        <Text style={{ color: c.foreground, fontSize: 14, fontWeight: "600" }}>Connect your skills repo</Text>
      </View>
      <Muted theme={theme} size={12.5}>
        No skills repo at {repo.path} yet. Clone your private repo (for example owner/agent-skills), or leave the field empty to start a new local repo. The folder can be changed in Settings.
      </Muted>
      <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <TextInput
          value={remote}
          onChangeText={setRemote}
          placeholder="owner/agent-skills"
          placeholderTextColor={c.foregroundMuted}
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="GitHub repo"
          style={[{ minWidth: 220, height: 32, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: c.border, color: c.foreground, backgroundColor: c.surface0, fontSize: 13 }, mono]}
        />
        {(accounts.data?.accounts ?? []).map((a) => (
          <Chip key={a.login} theme={theme} label={`gh: ${a.login}`} selected={a.login === acct} onPress={() => setAcct(a.login)} />
        ))}
        <Button theme={theme} variant="primary" icon="Download" label={remote.trim() ? "Clone" : "Start a new repo"} busy={m.isPending} onPress={() => m.mutate()} />
      </View>
    </View>
  );
}

// ---------- local-only skills ----------

function LocalBanner({ theme, groups, onConfirm, onDone }: { theme: Theme; groups: SkillGroup[]; onConfirm(): void; onDone(): void }) {
  const c = theme.colors;
  const toast = useToast();
  const adoptMany = useRpc(adoptManyRpc);
  const ready = groups.filter((g) => g.originSure && g.versions <= 1);
  const unsure = groups.filter((g) => !g.originSure);
  const choice = groups.filter((g) => g.originSure && g.versions > 1);
  const m = useMutation({
    mutationFn: () => adoptMany({ keys: ready.map((g) => g.key) }),
    onSuccess: (r) => {
      r.ok ? toast.show(r.message, { variant: "success" }) : toast.error(r.skipped[0] ? `${r.skipped[0].name}: ${r.skipped[0].reason}` : r.message);
      onDone();
    },
    onError: (e) => toast.error(errorText(e)),
  });
  return (
    <View style={{ margin: 12, marginBottom: 0, padding: 12, gap: 10, borderRadius: 10, borderWidth: 1, borderColor: c.statusWarning, backgroundColor: c.surface1 }}>
      <View style={{ gap: 3 }}>
        <Text style={{ color: c.foreground, fontSize: 13.5, fontWeight: "600" }}>{groups.length === 1 ? "1 of your skills is only on this device" : `${groups.length} of your skills are only on this device`}</Text>
        <Muted theme={theme}>
          Sync pushes only the skills in the repo. Adopt a skill to put it in the repo; then Sync now sends it to GitHub and your other devices.
        </Muted>
      </View>
      <View style={{ gap: 6 }}>
        {unsure.length ? (
          <Text style={{ color: c.foreground, fontSize: 12.5 }}>
            {`1. Confirm the origin of ${unsure.length} skill${unsure.length > 1 ? "s" : ""}, so installed ones (like cloudflare/skills) do not get copied into your repo.`}
          </Text>
        ) : null}
        <Text style={{ color: c.foreground, fontSize: 12.5 }}>
          {`${unsure.length ? "2" : "1"}. Adopt ${ready.length} confirmed skill${ready.length === 1 ? "" : "s"}${choice.length ? ` (${choice.length} with different copies need a choice in their detail first)` : ""}.`}
        </Text>
        <Text style={{ color: c.foreground, fontSize: 12.5 }}>{`${unsure.length ? "3" : "2"}. Press Sync now.`}</Text>
      </View>
      <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
        {unsure.length ? <Button theme={theme} variant={ready.length ? "secondary" : "primary"} icon="CircleHelp" label={`Confirm origin (${unsure.length})`} onPress={onConfirm} /> : null}
        <Button theme={theme} variant={ready.length ? "primary" : "secondary"} icon="FolderInput" label={`Adopt ${ready.length} into the repo`} disabled={!ready.length} busy={m.isPending} onPress={() => m.mutate()} />
      </View>
    </View>
  );
}

// ---------- origin review ----------

function ReviewPanel({ theme, repoReady, onDone }: { theme: Theme; repoReady: boolean; onDone(): void }) {
  const c = theme.colors;
  const toast = useToast();
  const suggest = useRpc(originSuggestRpc);
  const setOrigin = useRpc(originSetRpc);
  const q = useQuery({ queryKey: ["origin-suggest"], queryFn: () => suggest({}), staleTime: 60_000 });
  const m = useMutation({
    mutationFn: (v: { names: string[]; origin: "own" | "installed"; source?: string; installer?: string }) => setOrigin(v),
    onSuccess: (r) => {
      r.ok ? toast.show(r.message, { variant: "success" }) : toast.error(r.message);
      onDone();
    },
  });
  if (q.isLoading) return <View style={{ padding: 14 }}><ActivityIndicator color={c.foregroundMuted} /></View>;
  if (!q.data?.clusters.length) return null;
  return (
    <View style={{ padding: 12, gap: 10, borderBottomWidth: 1, borderBottomColor: c.border }}>
      {!repoReady ? <Alert theme={theme} level="warn" title="Set up the skills repo first">Origin choices are saved in skills.json in the repo, so every device knows them.</Alert> : null}
      {q.data.clusters.map((cl) => (
        <Box key={cl.id} theme={theme}>
          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <View style={{ flex: 1, minWidth: 220, gap: 2 }}>
                <Text style={{ color: c.foreground, fontSize: 13, fontWeight: "600" }}>{cl.title}</Text>
                <Muted theme={theme}>{cl.detail}</Muted>
              </View>
              {cl.origin === "installed" && !cl.source ? (
                <Muted theme={theme}>Pick each one below and add its source.</Muted>
              ) : (
                <Button
                  theme={theme}
                  variant="primary"
                  label={`Mark ${cl.names.length} as ${cl.origin === "own" ? "Mine" : `installed · ${cl.source}`}`}
                  disabled={!repoReady}
                  busy={m.isPending}
                  onPress={() => m.mutate({ names: cl.names, origin: cl.origin === "own" ? "own" : "installed", source: cl.source ?? undefined, installer: cl.installer ?? undefined })}
                />
              )}
            </View>
            <Text style={[{ color: c.foregroundMuted, fontSize: 12 }, mono]}>{cl.names.join("  ")}</Text>
            {cl.extra.map((x) => (
              <Text key={x.name} style={{ color: c.statusWarning, fontSize: 12 }}>
                {x.name}: {x.note}
              </Text>
            ))}
          </View>
        </Box>
      ))}
    </View>
  );
}

// ---------- leftovers ----------

function CleanupPanel({ theme, leftovers, onDone }: { theme: Theme; leftovers: Leftover[]; onDone(): void }) {
  const c = theme.colors;
  const toast = useToast();
  const cleanup = useRpc(cleanupRpc);
  const [picked, setPicked] = useState<Set<string>>(new Set(leftovers.map((l) => l.path)));
  useEffect(() => setPicked(new Set(leftovers.map((l) => l.path))), [leftovers]);
  const m = useMutation({
    mutationFn: () => cleanup({ paths: [...picked] }),
    onSuccess: (r) => {
      r.ok ? toast.show(r.message, { variant: "success" }) : toast.error(r.message);
      onDone();
    },
  });
  const byFolder = new Map<string, Leftover[]>();
  for (const l of leftovers) {
    const f = l.path.replace(/\/[^/]+$/, "");
    (byFolder.get(f) ?? byFolder.set(f, []).get(f)!).push(l);
  }
  const toggle = (p: string) => {
    const n = new Set(picked);
    n.has(p) ? n.delete(p) : n.add(p);
    setPicked(n);
  };
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderBottomWidth: 1, borderBottomColor: c.border, flexWrap: "wrap" }}>
        <View style={{ flex: 1, minWidth: 240, gap: 2 }}>
          <Text style={{ color: c.foreground, fontSize: 13.5, fontWeight: "600" }}>{leftovers.length} leftovers in agent skill folders</Text>
          <Muted theme={theme}>Empty folders, broken links, and old copies. Nothing is deleted: they move to ~/.agent-skills-trash, so you can bring any back.</Muted>
        </View>
        <Button theme={theme} variant="quiet" label={picked.size === leftovers.length ? "Select none" : "Select all"} onPress={() => setPicked(picked.size === leftovers.length ? new Set() : new Set(leftovers.map((l) => l.path)))} />
        <Button theme={theme} variant="primary" icon="Trash2" label={`Move ${picked.size} to trash`} disabled={!picked.size} busy={m.isPending} onPress={() => m.mutate()} />
      </View>
      <ScrollView style={{ flex: 1 }}>
        {leftovers.length === 0 ? <View style={{ padding: 16 }}><Muted theme={theme} size={13}>No leftovers. The skill folders are clean.</Muted></View> : null}
        {[...byFolder.entries()].map(([folder, items]) => (
          <View key={folder}>
            <View style={{ paddingHorizontal: 14, paddingVertical: 6, backgroundColor: c.surface1, borderBottomWidth: 1, borderBottomColor: c.border }}>
              <Text style={[{ color: c.foregroundMuted, fontSize: 11.5 }, mono]}>{`${folder} · ${items.length}`}</Text>
            </View>
            {items.map((l) => (
              <Pressable key={l.path} accessibilityRole="checkbox" accessibilityState={{ checked: picked.has(l.path) }} accessibilityLabel={l.path} onPress={() => toggle(l.path)} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: c.border }}>
                <View style={{ width: 16, height: 16, borderRadius: 4, borderWidth: 1.5, borderColor: picked.has(l.path) ? c.accent : c.border, backgroundColor: picked.has(l.path) ? c.accent : "transparent", alignItems: "center", justifyContent: "center" }}>
                  {picked.has(l.path) ? <Icon name="Check" size={11} color={c.accentForeground} /> : null}
                </View>
                <Text style={[{ width: 220, color: c.foreground, fontSize: 12.5 }, mono]} numberOfLines={1}>
                  {l.path.split("/").pop()}
                </Text>
                <Text style={{ flex: 1, color: l.kind === "broken-link" ? c.statusDanger : c.foregroundMuted, fontSize: 12 }} numberOfLines={2}>
                  {l.detail}
                </Text>
              </Pressable>
            ))}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

// ---------- project header ----------

function ProjectHead({ theme, project, groups }: { theme: Theme; project: ProjectInfo; groups: SkillGroup[] }) {
  const c = theme.colors;
  const drift = groups.filter((g) => g.versions > 1).length;
  const boost = groups.filter((g) => g.origin === "laravel-boost").length;
  const team = groups.filter((g) => g.origin === "project").length;
  return (
    <View style={{ padding: 12, gap: 10, borderBottomWidth: 1, borderBottomColor: c.border }}>
      <View style={{ gap: 2 }}>
        <Text style={{ color: c.foreground, fontSize: 13.5, fontWeight: "600" }}>
          {project.name}
          <Text style={{ color: c.foregroundMuted, fontWeight: "400" }}>{`  ${project.remote?.replace(/^.*[:/]([^/]+\/[^/]+?)(\.git)?$/, "$1") ?? project.root}${project.worktrees ? ` · +${project.worktrees} worktrees` : ""}`}</Text>
        </Text>
        <Muted theme={theme}>
          {`${groups.length} skills · ${team} by the team · ${boost} from Laravel Boost${drift ? ` · ${drift} differ between folders` : ""}. Git already syncs project skills; this view only shows them.`}
        </Muted>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {project.folders.map((f) => (
          <View key={f.dir} style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 8, height: 26, borderRadius: 6, borderWidth: 1, borderColor: c.border, borderStyle: f.tracked ? "solid" : "dashed" }}>
            <Text style={[{ color: c.foreground, fontSize: 12 }, mono]}>{`${f.dir}/skills`}</Text>
            <Text style={[{ color: c.foregroundMuted, fontSize: 12 }, tabular]}>{`${f.count}${f.tracked ? "" : " · not in git"}`}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

export { SectionTitle, Slots };
