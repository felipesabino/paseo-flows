// Step 6: diagnostics never include tokens, account emails or transcript text.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { log, redact, scrub } from "./log";

const ROOT = join(__dirname, "..");
const sources = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  if (f === "node_modules") return [];
  return statSync(p).isDirectory() ? sources(p) : /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) ? [p] : [];
});
const SECRET = /felipe@example\.com|sk-ant-api03|ghp_|eyJhbGci|Bearer abc|transcript line two/;

afterEach(() => vi.restoreAllMocks());

describe("diagnostics redaction", () => {
  it("no plugin code calls console directly: every line goes through the redacting logger", () => {
    const offenders = sources(ROOT).filter((p) => relative(ROOT, p) !== join("server", "log.ts") && /\bconsole\.\w+\(/.test(readFileSync(p, "utf8")));
    expect(offenders.map((p) => relative(ROOT, p))).toEqual([]);
  });

  it("emails, API keys, bearer and JWT tokens and multi-line text never reach the log", () => {
    const out: string[] = [];
    vi.spyOn(console, "log").mockImplementation((s: string) => void out.push(s));
    vi.spyOn(console, "error").mockImplementation((s: string) => void out.push(s));
    const err = Object.assign(new Error("401 for felipe@example.com with sk-ant-api03-AbCdEf123456 and Bearer abc.def\ntranscript line two"), { request: { prompt: "transcript line two" } });
    log.error("drain failed", err);
    log.info("auth ghp_0123456789abcdefABCDEF token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig");
    log.error("usage read failed", "plain string felipe@example.com");
    expect(out).toHaveLength(3);
    for (const line of out) expect(line).not.toMatch(SECRET);
    expect(out[0]).toBe("[flows] drain failed: 401 for [email] with [token] and [token]");
  });

  it("the probe's result files are scrubbed too", () => {
    expect(readFileSync(join(ROOT, "server/probe.ts"), "utf8")).toMatch(/writeFileSync\([^;]*result-[^;]*scrub\(JSON\.stringify/);
    expect(scrub('{"account":"felipe@example.com","key":"sk-ant-api03-AbCdEf123456"}')).toBe('{"account":"[email]","key":"[token]"}');
  });

  it("agent ids stay readable and a long line is cut", () => {
    expect(redact("permission check for 0b6f3c2e-8f1d-4a7b-9c3e-2d1f0a9b8c7d failed")).toContain("0b6f3c2e-8f1d-4a7b-9c3e-2d1f0a9b8c7d");
    expect(redact("x".repeat(20) + " " + "y ".repeat(300)).length).toBeLessThanOrEqual(200);
  });
});
