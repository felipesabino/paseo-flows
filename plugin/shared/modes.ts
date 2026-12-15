// A seat inherits its origin chat's permission level, mapped per provider and capped at moderate (Felipe, 2026-12-15).

export const MODE_LABEL: Record<string, Record<string, string>> = {
  claude: { plan: "Plan", default: "Always Ask", acceptEdits: "Accept edits", auto: "Auto mode", bypassPermissions: "Bypass permissions" },
  codex: { auto: "Default Permissions", "auto-review": "Auto-review", "full-access": "Full access" },
};

/** Origin "provider:mode" → the seat's mode per seat provider. `capped`: the origin is above moderate. */
export const SEAT_MODES: Record<string, { claude: string; codex: string; capped?: true }> = {
  "claude:auto": { claude: "auto", codex: "auto-review" },
  "claude:acceptEdits": { claude: "acceptEdits", codex: "auto" },
  "claude:default": { claude: "default", codex: "auto" },
  "claude:plan": { claude: "plan", codex: "auto" }, // Codex has no planning mode
  "claude:bypassPermissions": { claude: "auto", codex: "auto-review", capped: true },
  "codex:auto-review": { claude: "auto", codex: "auto-review" },
  "codex:auto": { claude: "default", codex: "auto" },
  "codex:full-access": { claude: "auto", codex: "auto-review", capped: true },
};

const base = (provider: string) => provider.split("/")[0]; // "claude/haiku" → "claude"
export const modeLabel = (provider: string, modeId: string) => MODE_LABEL[base(provider)]?.[modeId] ?? modeId;

export type SeatMode = { modeId?: string; text: string };

/** The seat's mode and a line that says why. No modeId means the provider's default. */
export function seatMode(origin: { provider?: string | null; modeId?: string | null } | undefined, seatProvider: string): SeatMode {
  if (!origin?.provider || !origin.modeId) return { text: "provider default (your chat's mode is unknown)" };
  const o = base(origin.provider), s = base(seatProvider);
  const from = modeLabel(o, origin.modeId);
  const row = SEAT_MODES[`${o}:${origin.modeId}`];
  if (!row) return { text: `provider default (your chat's mode ${from} has no mapping)` };
  const modeId = row[s as "claude" | "codex"];
  if (!modeId) return { text: `provider default (no mapping for ${s} seats)` };
  const notes = [row.capped ? "capped" : "", o === "claude" && origin.modeId === "plan" && s === "codex" ? "Codex has no planning mode" : ""].filter(Boolean);
  return { modeId, text: `${modeLabel(s, modeId)} (from your chat: ${from}${notes.length ? `, ${notes.join(", ")}` : ""})` };
}

/** Tools a seat runs without asking: the plugin's report tool, plus web search and fetch for web research seats. */
export function preapprovedFor(access: string, reportTool: string) {
  return [
    { kind: "mcp" as const, server: "paseo", tool: reportTool },
    { kind: "tool" as const, name: reportTool },
    ...(access === "webAndOwnReports" ? [{ kind: "tool" as const, name: "WebSearch" }, { kind: "tool" as const, name: "WebFetch" }] : []),
  ];
}
