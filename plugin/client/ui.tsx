// Shared primitives for the Flows screens: theme context, text, buttons, inputs, status labels, action calls.
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { TextInput } from "@getpaseo/plugin/client/ui";
type PluginTheme = PluginScreenProps["theme"];
import { createContext, type ReactNode, useContext, useState } from "react";
import { Pressable, Text, View, type TextStyle, type ViewStyle } from "react-native";
import type { Flow, TaskStatus } from "../shared/domain";
import { holdsSlot } from "../shared/domain";
import { ActRpc, type Snapshot, type UserAction } from "../shared/rpc";
import { isConnectionLost } from "./connection";

export type Ui = { theme: PluginTheme; compact: boolean; snap: Snapshot };
export const UiContext = createContext<Ui | null>(null);
export const useUi = () => useContext(UiContext)!;

/** Client-generated idempotency key (8-80 chars). A new key per press; a reused key is deduplicated by the server. */
export const newKey = () => `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

export const STATUS_LABEL: Record<TaskStatus, string> = {
  blocked: "Blocked", ready: "Ready", launching: "Launching", running: "Running", needs_input: "Needs you",
  waiting: "Waiting", unknown: "Unknown", done: "Done", failed: "Failed", cancelled: "Cancelled",
};
export function statusTone(c: PluginTheme["colors"], s: TaskStatus) {
  if (s === "done") return c.statusSuccess;
  if (s === "needs_input" || s === "unknown") return c.statusWarning;
  if (s === "failed") return c.statusDanger;
  if (s === "running" || s === "launching") return c.accent;
  return c.foregroundMuted;
}

export const fs = (t: PluginTheme, k: "sm" | "base" | "lg" | "xl") => t.fontSize?.[k] ?? { sm: 12, base: 14, lg: 16, xl: 20 }[k];

export function T({ children, muted, size = "base", bold, mono, tone, style, lines }: { children: ReactNode; muted?: boolean; size?: "sm" | "base" | "lg" | "xl"; bold?: boolean; mono?: boolean; tone?: string; style?: TextStyle; lines?: number }) {
  const { theme } = useUi();
  return (
    <Text numberOfLines={lines} style={{ color: tone ?? (muted ? theme.colors.foregroundMuted : theme.colors.foreground), fontSize: fs(theme, size), fontWeight: bold ? "600" : "400", fontFamily: mono ? "monospace" : undefined, ...style }}>
      {children}
    </Text>
  );
}

export function StatusLabel({ status }: { status: TaskStatus }) {
  const { theme } = useUi();
  return <T size="sm" bold tone={statusTone(theme.colors, status)}>{STATUS_LABEL[status]}</T>;
}

export function Btn({ label, onPress, primary, disabled, selected, a11y, role = "button", testID, small }: { label: string; onPress: () => void; primary?: boolean; disabled?: boolean; selected?: boolean; a11y?: string; role?: "button" | "radio" | "checkbox" | "tab"; testID?: string; small?: boolean }) {
  const { theme } = useUi();
  const c = theme.colors;
  const [focus, setFocus] = useState(false);
  const on = primary || selected;
  return (
    <Pressable
      testID={testID}
      accessibilityRole={role}
      accessibilityLabel={a11y ?? label}
      aria-disabled={!!disabled}
      {...(role === "radio" || role === "checkbox" ? { "aria-checked": !!selected } : { "aria-selected": !!selected })}
      disabled={disabled}
      onPress={onPress}
      onFocus={() => setFocus(true)}
      onBlur={() => setFocus(false)}
      style={{
        paddingVertical: small ? 4 : 7, paddingHorizontal: small ? 8 : 12, borderRadius: 6,
        borderWidth: focus ? 2 : 1, borderColor: focus ? c.accent : on ? c.accent : c.border,
        backgroundColor: primary ? c.accent : selected ? c.surface2 : c.surface1, opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text style={{ color: primary ? c.accentForeground : c.foreground, fontSize: fs(theme, small ? "sm" : "base") }}>{(role === "radio" || role === "checkbox") && selected ? `✓ ${label}` : label}</Text>
    </Pressable>
  );
}

/** A radio or checkbox option row with a visible text mark, not color only. */
export function Option({ label, checked, multi, onPress, testID }: { label: string; checked: boolean; multi?: boolean; onPress: () => void; testID?: string }) {
  const { theme } = useUi();
  const [focus, setFocus] = useState(false);
  const mark = multi ? (checked ? "[x]" : "[ ]") : checked ? "(•)" : "( )";
  return (
    <Pressable testID={testID} accessibilityRole={multi ? "checkbox" : "radio"} accessibilityLabel={label} aria-checked={checked} onPress={onPress} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
      style={{ flexDirection: "row", gap: 8, padding: 6, borderRadius: 6, borderWidth: focus ? 2 : 1, borderColor: focus || checked ? theme.colors.accent : theme.colors.border, backgroundColor: checked ? theme.colors.surface2 : "transparent" }}>
      <T mono>{mark}</T>
      <T style={{ flex: 1 }}>{label}</T>
    </Pressable>
  );
}

export function Field({ value, onChange, label, placeholder, multiline, testID }: { value: string; onChange: (v: string) => void; label: string; placeholder?: string; multiline?: boolean; testID?: string }) {
  const { theme } = useUi();
  const c = theme.colors;
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ gap: 4 }}>
      <T size="sm" muted>{label}</T>
      <TextInput testID={testID} accessibilityLabel={label} value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={c.foregroundMuted} multiline={multiline}
        onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
        style={{ color: c.foreground, backgroundColor: c.surface0, borderWidth: focus ? 2 : 1, borderColor: focus ? c.accent : c.border, borderRadius: 6, padding: 8, minHeight: multiline ? 64 : undefined, fontSize: fs(theme, "base") }} />
    </View>
  );
}

export function Card({ children, style, testID }: { children: ReactNode; style?: ViewStyle; testID?: string }) {
  const { theme } = useUi();
  return <View testID={testID} style={{ borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8, backgroundColor: theme.colors.surface1, padding: 12, gap: 8, ...style }}>{children}</View>;
}

export const Row = ({ children, style }: { children: ReactNode; style?: ViewStyle }) => <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center", ...style }}>{children}</View>;

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return <View style={{ gap: 6 }}><T size="sm" bold muted>{title}</T>{children}</View>;
}

export function ErrorText({ text }: { text?: string }) {
  const { theme } = useUi();
  return text ? <Text accessibilityRole="alert" style={{ color: theme.colors.statusDanger, fontSize: fs(theme, "sm") }}>{text}</Text> : null;
}

/** Exact text box: what will be sent, shown before sending. */
export function Outgoing({ text, testID }: { text: string; testID?: string }) {
  const { theme } = useUi();
  return <View testID={testID} style={{ backgroundColor: theme.colors.surface0, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 6, padding: 8 }}><T mono size="sm">{text}</T></View>;
}

const RETRY_FOR_MS = 2 * 60_000;
export const PENDING = "Not sent yet: no connection to the daemon. This click is sent once when the connection is back.";
export const NOT_SENT = "Not sent: no connection for 2 minutes. Click again when the connection is back.";

type ActInput =UserAction extends infer A ? (A extends UserAction ? Omit<A, "key"> : never) : never;
/** One ActRpc caller per component, with its own inline `rejected` text. */
export function useAct() {
  const act = useRpc(ActRpc);
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  // A click lost to a dropped daemon connection is kept and resent with the same key; the server drops a repeated key.
  // Any other error shows at once.
  // shortcut: the pending click lives in this component and is lost if it unmounts; persist it if that matters.
  const run = async (a: ActInput) => {
    const action = { ...a, key: newKey() } as UserAction;
    setErr(undefined);
    setBusy(true);
    try {
      for (let wait = 1000, until = Date.now() + RETRY_FOR_MS; ; wait = Math.min(wait * 2, 10_000)) {
        try {
          const r = await act(action);
          setErr(r.rejected);
          return !r.rejected;
        } catch (e) {
          if (!isConnectionLost(e)) { setErr(e instanceof Error ? e.message : String(e)); return false; }
          if (Date.now() + wait > until) { setErr(NOT_SENT); return false; }
          setErr(PENDING);
          await new Promise((res) => setTimeout(res, wait));
        }
      }
    } finally { setBusy(false); }
  };
  return { run, err, busy, setErr };
}

export const pinnedProfile = (f: Flow, id?: string) => Object.values(f.profiles).find((p) => p.id === id);
export const slotsUsed = (f: Flow) => Object.values(f.nodes).filter((n) => holdsSlot(f, n)).length;
export const nodeTitle = (f: Flow, id: string) => `${id} · ${f.nodes[id]?.spec.task ?? ""}`;
