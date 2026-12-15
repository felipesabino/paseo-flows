# Native client walkthrough (about 10 minutes)

Do this in the Paseo desktop app. The plugin must be in dry run, so no agent is created or messaged.

Before you start:

```sh
test -f ~/.paseo-flows/dry-run && echo "dry run ON"     # must print "dry run ON"
paseo plugin reload paseo-flows && paseo plugin ls paseo-flows   # STATUS running
```

Write P (pass) or F (fail) next to each step. For an F, note what you saw.

## B · research flow (4 min)

| # | Action | Expected result |
|---|---|---|
| B1 | Click **Flows** in the sidebar. | The Flows screen opens with "Dry run: no agent is created." |
| B2 | Click **New demo flow**. | A plan preview shows B1, B2, B3 and a join. |
| B3 | Click **Launch**. | The graph shows B1 and B2 Running and B3 Ready: it waits for a free slot (2 at once). |
| B4 | Click B1. In the inspector, click **Simulate: Done with 2 findings**. | B1 turns Done. B3 starts. |
| B5 | Click B2, then **Simulate: Permission request**. Open **Inbox**. | A card reads "Waiting for permission: Shell command · wc -l notes.txt". No "Bash" or "Codex". |
| B6 | Click **Allow** on that card. | The card goes away. B2 runs again. |
| B7 | Click B2, then **Simulate: Question with 2 options**. Answer it in the **Inbox** while another step is selected. | The answer goes to B2 only. B2 runs again. |
| B8 | Finish B2 and B3 with **Simulate: Done with 2 findings**. Click **Review merge**. | The preview lists findings, all Accept, and the exact outgoing text. |
| B9 | Click **Send merge**. | One receipt. The flow shows done. In dry run no chat gets a message. |

## C · pipeline flow (3 min)

| # | Action | Expected result |
|---|---|---|
| C1 | Click **New pipeline demo**, then **Launch**. | build runs. watch waits on the eu-west lease and holds no model slot. |
| C2 | Finish build and review with **Simulate: Done with 2 findings**. On watch, click **Simulate: free the lease**. | watch turns Done. The release gate needs you in the Inbox. |
| C3 | **Approve** the release in the Inbox. | run starts and shows its lease and submission. |
| C4 | On run, click **Simulate: lose the lease**. | run shows Unknown. A blocker card appears. Approve is disabled. |
| C5 | Click **Simulate: restore**, then **Recheck now** on the blocker card. | The blocker clears. The release is approved again. |
| C6 | Click **Cancel flow**, then confirm. | All open steps show Cancelled. "Remote work needs its own cancellation." |

## Arena (3 min)

| # | Action | Expected result |
|---|---|---|
| A1 | Click **New demo flow**. Pick the **Arena** template. | Pinned roles candidate@v1, judge@v1, verifier@v1. Candidates A and B have the same task. |
| A2 | Click **Launch**. | A and B run. Cards say "Candidate · blind". No profile, provider or model shows anywhere. |
| A3 | Click A, then **Simulate: Permission request**. Open **Inbox**. | "Waiting for permission: Shell command · wc -l notes.txt". No provider name. Click **Allow**. |
| A4 | Simulate **Candidate: checks pass** on A and **Candidate: a check fails** on B. Then **Judge: scores** on the judge. | The Arena comparison shows both side by side. The pick needs you. |
| A5 | In the **Inbox**, choose Candidate A and click **Pick A**. | Labels reveal the profiles. A separate verifier starts. |
| A6 | Simulate **Verifier: checks pass** on verify. | The flow is done. The flow bar says "4 seat branches in the origin repo". |
| A7 | Click **Delete seat branches**. Read the list, then click **Yes, delete 4**. | The list shows 4 `flows/<flow-id>/…` names. Then "Seat branches deleted (4 removed)". |

## After

- Close the window. Leave dry run on.
- Report any F with its step number to the building agent.
