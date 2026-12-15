// "Delete seat branches" on a finished flow (issue 31). Seat branches hold the seats' committed work, so Flows keeps them
// until you confirm this list. The daemon refuses while a seat copy is still open.
import { useState } from "react";
import { View } from "react-native";
import type { Flow } from "../shared/domain";
import { seatBranches } from "../shared/templates";
import { Btn, ErrorText, Row, T, useAct } from "./ui";

const STATUS = { deleting: "Deleting seat branches…", deleted: "Seat branches deleted", refused: "Seat branches kept" } as const;

export function SeatBranches({ f }: { f: Flow }) {
  const { run, err, busy } = useAct();
  const [confirm, setConfirm] = useState(false);
  const list = seatBranches(f);
  if (!list.length) return null;
  const finished = f.state === "done" || f.state === "cancelled";
  const b = f.branches;
  return (
    <View testID="seat-branches" style={{ gap: 6 }}>
      <Row>
        <T size="sm" muted>{`${list.length} seat branch${list.length > 1 ? "es" : ""} in the origin repo (flows/${f.id}/…).`}</T>
        {finished && b?.status !== "deleting" && b?.status !== "deleted" ? <Btn small label="Delete seat branches" disabled={busy} onPress={() => setConfirm(true)} /> : null}
        {!finished ? <T size="sm" muted>Delete them after the flow ends.</T> : null}
      </Row>
      {b ? <View testID="seat-branches-status"><T size="sm">{`${STATUS[b.status]}${b.status === "deleted" ? ` (${b.deleted?.length ?? 0} removed)` : ""}${b.detail ? `: ${b.detail}` : ""}`}</T></View> : null}
      {confirm ? (
        <View accessibilityRole="alert" style={{ gap: 6 }}>
          <T bold>Delete these branches and the commits only they hold?</T>
          {list.map((name) => <T key={name} mono size="sm">{name}</T>)}
          <T size="sm" muted>No other branch is touched. Flows first runs git worktree prune, which forgets any worktree of this repo whose folder is missing. It refuses while a seat copy is still open.</T>
          <Row>
            <Btn small primary label={`Yes, delete ${list.length}`} disabled={busy} onPress={async () => { await run({ type: "branches.delete_requested", flowId: f.id }); setConfirm(false); }} />
            <Btn small label="Keep them" onPress={() => setConfirm(false)} />
          </Row>
        </View>
      ) : null}
      <ErrorText text={err} />
    </View>
  );
}
