// Step 6: graceful unload. The plugin's dispose stops every timer, subscription and child process it owns.
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import contribute from "../index.server";
import { liveScripts, runScript, stopScripts } from "./scripts";

afterEach(() => { vi.useRealTimers(); delete process.env.PASEO_FLOWS_DIR; });

/** The parts of the plugin host that `contribute` uses: RPC handlers and hooks, kept by name. */
function host() {
  const handlers = new Map<string, (input: unknown, ctx: unknown) => unknown>();
  const hooks = new Map<string, (ev: unknown, ctx: unknown) => unknown>();
  const server = { handle: (def: { name: string }, fn: never) => handlers.set(def.name, fn), addHook: (name: string, fn: never) => hooks.set(name, fn) };
  return { server: server as never, handlers, hooks };
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

describe("plugin unload", () => {
  it("dispose clears the 30 s timer and every watcher; a late hook does not start it again", async () => {
    vi.useFakeTimers();
    const dir = mkdtempSync(join(tmpdir(), "flows-unload-"));
    writeFileSync(join(dir, "dry-run"), "");
    process.env.PASEO_FLOWS_DIR = dir;
    const h = host();
    const dispose = contribute(h.server) as () => void;
    expect(vi.getTimerCount()).toBe(0); // nothing runs until Paseo hands over the SDK
    const pushed: unknown[] = [];
    const unsubscribe = h.handlers.get("flows.watch")!({}, { paseo: {}, push: (s: unknown) => pushed.push(s) }) as () => void;
    expect(vi.getTimerCount()).toBe(1);
    expect(pushed).toHaveLength(1);
    dispose();
    expect(vi.getTimerCount()).toBe(0);
    await h.hooks.get("terminal.create.before")!({}, { paseo: {} });
    expect(vi.getTimerCount()).toBe(0);
    unsubscribe(); // the host may still call it after dispose
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stop kills a running check script and its children; nothing is left behind", async () => {
    const repo = mkdtempSync(join(tmpdir(), "flows-unload-script-"));
    mkdirSync(join(repo, ".paseo/flows/scripts"), { recursive: true });
    const p = join(repo, ".paseo/flows/scripts/slow");
    writeFileSync(p, `#!/bin/sh\necho $$ > "${repo}/pid"\nsleep 30 &\necho $! > "${repo}/child"\nwait\n`);
    chmodSync(p, 0o755);
    const git = (...a: string[]) => execFileSync("git", a, { cwd: repo, stdio: "ignore" });
    git("init", "-q"); git("config", "user.email", "t@example.org"); git("config", "user.name", "t"); git("add", "."); git("commit", "-qm", "s");
    const running = runScript(repo, { script: "slow", args: [] });
    for (let i = 0; i < 100 && !existsSync(join(repo, "child")); i++) await new Promise((r) => setTimeout(r, 20));
    const pids = ["pid", "child"].map((f) => Number(readFileSync(join(repo, f), "utf8")));
    expect(pids.every(alive)).toBe(true);
    expect(liveScripts()).toBe(1);
    stopScripts();
    await running;
    expect(liveScripts()).toBe(0);
    await new Promise((r) => setTimeout(r, 50));
    expect(pids.filter(alive)).toEqual([]);
  });
});
