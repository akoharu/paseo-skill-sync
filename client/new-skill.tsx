import { useRpc } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { nameCheckRpc, type Harness, type NewSkill, type ProjectInfo } from "../shared/contracts";
import { Button, Chip, Muted, type Theme } from "./kit";

const ALL: Harness[] = ["claude", "codex", "pi"];
const HARNESS_TEXT: Record<Harness, string> = { claude: "Claude Code", codex: "Codex", pi: "pi" };

function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .split("-")
    .slice(0, 4)
    .join("-")
    .slice(0, 64);
}

/**
 * Step 1 of "New skill": the user writes only the part that is special to this skill.
 * The shared authoring rules come from the repo. Step 2 is the agent sheet.
 */
export function NewSkillSheet({
  theme,
  open,
  projects,
  repoReady,
  onClose,
  onNext,
}: {
  theme: Theme;
  open: boolean;
  projects: ProjectInfo[];
  repoReady: boolean;
  onClose(): void;
  onNext(s: NewSkill): void;
}) {
  const c = theme.colors;
  const check = useRpc(nameCheckRpc);
  const [what, setWhat] = useState("");
  const [when, setWhen] = useState("");
  const [context, setContext] = useState("");
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [target, setTarget] = useState("repo");
  const [harnesses, setHarnesses] = useState<Harness[]>(ALL);
  useEffect(() => {
    if (!nameTouched) setName(slug(what.split(/[.\n]/)[0] ?? ""));
  }, [what, nameTouched]);
  const nameQ = useQuery({ queryKey: ["name-check", name], queryFn: () => check({ name }), enabled: open && name.length > 1, staleTime: 5_000 });

  const input = (value: string, set: (v: string) => void, placeholder: string, lines: number, label: string) => (
    <TextInput
      value={value}
      onChangeText={set}
      placeholder={placeholder}
      placeholderTextColor={c.foregroundMuted}
      multiline={lines > 1}
      accessibilityLabel={label}
      style={{ minHeight: lines > 1 ? 20 * lines : 34, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: c.border, color: c.foreground, backgroundColor: c.surface0, fontSize: 13, textAlignVertical: "top" }}
    />
  );
  const label = (t: string, hint?: string) => (
    <Text style={{ color: c.foreground, fontSize: 13, fontWeight: "600" }}>
      {t}
      {hint ? <Text style={{ color: c.foregroundMuted, fontWeight: "400" }}>{` ${hint}`}</Text> : null}
    </Text>
  );
  const ready = what.trim().length >= 20 && nameQ.data?.ok === true && harnesses.length > 0 && (target !== "repo" || repoReady);

  return (
    <Modal title="New skill" icon={<Icon name="Sparkles" size={18} color={c.foreground} />} open={open} onOpenChange={(o) => !o && onClose()}>
      <Modal.Content>
        <View style={{ gap: 14 }}>
          <Muted theme={theme} size={13}>
            Write only what is special about this skill. An agent writes the skill with the shared rules from skill-authoring.md in your repo (the open Agent Skills standard plus portability rules), then the plugin checks it.
          </Muted>
          <View style={{ gap: 6 }}>
            {label("What should this skill do?")}
            {input(what, setWhat, "Review a Laravel migration before it runs on prod. Check for long locks, missing indexes, and data loss. Give a short go / no-go.", 4, "What the skill does")}
          </View>
          <View style={{ gap: 6 }}>
            {label("When should an agent use it?", "(optional, the agent writes it if empty)")}
            {input(when, setWhen, 'e.g. "a new migration file", "is this safe for prod"', 2, "When to use it")}
          </View>
          <View style={{ gap: 6 }}>
            {label("Files, folders, or notes to read first", "(optional)")}
            {input(context, setContext, "~/Projects/app/database/migrations, a doc URL, a memory note title", 2, "Context to read")}
          </View>
          <View style={{ gap: 6 }}>
            {label("Name")}
            <TextInput
              value={name}
              onChangeText={(v) => {
                setNameTouched(true);
                setName(v.trim().toLowerCase());
              }}
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel="Skill name"
              style={{ height: 34, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: c.border, color: c.foreground, backgroundColor: c.surface0, fontSize: 13 }}
            />
            {nameQ.data ? <Text style={{ fontSize: 12, color: nameQ.data.ok ? c.statusSuccess : c.statusDanger }}>{nameQ.data.message}</Text> : null}
          </View>
          <View style={{ gap: 6 }}>
            {label("Save to")}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              <Chip theme={theme} label="Mine (skills repo)" selected={target === "repo"} onPress={() => setTarget("repo")} />
              {projects.map((p) => (
                <Chip key={p.root} theme={theme} label={p.name} selected={target === p.root} onPress={() => setTarget(p.root)} />
              ))}
            </View>
            {target === "repo" && !repoReady ? <Text style={{ fontSize: 12, color: c.statusWarning }}>Set up the skills repo first.</Text> : null}
          </View>
          <View style={{ gap: 6 }}>
            {label("Must behave the same on")}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {ALL.map((h) => (
                <Chip key={h} theme={theme} label={HARNESS_TEXT[h]} selected={harnesses.includes(h)} onPress={() => setHarnesses(harnesses.includes(h) ? harnesses.filter((x) => x !== h) : [...harnesses, h])} />
              ))}
            </View>
            <Muted theme={theme}>Unchecked agents may use their own features. Checked ones must behave the same.</Muted>
          </View>
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
            <Button theme={theme} variant="quiet" label="Cancel" onPress={onClose} />
            <Button theme={theme} variant="primary" icon="ArrowRight" label="Next: pick the agent" disabled={!ready} onPress={() => onNext({ what, when, context, name, target, harnesses })} />
          </View>
        </View>
      </Modal.Content>
    </Modal>
  );
}
