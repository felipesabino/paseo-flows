import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { inspectScript, listScripts, runScript } from "./scripts";

let repo = "";
const git = (...a: string[]) => execFileSync("git", a, { cwd: repo, stdio: "ignore" });
function script(name: string, body: string, exec = true) {
  const p = join(repo, ".paseo/flows/scripts", name);
  writeFileSync(p, `#!/bin/sh\n${body}\n`);
  if (exec) chmodSync(p, 0o755);
}

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), "flows-scripts-"));
  mkdirSync(join(repo, ".paseo/flows/scripts"), { recursive: true });
  git("init", "-q"); git("config", "user.email", "t@example.org"); git("config", "user.name", "t");
  script("wait-file", 'if [ -f ready ]; then echo "ready found"; exit 0; fi\necho "waiting for ready"\nexit 75');
  script("red", 'echo "2 tests failed"\nexit 3');
  script("slow", "sleep 5");
  script("stdin", 'if read line; then echo "got input"; else echo "no stdin"; fi\nexit 0');
  script("env", 'echo "secret=${FLOWS_TEST_SECRET:-unset}"\nexit 0');
  script("plain", "exit 0", false);
  writeFileSync(join(tmpdir(), "flows-outside.sh"), "#!/bin/sh\nexit 0\n");
  symlinkSync(join(tmpdir(), "flows-outside.sh"), join(repo, ".paseo/flows/scripts/link"));
  git("add", "."); git("commit", "-qm", "scripts");
  script("untracked", "exit 0");
});

describe("script inspection", () => {
  it("reads a committed executable script with its sha256", async () => {
    const i = await inspectScript(repo, "wait-file");
    expect(i).toMatchObject({ ok: true, path: ".paseo/flows/scripts/wait-file" });
    expect(i.ok && i.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(i.ok && i.content).toContain("exit 75");
  });
  it("refuses traversal, symlinks, non-executable, untracked and missing files", async () => {
    const err = async (n: string) => { const i = await inspectScript(repo, n); return i.ok ? "ok" : i.error; };
    expect(await err("../../etc/passwd")).toMatch(/plain file name/);
    expect(await err("a/b")).toMatch(/plain file name/);
    expect(await err("link")).toMatch(/symlink/);
    expect(await err("plain")).toMatch(/not executable/);
    expect(await err("untracked")).toMatch(/not tracked/);
    expect(await err("nope")).toMatch(/does not exist/);
  });
  it("lists the tracked scripts of the folder", async () => {
    const names = (await listScripts(repo)).filter((i) => i.ok).map((i) => i.name).sort();
    expect(names).toEqual(["env", "red", "slow", "stdin", "wait-file"]);
  });
});

describe("script checks", () => {
  it("75 is not yet, 0 is done; the last output line is kept", async () => {
    expect(await runScript(repo, { script: "wait-file", args: [] })).toEqual({ ok: true, remote: "running", exit: 75, output: "waiting for ready" });
    writeFileSync(join(repo, "ready"), "");
    expect(await runScript(repo, { script: "wait-file", args: [] })).toEqual({ ok: true, remote: "succeeded", exit: 0, output: "ready found" });
  });
  it("another exit code fails with the last output line as the reason", async () => {
    expect(await runScript(repo, { script: "red", args: [] })).toMatchObject({ remote: "failed", exit: 3, reason: "2 tests failed" });
  });
  it("a timeout fails the step", async () => {
    expect(await runScript(repo, { script: "slow", args: [] }, 300)).toMatchObject({ remote: "failed", reason: expect.stringMatching(/timed out/) });
  });
  it("runs with no stdin and without the daemon's environment", async () => {
    process.env.FLOWS_TEST_SECRET = "leak";
    expect(await runScript(repo, { script: "stdin", args: [] })).toMatchObject({ output: "no stdin" });
    expect(await runScript(repo, { script: "env", args: [] })).toMatchObject({ output: "secret=unset" });
  });
  it("a script changed since launch fails with a clear reason and does not run", async () => {
    const pinned = await inspectScript(repo, "red");
    script("red", 'echo "edited"\nexit 0');
    const r = await runScript(repo, { script: "red", args: [], sha256: pinned.ok ? pinned.sha256 : "" });
    expect(r).toMatchObject({ remote: "failed", reason: expect.stringMatching(/changed since launch/) });
    expect(r.output).toBeUndefined();
  });
});
