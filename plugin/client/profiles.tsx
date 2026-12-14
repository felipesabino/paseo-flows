// Profiles: versions, which flows pinned them, and editing (each save is a new version).
import { useRpc } from "@getpaseo/plugin/client";
import { useState } from "react";
import { View } from "react-native";
import type { Profile } from "../shared/domain";
import { SaveProfileRpc } from "../shared/rpc";
import { Btn, Card, ErrorText, Field, Row, T, useUi } from "./ui";

export function Profiles() {
  const { snap, compact } = useUi();
  const ids = [...new Set(snap.profiles.map((p) => p.id))];
  const [editing, setEditing] = useState<string>();
  return (
    <View style={{ gap: 12 }}>
      <Card>
        <T bold>Three layers</T>
        <T>Strategy: fixed code. It decides the decision screen, for example the merge preview.</T>
        <T>Template: the seats, limits and gate of a flow.</T>
        <T>Profile: provider, role and access for one seat. It never changes the UI.</T>
      </Card>
      <View style={{ flexDirection: compact ? "column" : "row", flexWrap: "wrap", gap: 12 }}>
        {ids.map((id) => {
          const versions = snap.profiles.filter((p) => p.id === id).sort((a, b) => a.v - b.v);
          const latest = versions[versions.length - 1];
          return (
            <Card key={id} testID={`profile-${id}`} style={compact ? undefined : { width: 340 }}>
              <Row style={{ justifyContent: "space-between" }}>
                <T bold>{`${id} · v${latest.v}`}</T>
                <Btn small label={editing === id ? "Close" : "Edit"} a11y={`${editing === id ? "Close" : "Edit"} profile ${id}`} onPress={() => setEditing(editing === id ? undefined : id)} />
              </Row>
              <T size="sm" muted>{`${latest.provider}${latest.model ? ` ${latest.model}` : ""} · ${latest.role} · ${latest.access}`}</T>
              {versions.map((p) => {
                const used = Object.values(snap.flows).filter((f) => `${p.id}@v${p.v}` in f.profiles && f.plan.nodes.some((n) => n.profile === p.id)).map((f) => f.id);
                return <T key={p.v} size="sm">{`v${p.v} · used by ${used.length ? used.join(", ") : "no flow"}`}</T>;
              })}
              {editing === id ? <Editor p={latest} onSaved={() => setEditing(undefined)} /> : null}
            </Card>
          );
        })}
      </View>
    </View>
  );
}

function Editor({ p, onSaved }: { p: Profile; onSaved: () => void }) {
  const save = useRpc(SaveProfileRpc);
  const [v, setV] = useState({ provider: p.provider, model: p.model ?? "", role: p.role, access: p.access });
  const [err, setErr] = useState<string>();
  const set = (k: keyof typeof v) => (x: string) => setV({ ...v, [k]: x });
  return (
    <View style={{ gap: 8 }}>
      <Field label="Provider" value={v.provider} onChange={set("provider")} testID={`profile-${p.id}-provider`} />
      <Field label="Model (optional)" value={v.model} onChange={set("model")} testID={`profile-${p.id}-model`} />
      <Field label="Role" value={v.role} onChange={set("role")} />
      <Field label="Access" value={v.access} onChange={set("access")} />
      <T size="sm" muted>{`Saving creates v${p.v + 1}. Running flows keep the version they pinned.`}</T>
      <Btn label={`Save as v${p.v + 1}`} primary disabled={!v.provider.trim() || !v.role.trim() || !v.access.trim()} onPress={async () => {
        setErr(undefined);
        try { await save({ id: p.id, provider: v.provider.trim(), model: v.model.trim() || undefined, role: v.role.trim(), access: v.access.trim() }); onSaved(); }
        catch (e) { setErr(String(e)); }
      }} />
      <ErrorText text={err} />
    </View>
  );
}
