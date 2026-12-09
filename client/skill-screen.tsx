import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { Icon, Markdown, ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { fileRpc, skillFilesRpc, type SkillFile } from "../shared/contracts";
import { host } from "./host";
import { Button, errorText, mono, Muted, type Theme } from "./kit";

/**
 * A full page for one skill: every file in the folder on the left, the chosen file on the right.
 * A full page instead of a modal, so wide Markdown and Mermaid diagrams (and their own full-screen
 * view) have room and the host's navigation works.
 *
 * Params: path (skill folder), name, file (file to show first), back (skill key), section (list section).
 */
export function SkillScreen({ theme, layout, params }: PluginScreenProps) {
  const c = theme.colors;
  const compact = layout.compact;
  const path = params.path ?? "";
  const name = params.name ?? path.split("/").pop() ?? "Skill";
  const listFiles = useRpc(skillFilesRpc);
  const files = useQuery({ queryKey: ["skill-files", path], queryFn: () => listFiles({ path }), enabled: !!path });
  const [current, setCurrent] = useState<string>(params.file ?? "SKILL.md");
  useEffect(() => setCurrent(params.file ?? "SKILL.md"), [path, params.file]);

  const list = files.data?.files ?? [];
  const file = list.find((f) => f.rel === current) ?? list[0] ?? null;

  const back = () => {
    const p: Record<string, string> = {};
    if (params.back) p.skill = params.back;
    if (params.section) p.section = params.section;
    host.openScreen("skills", p);
  };

  const header = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: compact ? 12 : 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: c.border }}>
      <Button theme={theme} compact variant="quiet" icon="ArrowLeft" label={compact ? "Back" : "All skills"} onPress={back} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ color: c.foreground, fontSize: 15, fontWeight: "700" }} numberOfLines={1} selectable>
          {name}
        </Text>
        <Text style={[{ color: c.foregroundMuted, fontSize: 11.5 }, mono]} numberOfLines={1} selectable>
          {file ? `${path}/${file.rel}` : path}
        </Text>
      </View>
      {list.length ? <Muted theme={theme}>{`${list.length}${files.data?.truncated ? "+" : ""} file${list.length === 1 ? "" : "s"}`}</Muted> : null}
    </View>
  );

  if (!path) {
    return (
      <View style={{ flex: 1, padding: 24, backgroundColor: c.surface0, gap: 12 }}>
        <Muted theme={theme} size={13}>No skill was chosen. Go back to the list and open a skill.</Muted>
        <Button theme={theme} icon="ArrowLeft" label="All skills" onPress={back} />
      </View>
    );
  }

  const content = (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: compact ? 14 : 28, paddingBottom: 48 }}>
      <View style={{ width: "100%", maxWidth: 980, alignSelf: "center" }}>
        {files.isLoading ? <ActivityIndicator color={c.foregroundMuted} /> : null}
        {files.error ? <Text style={{ color: c.statusDanger }}>{errorText(files.error)}</Text> : null}
        {files.data && !list.length ? <Muted theme={theme} size={13}>This folder has no files.</Muted> : null}
        {file ? <FileView key={`${path}/${file.rel}`} theme={theme} root={path} file={file} /> : null}
      </View>
    </ScrollView>
  );

  return (
    <View style={{ flex: 1, backgroundColor: c.surface0 }}>
      {header}
      {compact ? (
        <>
          {list.length > 1 ? (
            <View style={{ borderBottomWidth: 1, borderBottomColor: c.border }}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingHorizontal: 12, paddingVertical: 8 }}>
                {list.map((f) => (
                  <FileChip key={f.rel} theme={theme} file={f} selected={f.rel === file?.rel} onPress={() => setCurrent(f.rel)} />
                ))}
              </ScrollView>
            </View>
          ) : null}
          {content}
        </>
      ) : (
        <View style={{ flex: 1, flexDirection: "row" }}>
          <View style={{ width: 260, borderRightWidth: 1, borderRightColor: c.border, backgroundColor: c.surface1 }}>
            <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingVertical: 8 }}>
              <FileTree theme={theme} files={list} selected={file?.rel ?? null} onSelect={setCurrent} />
              {files.data?.truncated ? (
                <View style={{ paddingHorizontal: 14, paddingTop: 8 }}>
                  <Muted theme={theme} size={11}>Only the first 300 files are listed.</Muted>
                </View>
              ) : null}
            </ScrollView>
          </View>
          {content}
        </View>
      )}
    </View>
  );
}

function iconFor(f: SkillFile): string {
  if (f.kind === "markdown") return "FileText";
  if (f.kind === "binary") return /\.(png|jpe?g|gif|webp|svg|ico)$/i.test(f.rel) ? "FileImage" : "File";
  return "FileCode";
}

function baseName(rel: string): string {
  return rel.split("/").pop() ?? rel;
}

function FileTree({ theme, files, selected, onSelect }: { theme: Theme; files: SkillFile[]; selected: string | null; onSelect(rel: string): void }) {
  const c = theme.colors;
  // Group by folder; root files first (the server already sorts them that way).
  const groups = useMemo(() => {
    const out: { folder: string; files: SkillFile[] }[] = [];
    for (const f of files) {
      const i = f.rel.lastIndexOf("/");
      const folder = i < 0 ? "" : f.rel.slice(0, i);
      const last = out[out.length - 1];
      if (last && last.folder === folder) last.files.push(f);
      else out.push({ folder, files: [f] });
    }
    return out;
  }, [files]);
  return (
    <View>
      {groups.map((g) => (
        <View key={g.folder || "."} style={{ marginBottom: 6 }}>
          {g.folder ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, paddingTop: 8, paddingBottom: 4 }}>
              <Icon name="Folder" size={13} color={c.foregroundMuted} />
              <Text style={{ color: c.foregroundMuted, fontSize: 11.5, fontWeight: "600" }} numberOfLines={1}>
                {g.folder}/
              </Text>
            </View>
          ) : null}
          {g.files.map((f) => {
            const active = f.rel === selected;
            return (
              <Pressable
                key={f.rel}
                accessibilityRole="button"
                accessibilityLabel={`Show ${f.rel}`}
                accessibilityState={{ selected: active }}
                onPress={() => onSelect(f.rel)}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingVertical: 6,
                  paddingLeft: g.folder ? 30 : 14,
                  paddingRight: 12,
                  backgroundColor: active ? c.surface2 : "transparent",
                  borderLeftWidth: 2,
                  borderLeftColor: active ? c.accent : "transparent",
                  opacity: pressed ? 0.8 : 1,
                })}
              >
                <Icon name={iconFor(f)} size={14} color={f.kind === "markdown" ? c.foreground : c.foregroundMuted} />
                <Text style={{ flex: 1, color: c.foreground, fontSize: 12.5, fontWeight: active ? "600" : "400" }} numberOfLines={1}>
                  {baseName(f.rel)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

function FileChip({ theme, file, selected, onPress }: { theme: Theme; file: SkillFile; selected: boolean; onPress(): void }) {
  const c = theme.colors;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Show ${file.rel}`}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        height: 30,
        paddingHorizontal: 10,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: selected ? c.foreground : c.border,
        backgroundColor: selected ? c.surface2 : "transparent",
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Icon name={iconFor(file)} size={13} color={c.foregroundMuted} />
      <Text style={{ fontSize: 12, color: c.foreground, fontWeight: selected ? "600" : "400" }} numberOfLines={1}>
        {file.rel}
      </Text>
    </Pressable>
  );
}

function sizeText(n: number): string {
  return n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} kB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Splits "---\nkey: value\n---\n" from the top of a Markdown file. */
function splitFrontmatter(text: string): { fields: [string, string][]; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return { fields: [], body: text };
  const fields: [string, string][] = [];
  for (const line of m[1]!.split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+):\s?(.*)$/.exec(line);
    if (kv) fields.push([kv[1]!, kv[2]!.replace(/^["']|["']$/g, "").trim()]);
    else if (fields.length && /^\s+/.test(line)) {
      const last = fields[fields.length - 1]!;
      last[1] = `${last[1]} ${line.trim().replace(/^-\s*/, "")}`.trim();
    }
  }
  return { fields, body: text.slice(m[0].length) };
}

function FileView({ theme, root, file }: { theme: Theme; root: string; file: SkillFile }) {
  const c = theme.colors;
  const read = useRpc(fileRpc);
  const readable = file.kind === "markdown" || file.kind === "text";
  const q = useQuery({ queryKey: ["file", `${root}/${file.rel}`], queryFn: () => read({ path: `${root}/${file.rel}` }), enabled: readable });

  if (!readable) {
    return (
      <View style={{ gap: 6 }}>
        <Text style={{ color: c.foreground, fontSize: 14, fontWeight: "600" }}>{file.rel}</Text>
        <Muted theme={theme} size={13}>
          {file.kind === "large" ? `This file is ${sizeText(file.size)}. It is too large to show here.` : `This file is not text (${sizeText(file.size)}), so it is not shown here.`}
        </Muted>
      </View>
    );
  }
  if (q.isLoading) return <ActivityIndicator color={c.foregroundMuted} />;
  if (q.error) return <Text style={{ color: c.statusDanger }}>{errorText(q.error)}</Text>;
  const text = q.data?.text ?? "";

  if (file.kind === "markdown") {
    const { fields, body } = splitFrontmatter(text);
    return (
      <View style={{ gap: 16 }}>
        {fields.length ? (
          <View style={{ borderWidth: 1, borderColor: c.border, borderRadius: 8, backgroundColor: c.surface1, paddingHorizontal: 12, paddingVertical: 8 }}>
            {fields.map(([k, v], i) => (
              <View key={`${k}-${i}`} style={{ flexDirection: "row", gap: 12, paddingVertical: 4 }}>
                <Text style={[{ width: 120, color: c.foregroundMuted, fontSize: 12 }, mono]} numberOfLines={1}>
                  {k}
                </Text>
                <Text style={{ flex: 1, color: c.foreground, fontSize: 12.5, lineHeight: 18 }} selectable>
                  {v}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
        <Markdown>{body}</Markdown>
      </View>
    );
  }

  return (
    <View style={{ borderWidth: 1, borderColor: c.border, borderRadius: 8, backgroundColor: c.surface1 }}>
      <ScrollView horizontal contentContainerStyle={{ padding: 12 }}>
        <Text selectable style={[{ color: c.foreground, fontSize: 12, lineHeight: 18 }, mono]}>
          {text}
        </Text>
      </ScrollView>
    </View>
  );
}
