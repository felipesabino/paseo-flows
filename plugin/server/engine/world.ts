// Test world: a store on a temp file, a fake remote and clock, and a restart that reopens the store.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EngineEvent, PlanInput } from "../../shared/domain";
import { Store } from "../store";
import { Clock, created, FakeRemote, PIPELINE_C, RESEARCH } from "./fixtures";
import { RemoteJobSim } from "../remote-job-sim";
import { Runner } from "./runner";

export type In = EngineEvent extends infer E ? (E extends EngineEvent ? Omit<E, "at" | "flowId"> & { flowId?: string } : never) : never;

export function world() {
  const path = join(mkdtempSync(join(tmpdir(), "flows-")), "flows.db");
  const clock = new Clock();
  const remote = new FakeRemote();
  let store = new Store(path);
  let runner = new Runner(store, remote, clock.now);
  const w = {
    clock, remote,
    get store() { return store; },
    get runner() { return runner; },
    flow: (id = "f1") => store.state.flows[id],
    node: (n: string, id = "f1") => store.state.flows[id].nodes[n],
    ev: (e: In) => runner.ingest({ flowId: "f1", ...e } as EngineEvent),
    agentOf: (n: string, id = "f1") => { const f = store.state.flows[id]; return f.attempts[f.nodes[n].attempts.at(-1)!].agentId!; },
    finish: (n: string, rev = 1, turn = "t1") => w.ev({ type: "turn.completed", key: `turn:${w.agentOf(n)}:${turn}`, agentId: w.agentOf(n), turnId: turn, outcome: "completed", artifact: { uri: `report://${n}`, digest: `d${rev}`, rev }, predicateMet: true }),
    /** Simulates a process crash: the store is reopened from disk, the remote side is unchanged. */
    restart: () => { store.close(); store = new Store(path); runner = new Runner(store, remote, clock.now); },
  };
  return w;
}

/** `setup` runs before the flow starts, so the first check already reads the remote job simulator. */
export async function start(p: PlanInput = RESEARCH, setup?: (w: ReturnType<typeof world>) => void) {
  const w = world();
  setup?.(w);
  w.runner.ingest(created("f1", p));
  await w.runner.drain();
  return w;
}

/** Prototype C on the remote job simulator. The simulator shares the fake clock and survives restarts, like the real remote. */
export async function startC(setup?: (sim: RemoteJobSim) => void) {
  let sim!: RemoteJobSim;
  const w = await start(PIPELINE_C, (x) => { sim = x.remote.jobs = new RemoteJobSim(x.clock.now); setup?.(sim); });
  return Object.assign(w, { sim });
}
