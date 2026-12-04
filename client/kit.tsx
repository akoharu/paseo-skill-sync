import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { ActivityIndicator, Platform, Pressable, Text, View } from "react-native";
import type { Harness, Origin, SlotState } from "../shared/contracts";

export type Theme = PluginHostProps["theme"];

export const tabular = { fontVariant: ["tabular-nums" as const] };

export function Button({
  theme,
  label,
  onPress,
  variant = "secondary",
  busy = false,
  disabled = false,
  icon,
  compact = false,
  block = false,
}: {
  theme: Theme;
  label: string;
  onPress(): void;
  variant?: "primary" | "secondary" | "quiet";
  busy?: boolean;
  disabled?: boolean;
  icon?: string;
  compact?: boolean;
  block?: boolean;
}) {
  const inactive = busy || disabled;
  const bg = variant === "primary" ? theme.colors.accent : variant === "secondary" ? theme.colors.surface2 : "transparent";
  const fg = variant === "primary" ? theme.colors.accentForeground : theme.colors.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: inactive, busy }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        alignSelf: block ? "stretch" : "auto",
        gap: 6,
        minHeight: compact ? 28 : 32,
        paddingHorizontal: compact ? 8 : 12,
        borderRadius: 8,
        backgroundColor: bg,
        borderWidth: variant === "quiet" ? 1 : 0,
        borderColor: theme.colors.border,
        opacity: inactive ? 0.55 : pressed ? 0.8 : 1,
      })}
    >
      {busy ? <ActivityIndicator size="small" color={fg} /> : icon ? <Icon name={icon} size={14} color={fg} /> : null}
      <Text style={{ color: fg, fontSize: 13, fontWeight: "600" }} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

export function IconButton({ theme, icon, label, onPress, active = false }: { theme: Theme; icon: string; label: string; onPress(): void; active?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 32,
        height: 32,
        borderRadius: 8,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: active ? theme.colors.accent : theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.border,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Icon name={icon} size={15} color={active ? theme.colors.accentForeground : theme.colors.foreground} />
    </Pressable>
  );
}

export function Chip({
  theme,
  label,
  selected,
  onPress,
  dot,
  count,
}: {
  theme: Theme;
  label: string;
  selected: boolean;
  onPress(): void;
  dot?: string;
  count?: number;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={count === undefined ? label : `${label}, ${count}`}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        height: 28,
        paddingHorizontal: 10,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: selected ? theme.colors.foreground : theme.colors.border,
        backgroundColor: selected ? theme.colors.surface2 : "transparent",
        opacity: pressed ? 0.8 : 1,
      })}
    >
      {dot ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dot }} /> : null}
      <Text style={{ fontSize: 12, color: theme.colors.foreground, fontWeight: selected ? "600" : "400" }}>{label}</Text>
      {count !== undefined ? <Text style={[{ fontSize: 12, color: theme.colors.foregroundMuted }, tabular]}>{count}</Text> : null}
    </Pressable>
  );
}

export function SectionTitle({ theme, children, trailing }: { theme: Theme; children: ReactNode; trailing?: ReactNode }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, minHeight: 28 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600" }}>{children}</Text>
      {trailing}
    </View>
  );
}

export function Muted({ theme, children, size = 12, lines }: { theme: Theme; children: ReactNode; size?: number; lines?: number }) {
  return (
    <Text style={{ color: theme.colors.foregroundMuted, fontSize: size, lineHeight: size * 1.4 }} numberOfLines={lines}>
      {children}
    </Text>
  );
}

export function StatusDot({ color, size = 8 }: { color: string; size?: number }) {
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />;
}

export function relativeTime(iso: string | number | null | undefined): string {
  if (!iso) return "never";
  const t = typeof iso === "number" ? iso : Date.parse(iso);
  if (!t || Number.isNaN(t)) return "never";
  const minutes = Math.round((Date.now() - t) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

export function clock(h: number, m: number): string {
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Readable luminance check, so data colors can adapt to light and dark themes. */
export function isDark(hex: string): boolean {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex.trim());
  if (!m) return true;
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => parseInt(x!, 16) / 255);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! < 0.5;
}

/**
 * Project colors. The host theme has no categorical palette, so the plugin carries one
 * hue list and picks the lightness from the theme. A project color is never the only
 * signal: chips and lists always print the project name next to it.
 */
// Hues stay away from the host accent (green), warning (amber), and danger (red), so a project color never reads as a state.
const HUES = [212, 328, 268, 188, 28, 236, 300, 56, 345, 200];

export function projectColor(theme: Theme, index: number): string {
  const dark = isDark(theme.colors.surface0);
  const hue = HUES[index % HUES.length]!;
  const round = Math.floor(index / HUES.length);
  const l = dark ? 64 - round * 8 : 42 + round * 8;
  return `hsl(${hue}, ${dark ? 70 : 62}%, ${l}%)`;
}

export function levelColor(theme: Theme, level: "ok" | "info" | "warn" | "error"): string {
  switch (level) {
    case "ok":
      return theme.colors.statusSuccess;
    case "warn":
      return theme.colors.statusWarning;
    case "error":
      return theme.colors.statusDanger;
    default:
      return theme.colors.accent;
  }
}

// ---------- Skills ----------

export const HARNESS_LABEL: Record<Harness, string> = { claude: "Claude", codex: "Codex", pi: "pi" };

export const ORIGIN_LABEL: Record<Origin, string> = {
  own: "Mine",
  "own-git": "Mine · own repo",
  installed: "Installed",
  "skills-cli": "Installed · skills CLI",
  paseo: "Paseo",
  "claude-plugin": "Claude plugin",
  "claude-ai": "claude.ai",
  gstack: "gstack",
  "laravel-boost": "Laravel Boost",
  project: "Project",
};

/** Origin dot colors: hues kept away from the state colors, always next to a text label. */
export function originColor(theme: Theme, origin: Origin): string {
  const dark = isDark(theme.colors.surface0);
  const hue: Record<Origin, number> = { own: 214, "own-git": 214, installed: 268, "skills-cli": 268, paseo: 268, "claude-plugin": 268, "claude-ai": 178, gstack: 0, "laravel-boost": 300, project: 328 };
  if (origin === "gstack") return theme.colors.foregroundMuted;
  return `hsl(${hue[origin]}, ${dark ? 75 : 60}%, ${dark ? 70 : 42}%)`;
}

export function OriginBadge({ theme, origin, sure = true }: { theme: Theme; origin: Origin; sure?: boolean }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <StatusDot color={originColor(theme, origin)} />
      <Text style={{ color: theme.colors.foreground, fontSize: 12 }} numberOfLines={1}>
        {ORIGIN_LABEL[origin]}
        {sure ? "" : "?"}
      </Text>
    </View>
  );
}

const SLOT_ICON: Record<SlotState, string | null> = { same: "Check", differs: "TriangleAlert", missing: null, broken: "CircleX" };

/** One harness slot: does this agent load the skill, and does it behave the same? */
export function Slot({ theme, harness, state, wide = false }: { theme: Theme; harness: Harness; state: SlotState; wide?: boolean }) {
  const c = theme.colors;
  const tone = state === "same" ? c.statusSuccess : state === "differs" ? c.statusWarning : state === "broken" ? c.statusDanger : c.foregroundMuted;
  const icon = SLOT_ICON[state];
  const words: Record<SlotState, string> = { same: "works the same", differs: "loads, but behaves differently or the copies differ", missing: "does not have it", broken: "cannot load it" };
  return (
    <View
      accessibilityLabel={`${HARNESS_LABEL[harness]} ${words[state]}`}
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 4,
        height: 22,
        minWidth: wide ? 64 : 52,
        paddingHorizontal: 6,
        borderRadius: 6,
        borderWidth: 1,
        borderStyle: state === "missing" ? "dashed" : "solid",
        borderColor: state === "missing" ? c.border : tone,
        opacity: state === "missing" ? 0.75 : 1,
      }}
    >
      {icon ? <Icon name={icon} size={11} color={tone} /> : null}
      <Text style={{ fontSize: 11, fontWeight: "600", color: state === "missing" ? c.foregroundMuted : c.foreground }}>{HARNESS_LABEL[harness]}</Text>
    </View>
  );
}

export function Slots({ theme, slots, wide }: { theme: Theme; slots: Record<Harness, SlotState>; wide?: boolean }) {
  return (
    <View style={{ flexDirection: "row", gap: 4 }}>
      {(["claude", "codex", "pi"] as Harness[]).map((h) => (
        <Slot key={h} theme={theme} harness={h} state={slots[h]} wide={wide} />
      ))}
    </View>
  );
}

export function Box({ theme, children, padded = true }: { theme: Theme; children: ReactNode; padded?: boolean }) {
  return <View style={{ borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1, borderRadius: 10, padding: padded ? 12 : 0, overflow: "hidden" }}>{children}</View>;
}

export function Alert({ theme, level, title, children }: { theme: Theme; level: "warn" | "error" | "info"; title: string; children?: ReactNode }) {
  const c = theme.colors;
  const tone = level === "error" ? c.statusDanger : level === "warn" ? c.statusWarning : c.foregroundMuted;
  return (
    <View style={{ flexDirection: "row", gap: 10, padding: 12, borderRadius: 10, borderWidth: 1, borderColor: tone, backgroundColor: c.surface1 }}>
      <Icon name={level === "info" ? "Info" : level === "error" ? "CircleX" : "TriangleAlert"} size={15} color={tone} />
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={{ color: c.foreground, fontSize: 13, fontWeight: "600" }}>{title}</Text>
        {children ? <Text style={{ color: c.foregroundMuted, fontSize: 12, lineHeight: 17 }}>{children}</Text> : null}
      </View>
    </View>
  );
}

export const mono = { fontFamily: Platform.select({ ios: "Menlo", android: "monospace", default: "ui-monospace, Menlo, monospace" }) };
