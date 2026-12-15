// Profile rules shared by the daemon (checks at the RPC boundary) and the screen (same messages before a save).
import type { Flow, Profile, ProfileDraft } from "./domain";
import { isEnabled, ProfileDraftSchema, profileName, TERMINAL } from "./domain";

/** What the host configures: providers that are available and the models each offers. Built from the daemon, or fixed in dry run. */
export type HostCatalog = { providers: { id: string; models: string[] }[] };

const list = (xs: string[]) => xs.join(", ");

/**
 * Checks a draft against the host. `add` refuses an id that exists; `update` and enable refuse one that does not.
 * Returns the parsed draft, or every error in plain words.
 */
export function checkDraft(input: unknown, catalog: HostCatalog, existing: Profile[], mode: "add" | "update"): { ok: true; draft: ProfileDraft } | { ok: false; errors: string[] } {
  const parsed = ProfileDraftSchema.safeParse(input);
  if (!parsed.success) return { ok: false, errors: parsed.error.issues.map((i) => i.message) };
  const d = parsed.data;
  const errors: string[] = [];
  const known = existing.some((p) => p.id === d.id);
  if (mode === "add" && known) errors.push(`Profile id "${d.id}" already exists. Edit it instead; ids cannot change.`);
  if (mode === "update" && !known) errors.push(`Profile "${d.id}" does not exist. Add it first.`);
  const provider = catalog.providers.find((p) => p.id === d.provider);
  if (!provider) errors.push(`Provider "${d.provider}" is not configured on this host. Choose one of: ${list(catalog.providers.map((p) => p.id))}.`);
  else if (d.model && !provider.models.includes(d.model)) errors.push(`Model "${d.model}" is not offered by ${d.provider}. Choose one of: ${list(provider.models)}.`);
  if (errors.length) return { ok: false, errors };
  return { ok: true, draft: { ...d, model: d.model || undefined, instructions: d.instructions || undefined } };
}

/** The last version of each id, in id order. The newest version decides whether a profile is enabled. */
export function latestProfiles(profiles: Profile[]): Profile[] {
  const latest = new Map<string, Profile>();
  for (const p of profiles) if (!latest.has(p.id) || latest.get(p.id)!.v < p.v) latest.set(p.id, p);
  return [...latest.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Disabling is refused while a live flow has an unfinished seat on the profile. Finished flows and the seats they pinned are
 * not affected by a disable, so they never block it.
 */
export function disableRefusal(profileId: string, flows: Pick<Flow, "id" | "state" | "nodes">[]): string | undefined {
  const open = flows.find((f) => (f.state === "running" || f.state === "paused") && Object.values(f.nodes).some((n) => n.spec.profile === profileId && !TERMINAL.includes(n.status)));
  return open ? `Flow ${open.id} still has an open seat on ${profileId}. Wait for it to finish.` : undefined;
}

/** Enabling checks the newest version against the host again: its provider or model may have left. */
export function enableRefusal(latest: Profile, catalog: HostCatalog): string | undefined {
  if (isEnabled(latest)) return `Profile "${latest.id}" is already enabled.`;
  const checked = checkDraft({ ...latest, name: profileName(latest), enabled: undefined, v: undefined }, catalog, [latest], "update");
  return checked.ok ? undefined : checked.errors.join(" ");
}

/**
 * The profile a template seat uses. The wanted one if it is enabled and has the access; else the first enabled profile
 * with the access that `exclude` does not name. `refusal` says what to enable when none fits.
 */
export function pickProfile(profiles: Profile[], want: string | undefined, access?: readonly string[], exclude: string[] = []): { id: string } | { refusal: string } {
  const latest = latestProfiles(profiles);
  const fits = (p: Profile) => isEnabled(p) && (!access || access.includes(p.access));
  const exact = latest.find((p) => p.id === want);
  if (exact && fits(exact) && !exclude.includes(exact.id)) return { id: exact.id };
  const first = latest.find((p) => fits(p) && !exclude.includes(p.id));
  if (first) return { id: first.id };
  return { refusal: `No enabled profile${access ? ` with access ${access.join(" or ")}` : ""} is available for ${want ?? "this seat"}. Enable one in Profiles, or add a profile with that access.` };
}
