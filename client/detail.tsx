import { useRpc } from "@getpaseo/plugin/client";
import { Icon, Markdown, Modal, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { adoptRpc, compareRpc, fileRpc, fixApplyRpc, fixPreviewRpc, moveToProjectRpc, originSetRpc, tagsRpc, type Copy, type Harness, type Issue, type ProjectInfo, type SkillGroup } from "../shared/contracts";
import type { AgentRequest } from "./agent-sheet";
import { Alert, Box, Button, Chip, errorText, HARNESS_LABEL, mono, Muted, OriginBadge, relativeTime, SectionTitle, Slot, Slots, tabular, type Theme } from "./kit";

const DIR_LABEL: Record<string, string> = {
  claude: "Claude",
  agents: "Codex · pi",
  codex: "Codex (old folder)",
  pi: "pi",
  repo: "Repo",
};

/** Letters for different SKILL.md versions, so the user can say "copy A". */
function versionLetters(copies: Copy[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const c of copies) if (c.hash && !out.has(c.hash)) out.set(c.hash, String.fromCharCode(65 + out.size));
  return out;
}

function dirLabel(dir: string): string {
  return DIR_LABEL[dir] ?? `${dir}/skills`;
}


// Their own tool installs and updates these skills, so this plugin never edits them.
const SELF_MANAGED = new Set(["gstack", "claude-ai"]);

export function SkillDetail({
  theme,
  group: g,
  compact,
  projects,
  onChanged,
  openAgent,
}: {
  theme: Theme;
  group: SkillGroup;
  compact: boolean;
  projects: ProjectInfo[];
  onChanged(): void;
  openAgent(r: AgentRequest): void;
}) {
  const c = theme.colors;
  const toast = useToast();
  const letters = useMemo(() => versionLetters(g.copies), [g.copies]);
  const adopt = useRpc(adoptRpc);
  const compareCall = useRpc(compareRpc);
  const setOrigin = useRpc(originSetRpc);
  const [from, setFrom] = useState<string | null>(null);
  const [diffOpen, setDiffOpen] = useState(false);
  const [fileOpen, setFileOpen] = useState(false);
  const [fixOpen, setFixOpen] = useState(false);
  const [source, setSource] = useState(g.source ?? "");
  const tagsCall = useRpc(tagsRpc);
  const moveCall = useRpc(moveToProjectRpc);
  const [teamPick, setTeamPick] = useState<string | null>(null);
  const done = (r: { ok: boolean; message: string }) => {
    r.ok ? toast.show(r.message, { variant: "success" }) : toast.error(r.message);
    setTeamPick(null);
    onChanged();
  };
  const tagsM = useMutation({ mutationFn: (projects: string[]) => tagsCall({ key: g.key, projects }), onSuccess: done, onError: (e) => toast.error(errorText(e)) });
  const moveM = useMutation({ mutationFn: (project: string) => moveCall({ key: g.key, project, from: from ?? undefined }), onSuccess: done, onError: (e) => toast.error(errorText(e)) });
  useEffect(() => {
    setFrom(null);
    setDiffOpen(false);
    setSource(g.source ?? "");
  }, [g.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const readable = g.copies.filter((x) => x.hash && !x.problem);
  // Default source for adopt: the repo, else the Claude copy (committed and checked), else the newest.
  const defaultFrom = readable.find((x) => x.dir === "repo") ?? readable.find((x) => x.dir === "claude" && !x.gitDirty) ?? [...readable].sort((a, b) => (b.modifiedAt ?? "").localeCompare(a.modifiedAt ?? ""))[0];
  const chosen = readable.find((x) => x.path === from) ?? defaultFrom;
  const distinct = [...new Map(readable.map((x) => [x.hash, x])).values()];
  const pair = distinct.length > 1 ? [distinct[0]!, distinct[1]!] : null;

  const adoptM = useMutation({
    mutationFn: () => adopt({ key: g.key, from: chosen!.path }),
    onSuccess: (r) => {
      r.ok ? toast.show(r.message, { variant: "success" }) : toast.error(r.message);
      onChanged();
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const originM = useMutation({
    mutationFn: (v: { origin: "own" | "installed"; source?: string }) => setOrigin({ names: [g.name], origin: v.origin, source: v.source || undefined, installer: v.source ? "by hand" : undefined }),
    onSuccess: (r) => {
      r.ok ? toast.show(r.message, { variant: "success" }) : toast.error(r.message);
      onChanged();
    },
  });
  const diff = useQuery({
    queryKey: ["compare", g.key, pair?.[0].path, pair?.[1].path],
    queryFn: () => compareCall({ key: g.key, a: pair![0].realPath ?? pair![0].path, b: pair![1].realPath ?? pair![1].path }),
    enabled: diffOpen && !!pair,
  });

  const mine = g.scope === "user" && (g.origin === "own" || g.origin === "own-git");
  const dirty = g.copies.find((x) => x.gitDirty);
  const autoIssues = g.issues.filter((i) => i.fix === "auto");
  const agentIssues = g.issues.filter((i) => i.fix === "agent" && i.level !== "info");
  const label = (t: string) => <Text style={{ color: c.foregroundMuted, fontSize: 12, fontWeight: "600" }}>{t}</Text>;

  return (
    <View style={{ gap: 16 }}>
      <View style={{ gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
          <Text style={{ flex: 1, color: c.foreground, fontSize: 17, fontWeight: "700" }} selectable>
            {g.name}
          </Text>
          <OriginBadge theme={theme} origin={g.origin} sure={g.originSure} />
        </View>
        {g.description ? <Muted theme={theme} lines={3}>{g.description}</Muted> : null}
        <Muted theme={theme} size={11}>
          Origin: {g.originEvidence}
          {g.source ? ` · ${g.source}` : ""}
          {g.project ? ` · ${g.project}` : ""}
        </Muted>
      </View>

      {pair && dirty ? (
        <Alert theme={theme} level="warn" title={`${g.versions} different copies, and one has work that is not committed`}>
          {dirty.path} has changes that are not committed to its own git repo. Compare the copies, then pick the one to keep. The other copies move to a trash folder, so nothing is lost.
        </Alert>
      ) : pair ? (
        <Alert theme={theme} level="warn" title={`${g.versions} different copies`}>
          Agents read different versions of this skill. Compare them, then pick one copy as the source.
        </Alert>
      ) : null}
      {mine && !g.inRepo && !pair ? (
        <Alert theme={theme} level="info" title="Only on this device">
          Adopt it into the skills repo to keep it safe and use it on your other devices. Codex and pi get it through ~/.agents/skills.
        </Alert>
      ) : null}
      {g.origin === "gstack" ? (
        <Alert theme={theme} level="info" title={`Installed from ${g.source ?? "the gstack repo"}`}>
          gstack installs and updates these skills itself (run /gstack-upgrade). This plugin shows them but does not adopt, link, or move them.
        </Alert>
      ) : null}
      {g.origin === "claude-ai" ? <Alert theme={theme} level="info" title="Managed by claude.ai">These skills arrive when you sign in to Claude. This plugin does not sync them.</Alert> : null}
      {g.scope === "project" ? <Alert theme={theme} level="info" title="Project skill">It is part of the project repo, so git already syncs it. Fix drift in the project itself.</Alert> : null}

      <View style={{ gap: 8 }}>
        <SectionTitle theme={theme} trailing={<Muted theme={theme}>{`${g.copies.length} folder${g.copies.length > 1 ? "s" : ""}${g.versions > 1 ? `, ${g.versions} versions` : ""}`}</Muted>}>
          Where it loads
        </SectionTitle>
        <Box theme={theme} padded={false}>
          {g.copies.map((x, i) => {
            const letter = x.hash ? letters.get(x.hash) : undefined;
            return (
              <View key={x.path} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 9, borderTopWidth: i ? 1 : 0, borderTopColor: c.border }}>
                <Text style={{ width: compact ? 70 : 112, color: c.foreground, fontSize: 12, fontWeight: "600" }} numberOfLines={1}>
                  {dirLabel(x.dir)}
                </Text>
                <Text style={[{ flex: 1, color: c.foregroundMuted, fontSize: 12 }, mono]} numberOfLines={1} selectable>
                  {x.path}
                </Text>
                <Text style={[{ fontSize: 11.5, color: x.problem ? c.statusDanger : x.gitDirty ? c.statusWarning : c.foregroundMuted }, tabular]} numberOfLines={1}>
                  {x.problem ?? (x.linkedToRepo ? "linked to repo" : `${letters.size > 1 && letter ? `copy ${letter} · ` : ""}${x.gitDirty ? "not committed · " : ""}${x.tracked === false ? "not in git · " : ""}${relativeTime(x.modifiedAt)}`)}
                </Text>
              </View>
            );
          })}
        </Box>
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          {pair ? <Button theme={theme} compact icon="GitCompare" label={diffOpen ? "Hide comparison" : `Compare copy ${letters.get(pair[0].hash!)} and ${letters.get(pair[1].hash!)}`} onPress={() => setDiffOpen(!diffOpen)} /> : null}
          {chosen ? <Button theme={theme} compact variant="quiet" icon="FileText" label="Read SKILL.md" onPress={() => setFileOpen(true)} /> : null}
        </View>
        {diffOpen ? (
          <Box theme={theme}>
            {diff.isLoading ? <ActivityIndicator color={c.foregroundMuted} /> : null}
            {diff.data ? <DiffText theme={theme} text={diff.data.diff || "The SKILL.md files are the same. Other files differ."} /> : null}
          </Box>
        ) : null}
      </View>

      <View style={{ gap: 8 }}>
        <SectionTitle theme={theme} trailing={<Slots theme={theme} slots={g.slots} />}>Portability</SectionTitle>
        <Box theme={theme} padded={false}>
          {g.issues.length === 0 ? (
            <View style={{ flexDirection: "row", gap: 10, padding: 12 }}>
              <Icon name="CircleCheck" size={15} color={c.statusSuccess} />
              <Muted theme={theme} size={12.5}>Follows the Agent Skills spec. Nothing Claude-only found.</Muted>
            </View>
          ) : (
            g.issues.map((i, n) => <IssueRow key={i.id} theme={theme} issue={i} first={n === 0} compact={compact} />)
          )}
        </Box>
      </View>

      <View style={{ gap: 8 }}>
        {mine && !g.inRepo && chosen ? (
          <View style={{ gap: 8 }}>
            {distinct.length > 1 ? (
              <View style={{ gap: 6 }}>
                {label("Copy to keep as the source")}
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  {distinct.map((x) => (
                    <Chip key={x.path} theme={theme} label={`Copy ${letters.get(x.hash!)} · ${dirLabel(x.dir)}${x.gitDirty ? " · not committed" : ""}`} selected={x.path === chosen.path} onPress={() => setFrom(x.path)} />
                  ))}
                </View>
              </View>
            ) : null}
            <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
              <Button theme={theme} variant="primary" icon="FolderInput" label={distinct.length > 1 ? `Adopt copy ${letters.get(chosen.hash!)} into the repo` : "Adopt into the repo"} busy={adoptM.isPending} onPress={() => adoptM.mutate()} />
            </View>
            <Muted theme={theme}>
              Copies {chosen.path} into the repo, links it into ~/.claude/skills and ~/.agents/skills, and moves the other copies to ~/.agent-skills-trash.
            </Muted>
          </View>
        ) : null}
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          {autoIssues.length && g.inRepo ? <Button theme={theme} icon="WandSparkles" label={`Preview ${autoIssues.length} auto fix${autoIssues.length > 1 ? "es" : ""}`} onPress={() => setFixOpen(true)} /> : null}
          {agentIssues.length && g.scope === "user" && !SELF_MANAGED.has(g.origin) ? <Button theme={theme} icon="Bot" label="Fix portability with an agent" onPress={() => openAgent({ task: "fix-portability", key: g.key })} /> : null}
        </View>
        {autoIssues.length && !g.inRepo && mine ? <Muted theme={theme}>Auto fixes run on the repo copy, so you can undo them with git. Adopt first.</Muted> : null}
      </View>

      {mine ? (
        <View style={{ gap: 8 }}>
          <SectionTitle theme={theme}>Project tags</SectionTitle>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {projects
              .filter((p) => p.remote)
              .slice(0, 12)
              .map((p) => {
                const key = (p.remote ?? "").replace(/^.*[:/]([^/:]+\/[^/]+?)(\.git)?\/?$/, "$1").toLowerCase();
                const on = g.onlyIn.includes(key);
                return (
                  <Chip
                    key={p.root}
                    theme={theme}
                    label={p.name}
                    dot={on ? c.accent : undefined}
                    selected={on}
                    onPress={() => tagsM.mutate(on ? g.onlyIn.filter((k) => k !== key) : [...g.onlyIn, key])}
                  />
                );
              })}
          </View>
          {projects.some((p) => p.remote) ? (
            <Muted theme={theme}>A tag is a label only: it says which project this skill is for. The skill still loads in every project, with its slash command.</Muted>
          ) : (
            <Muted theme={theme}>Open a project with a git remote in Paseo to tag skills or share them with a team.</Muted>
          )}
          {projects.some((p) => p.remote) ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
            <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>Share with a team (moves it into the project repo):</Text>
            {projects
              .filter((p) => p.remote)
              .slice(0, 12)
              .map((p) => (
                <Chip key={p.root} theme={theme} label={`Move to ${p.name}`} selected={teamPick === p.root} onPress={() => setTeamPick(teamPick === p.root ? null : p.root)} />
              ))}
          </View>
          ) : null}
          {teamPick ? (
            <Alert theme={theme} level="warn" title={`Move ${g.name} into ${projects.find((p) => p.root === teamPick)?.name}?`}>
              {`It goes to ${teamPick}/.agents/skills/${g.name} with a link in .claude/skills, and leaves your skills repo, so it loads only in that project. Commit it in the project so the team gets it. Skills with absolute paths or secrets are refused.`}
            </Alert>
          ) : null}
          {teamPick ? (
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Button theme={theme} variant="primary" icon="FolderGit2" label="Move to the project" busy={moveM.isPending} onPress={() => moveM.mutate(teamPick)} />
              <Button theme={theme} variant="quiet" label="Cancel" onPress={() => setTeamPick(null)} />
            </View>
          ) : null}
        </View>
      ) : null}

      {g.scope === "user" && !g.inRepo && g.origin !== "claude-ai" && g.origin !== "paseo" && g.origin !== "gstack" ? (
        <View style={{ gap: 6 }}>
          {label(g.originSure ? "Change origin" : "Is this guess right?")}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
            <Chip theme={theme} label="Mine" selected={g.origin === "own" && g.originSure} onPress={() => originM.mutate({ origin: "own" })} />
            <TextInput
              value={source}
              onChangeText={setSource}
              placeholder="owner/repo it came from"
              placeholderTextColor={c.foregroundMuted}
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel="Source repo"
              style={{ minWidth: 170, height: 28, paddingHorizontal: 8, borderRadius: 8, borderWidth: 1, borderColor: c.border, color: c.foreground, backgroundColor: c.surface0, fontSize: 12 }}
            />
            <Button theme={theme} compact label="Installed from it" disabled={!source.trim()} onPress={() => originM.mutate({ origin: "installed", source: source.trim() })} />
          </View>
        </View>
      ) : null}

      {fileOpen && chosen?.realPath ? <FileModal theme={theme} path={`${chosen.realPath}/SKILL.md`} title={`${g.name} · SKILL.md`} onClose={() => setFileOpen(false)} /> : null}
      {fixOpen ? <FixModal theme={theme} group={g} onClose={() => setFixOpen(false)} onDone={onChanged} /> : null}
    </View>
  );
}

function IssueRow({ theme, issue: i, first, compact }: { theme: Theme; issue: Issue; first: boolean; compact: boolean }) {
  const c = theme.colors;
  const tone = i.level === "error" ? c.statusDanger : i.level === "warn" ? c.statusWarning : c.foregroundMuted;
  const fixLabel = i.fix === "auto" ? "auto fix" : i.fix === "agent" ? "agent fix" : "";
  return (
    <View style={{ flexDirection: "row", gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: first ? 0 : 1, borderTopColor: c.border }}>
      <Icon name={i.level === "error" ? "CircleX" : i.level === "warn" ? "TriangleAlert" : "Info"} size={15} color={tone} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={{ color: c.foreground, fontSize: 12.5 }}>{i.text}</Text>
        <Muted theme={theme}>{i.why}</Muted>
        {compact && i.harnesses.length ? (
          <View style={{ flexDirection: "row", gap: 4, marginTop: 4 }}>
            {(["claude", "codex", "pi"] as Harness[]).map((h) => (
              <Slot key={h} theme={theme} harness={h} state={i.harnesses.includes(h) ? (i.level === "error" ? "broken" : "differs") : "same"} />
            ))}
          </View>
        ) : null}
      </View>
      <View style={{ alignItems: "flex-end", gap: 6 }}>
        {!compact && i.harnesses.length ? (
          <View style={{ flexDirection: "row", gap: 4 }}>
            {(["claude", "codex", "pi"] as Harness[]).map((h) => (
              <Slot key={h} theme={theme} harness={h} state={i.harnesses.includes(h) ? (i.level === "error" ? "broken" : "differs") : "same"} />
            ))}
          </View>
        ) : null}
        {fixLabel ? <Text style={{ fontSize: 11.5, fontWeight: "600", color: i.fix === "auto" ? c.statusSuccess : c.statusWarning }}>{fixLabel}</Text> : null}
      </View>
    </View>
  );
}

export function DiffText({ theme, text }: { theme: Theme; text: string }) {
  const c = theme.colors;
  const lines = text.split("\n").slice(0, 400);
  return (
    <ScrollView style={{ maxHeight: 420 }}>
      {lines.map((l, i) => {
        const add = l.startsWith("+") && !l.startsWith("+++");
        const del = l.startsWith("-") && !l.startsWith("---");
        return (
          <Text
            key={i}
            selectable
            style={[{ fontSize: 11.5, lineHeight: 17, color: add ? c.statusSuccess : del ? c.statusDanger : l.startsWith("@@") || l.startsWith("diff") ? c.foreground : c.foregroundMuted }, mono]}
          >
            {l || " "}
          </Text>
        );
      })}
      {text.split("\n").length > 400 ? <Muted theme={theme}>{`${text.split("\n").length - 400} more lines`}</Muted> : null}
    </ScrollView>
  );
}

function FileModal({ theme, path, title, onClose }: { theme: Theme; path: string; title: string; onClose(): void }) {
  const read = useRpc(fileRpc);
  const q = useQuery({ queryKey: ["file", path], queryFn: () => read({ path }) });
  const body = q.data?.text.replace(/^---\n[\s\S]*?\n---\n/, "") ?? "";
  return (
    <Modal title={title} icon={<Icon name="FileText" size={18} color={theme.colors.foreground} />} open onOpenChange={(o) => !o && onClose()}>
      <Modal.Content>
        {q.isLoading ? <ActivityIndicator color={theme.colors.foregroundMuted} /> : null}
        {q.error ? <Text style={{ color: theme.colors.statusDanger }}>{errorText(q.error)}</Text> : null}
        {q.data ? <Markdown>{body}</Markdown> : null}
      </Modal.Content>
    </Modal>
  );
}

function FixModal({ theme, group, onClose, onDone }: { theme: Theme; group: SkillGroup; onClose(): void; onDone(): void }) {
  const toast = useToast();
  const preview = useRpc(fixPreviewRpc);
  const apply = useRpc(fixApplyRpc);
  const q = useQuery({ queryKey: ["fix-preview", group.key], queryFn: () => preview({ key: group.key }) });
  const m = useMutation({
    mutationFn: () => apply({ key: group.key }),
    onSuccess: (r) => {
      r.ok ? toast.show(r.message, { variant: "success" }) : toast.error(r.message);
      onDone();
      onClose();
    },
  });
  return (
    <Modal title={`Auto fixes · ${group.name}`} icon={<Icon name="WandSparkles" size={18} color={theme.colors.foreground} />} open onOpenChange={(o) => !o && onClose()}>
      <Modal.Content>
        {q.isLoading ? <ActivityIndicator color={theme.colors.foregroundMuted} /> : null}
        {q.data ? (
          <View style={{ gap: 12 }}>
            <Muted theme={theme} size={13}>Nothing is written until you press Apply. The change is committed in the skills repo, so you can undo it with git.</Muted>
            <Box theme={theme}>
              <DiffText theme={theme} text={q.data.diff || "No automatic change is possible."} />
            </Box>
            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
              <Button theme={theme} variant="quiet" label="Cancel" onPress={onClose} />
              <Button theme={theme} variant="primary" icon="Save" label={`Apply ${q.data.changes.length} change${q.data.changes.length === 1 ? "" : "s"}`} disabled={!q.data.changes.length} busy={m.isPending} onPress={() => m.mutate()} />
            </View>
          </View>
        ) : null}
      </Modal.Content>
    </Modal>
  );
}

export { HARNESS_LABEL };
