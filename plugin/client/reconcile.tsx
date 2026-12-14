// An operation whose receipt was lost and that inspection could not settle: you look in Paseo, then say whether it happened.
import { useState } from "react";
import type { Flow } from "../shared/domain";
import { Btn, Card, ErrorText, Field, Row, T, useAct } from "./ui";

export function Reconcile({ f, opKey, what, needsAgent }: { f: Flow; opKey: string; what: string; needsAgent?: boolean }) {
  const [agentId, setAgentId] = useState("");
  const { run, err, busy } = useAct();
  const send = (happened: boolean) => run({ type: "op.reconciled", flowId: f.id, opKey, happened, ...(happened && agentId.trim() ? { agentId: agentId.trim() } : {}) });
  return (
    <Card testID={`reconcile-${opKey}`}>
      <T bold>{`Did the ${what} happen?`}</T>
      <T size="sm" muted mono>{`Operation ${opKey}`}</T>
      <T size="sm" muted>{needsAgent ? `Look in Paseo for an agent whose metadata flow.op is ${opKey}. "It happened" needs its agent ID; "It did not happen" runs it again.` : what === "merge delivery" ? `Look in the origin chat for this update. "It did not happen" reopens the preview; send it again from there.` : `Look in the chat for this message. "It did not happen" sends it again.`}</T>
      {needsAgent ? <Field label="Agent ID (when it happened)" value={agentId} onChange={setAgentId} testID="reconcile-agent" /> : null}
      <Row>
        <Btn label="It happened" primary disabled={busy || (needsAgent && !agentId.trim())} onPress={() => send(true)} />
        <Btn label="It did not happen" disabled={busy} onPress={() => send(false)} />
      </Row>
      <ErrorText text={err} />
    </Card>
  );
}
