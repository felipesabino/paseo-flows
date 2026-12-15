// Profiles: which provider, model, role and access each seat uses. Pickers only, checked against the host's catalog.
// Fixed in code: profile ids, role prompts, the report contract and template defaults. Editable: name, settings, instructions.
import { useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { View } from "react-native";
import { ACCESS, ACCESS_EFFECT, type Profile, PROFILE_ROLE_EFFECT, PROFILE_ROLES, PROFILE_INSTRUCTIONS_MAX, PROFILE_NAME_MAX, isEnabled, profileName } from "../shared/domain";
import { checkDraft, type HostCatalog, latestProfiles, pickProfile } from "../shared/profiles";
import { CatalogRpc, type CatalogView, AddProfileRpc, SaveProfileRpc, SetProfileEnabledRpc } from "../shared/rpc";
import { REPORT_CONTRACT } from "../shared/report";
import { ROLES, TEMPLATE_DEFAULTS } from "../shared/templates";
import { Btn, Card, ErrorText, Field, Row, T, useUi } from "./ui";

const RUNNING_NOTE = "Running flows keep the version they pinned.";
const toHost = (c: CatalogView): HostCatalog => ({ providers: c.providers.map((p) => ({ id: p.id, models: p.models.map((m) => m.id) })) });

export function Profiles() {
  const { snap, compact } = useUi();
  const catalog = useRpc(CatalogRpc);
  const cat = useQuery({ queryKey: ["flows", "catalog"], queryFn: () => catalog({}) });
  const [editing, setEditing] = useState<string>();
  const [adding, setAdding] = useState(false);
  const latest = latestProfiles(snap.profiles);
  const versionsOf = (id: string) => snap.profiles.filter((p) => p.id === id).sort((a, b) => a.v - b.v);
  return (
    <View style={{ gap: 12 }}>
      <Card>
        <T bold>Three layers</T>
        <T>Strategy: fixed code. It decides the decision screen, for example the merge preview.</T>
        <T>Template: the seats, limits and gate of a flow. Its default profiles are fixed in code, and it falls back to an enabled profile with the access the seat needs.</T>
        <T>Profile: provider, model, role label, access and instructions for one seat. It never changes the UI.</T>
      </Card>
      <Card testID="profiles-fixed">
        <T bold>Fixed in code (read-only)</T>
        <T size="sm" muted>Profile ids: templates refer to them. Role prompts, the report contract and template defaults are set in code and versioned there, not here.</T>
        {Object.values(ROLES).map((r) => (
          <T key={r.id} size="sm">{`${r.id}@v${r.v}: ${r.brief}`}</T>
        ))}
        <T size="sm" muted>{`Report contract: ${REPORT_CONTRACT}`}</T>
      </Card>
      <Card testID="profiles-template-defaults">
        <T bold>Template defaults (fixed in code)</T>
        <T size="sm" muted>A seat uses its default profile. If that profile is disabled or lacks the access, it falls back to the first enabled profile with the access shown.</T>
        {Object.entries(TEMPLATE_DEFAULTS).map(([t, seats]) => Object.entries(seats).map(([seat, d]) => {
          // Same choice as the template: each seat excludes the profiles already chosen before it.
          const now = d.wants.reduce<string[]>((acc, w) => { const r = pickProfile(snap.profiles, w, d.access, acc); return [...acc, "id" in r ? r.id : "refused: no enabled profile fits"]; }, []);
          const nowText = now.join(", ");
          return <T key={`${t}-${seat}`} size="sm">{`${t} · ${seat}: ${d.wants.join(", ")} · access ${d.access.join(" or ")} · now ${nowText}`}</T>;
        }))}
      </Card>
      <Card testID="profiles-changeable">
        <T bold>What you can change</T>
        <T size="sm">Display name, provider, model, role label, access and instructions: each save is a new version. You can add a profile and disable or enable one.</T>
        <T size="sm" muted>{RUNNING_NOTE}</T>
      </Card>
      <Row style={{ justifyContent: "space-between" }}>
        <T bold>{`${latest.length} profiles`}</T>
        <Btn label={adding ? "Close" : "Add profile"} primary={!adding} a11y={adding ? "Close new profile" : "Add profile"} testID="profile-add" onPress={() => setAdding(!adding)} />
      </Row>
      {cat.error ? <ErrorText text={`Could not read the host's providers: ${String(cat.error)}`} /> : null}
      {adding ? (
        <Card testID="profile-new">
          <ProfileForm mode="add" catalog={cat.data} onDone={() => setAdding(false)} />
          <T size="sm" muted>Rules: the id is fixed once saved and must be new. Provider and model must be configured on this host. A new profile is enabled.</T>
        </Card>
      ) : null}
      <View style={{ flexDirection: compact ? "column" : "row", flexWrap: "wrap", gap: 12 }}>
        {latest.map((p) => {
          const versions = versionsOf(p.id);
          const enabled = isEnabled(p);
          return (
            <Card key={p.id} testID={`profile-${p.id}`} style={compact ? undefined : { width: 340 }}>
              <Row style={{ justifyContent: "space-between" }}>
                <T bold>{`${profileName(p)} · v${p.v}`}</T>
                <Btn small label={editing === p.id ? "Close" : "Edit"} a11y={`${editing === p.id ? "Close" : "Edit"} profile ${p.id}`} onPress={() => setEditing(editing === p.id ? undefined : p.id)} />
              </Row>
              <T size="sm" muted>{`Id ${p.id} (fixed) · ${enabled ? "Enabled" : "Disabled"}`}</T>
              <T size="sm" muted>{`${p.provider}${p.model ? ` ${p.model}` : " (provider default model)"} · role ${p.role} · access ${p.access}`}</T>
              {p.instructions ? <T size="sm">{`Instructions: ${p.instructions}`}</T> : null}
              {versions.map((x) => {
                const used = Object.values(snap.flows).filter((f) => `${x.id}@v${x.v}` in f.profiles && f.plan.nodes.some((n) => n.profile === x.id)).map((f) => f.id);
                return <T key={x.v} size="sm">{`v${x.v} · used by ${used.length ? used.join(", ") : "no flow"}`}</T>;
              })}
              <DisableButton p={p} />
              {editing === p.id ? <ProfileForm mode="update" existing={p} catalog={cat.data} onDone={() => setEditing(undefined)} /> : null}
            </Card>
          );
        })}
      </View>
      <Card>
        <T bold>Disable and enable</T>
        <T size="sm">Disable: new plans and templates skip the profile. A template refuses with a message when no enabled profile has the access its seat needs.</T>
        <T size="sm">Disable is refused while a running or paused flow still has an open seat on that profile. Finished flows are not affected.</T>
        <T size="sm">Enable checks the provider and model against the host again.</T>
      </Card>
    </View>
  );
}

function DisableButton({ p }: { p: Profile }) {
  const setEnabled = useRpc(SetProfileEnabledRpc);
  const [err, setErr] = useState<string>();
  const enabled = isEnabled(p);
  return (
    <View style={{ gap: 6 }}>
      <Btn small label={enabled ? "Disable profile" : "Enable profile"} a11y={`${enabled ? "Disable" : "Enable"} profile ${p.id}`} testID={`profile-${p.id}-toggle`} onPress={async () => {
        setErr(undefined);
        const r = await setEnabled({ id: p.id, enabled: !enabled });
        if (r.rejected) setErr(r.rejected);
      }} />
      <ErrorText text={err} />
    </View>
  );
}

/** One form for add and update. Pickers for provider, model, role and access; the id is typed once (add) and then fixed. */
function ProfileForm({ mode, existing, catalog, onDone }: { mode: "add" | "update"; existing?: Profile; catalog?: CatalogView; onDone: () => void }) {
  const { snap } = useUi();
  const add = useRpc(AddProfileRpc);
  const save = useRpc(SaveProfileRpc);
  const init = existing;
  const [id, setId] = useState(init?.id ?? "");
  const [name, setName] = useState(init ? profileName(init) : "");
  const [provider, setProvider] = useState(init?.provider ?? catalog?.providers[0]?.id ?? "");
  const [model, setModel] = useState(init?.model ?? "");
  const [role, setRole] = useState<string>(init?.role ?? "research");
  const [access, setAccess] = useState<string>(init?.access ?? "reports");
  const [instructions, setInstructions] = useState(init?.instructions ?? "");
  const [errors, setErrors] = useState<string[]>([]);
  const models = catalog?.providers.find((p) => p.id === provider)?.models ?? [];
  const draft = { id, name, provider, model: model || undefined, role, access, instructions: instructions || undefined };
  const local = checkDraft(draft, catalog ? toHost(catalog) : { providers: [] }, latestProfiles(snap.profiles), mode);
  const next = mode === "update" && init ? init.v + 1 : 1;
  return (
    <View style={{ gap: 8 }} testID={`profile-form-${mode}`}>
      {mode === "add" ? <Field label="Id (lowercase, fixed once saved)" value={id} onChange={setId} testID="profile-new-id" /> : <T size="sm" muted>{`Id ${init!.id} (fixed)`}</T>}
      <Field label={`Display name (max ${PROFILE_NAME_MAX})`} value={name} onChange={setName} testID="profile-name" />
      <T size="sm" muted>Provider: only providers configured on this host</T>
      <Row>{(catalog?.providers ?? []).map((p) => <Btn key={p.id} small role="radio" a11y={`Provider ${p.id}`} label={p.id} selected={provider === p.id} onPress={() => { setProvider(p.id); if (!p.models.some((m) => m.id === model)) setModel(""); }} testID={`profile-provider-${p.id}`} />)}</Row>
      {catalog?.providers.find((p) => p.id === provider)?.error ? <T size="sm" tone="bad">{`Models could not be read: ${catalog.providers.find((p) => p.id === provider)!.error}`}</T> : null}
      <T size="sm" muted>Model: empty means the provider's default</T>
      <Row>
        <Btn small role="radio" a11y="Model: provider default" label="Provider default" selected={!model} onPress={() => setModel("")} testID="profile-model-default" />
        {models.map((m) => <Btn key={m.id} small role="radio" a11y={`Model ${m.label}`} label={m.label} selected={model === m.id} onPress={() => setModel(m.id)} testID={`profile-model-${m.id}`} />)}
      </Row>
      <T size="sm" muted>Role label (the prompt comes from the plan's pinned role)</T>
      {PROFILE_ROLES.map((r) => <Btn key={r} role="radio" a11y={`Role ${r}`} label={`${r}: ${PROFILE_ROLE_EFFECT[r]}`} selected={role === r} onPress={() => setRole(r)} testID={`profile-role-${r}`} />)}
      <T size="sm" muted>Access: what the seat may touch</T>
      {ACCESS.map((a) => <Btn key={a} role="radio" a11y={`Access ${a}`} label={`${a}: ${ACCESS_EFFECT[a]}`} selected={access === a} onPress={() => setAccess(a)} testID={`profile-access-${a}`} />)}
      <Field label={`Instructions (optional, max ${PROFILE_INSTRUCTIONS_MAX})`} value={instructions} onChange={setInstructions} multiline testID="profile-instructions" />
      <T size="sm" muted>Instructions are added to this profile's seats. Arena candidates do not get them: every candidate gets the same brief.</T>
      {mode === "update" ? <T size="sm" muted>{`Saving creates v${next}. ${RUNNING_NOTE}`}</T> : null}
      <ErrorText text={errors.join(" ") || undefined} />
      {!local.ok && errors.length === 0 ? <T size="sm" muted>{local.errors.join(" ")}</T> : null}
      <Btn label={mode === "add" ? "Add profile" : `Save as v${next}`} primary disabled={!catalog || !local.ok} testID={`profile-save-${mode}`} onPress={async () => {
        setErrors([]);
        const r = mode === "add" ? await add(draft) : await save(draft);
        if (r.rejected) setErrors([r.rejected]);
        else onDone();
      }} />
    </View>
  );
}
