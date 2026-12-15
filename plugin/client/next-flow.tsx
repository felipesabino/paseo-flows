// Next-flow handoff card: displays a drafted next flow-plan from an acceptance seat with one "Start next flow" button.
import { useRpc } from "@getpaseo/plugin/client";
import { useState } from "react";
import { View } from "react-native";
import type { Flow, Plan } from "../shared/domain";
import { StartNextFlowRpc } from "../shared/rpc";
import { Btn, Card, ErrorText, Row, T, useUi } from "./ui";

export function NextFlowCard({
  f,
  nodeId,
  plan,
  onStartedFlow,
  testID = "next-flow-handoff",
  buttonTestID = "start-next-flow",
}: {
  f: Flow;
  nodeId: string;
  plan: Plan;
  onStartedFlow: (flowId: string) => void;
  testID?: string;
  buttonTestID?: string;
}) {
  const { theme } = useUi();
  const startNext = useRpc(StartNextFlowRpc);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  return (
    <Card testID={testID} style={{ borderColor: theme.colors.accent }}>
      <Row style={{ justifyContent: "space-between" }}>
        <T bold tone={theme.colors.accent}>{`Next flow handoff · drafted by ${nodeId}`}</T>
        <T size="sm" muted>{`${plan.nodes.length} steps · max ${plan.maxActive} active`}</T>
      </Row>
      <T bold>{plan.goal}</T>
      <T size="sm" muted>{`Done when: ${plan.done}`}</T>
      <View style={{ gap: 4 }}>
        {plan.nodes.map((n) => (
          <T key={n.id} size="sm">
            {`${n.id} (${n.kind}${n.profile ? ` · ${n.profile}` : n.select ? ` · ${n.select.join(" / ")}` : ""}) — ${n.task}`}
          </T>
        ))}
      </View>
      <Row>
        <Btn
          label="Start next flow"
          primary
          disabled={busy}
          testID={buttonTestID}
          onPress={async () => {
            setErr(undefined);
            setBusy(true);
            try {
              const r = await startNext({ fromFlowId: f.id, plan });
              if (r.rejected) setErr(r.rejected);
              else if (r.flowId) onStartedFlow(r.flowId);
            } catch (e) {
              setErr(e instanceof Error ? e.message : String(e));
            } finally {
              setBusy(false);
            }
          }}
        />
      </Row>
      <ErrorText text={err} />
    </Card>
  );
}
