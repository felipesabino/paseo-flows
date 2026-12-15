import { describe, expect, it } from "vitest";
import { isConnectionLost } from "./connection";

const err = (name: string, message: string, extra: object = {}) => Object.assign(Object.assign(new Error(message), { name }), extra);

describe("isConnectionLost", () => {
  it("is true for the host's lost-connection errors", () => {
    expect(isConnectionLost(err("DaemonConnectionError", "Transport closed (code 1006)", { code: "DAEMON_CONNECTION_LOST", outcome: "unknown" }))).toBe(true);
    expect(isConnectionLost(err("Error", "Transport not connected", { code: "DAEMON_CONNECTION_LOST" }))).toBe(true);
  });
  it("is false for any other error, so it shows at once", () => {
    expect(isConnectionLost(new Error("Invalid input: key too short"))).toBe(false);
    expect(isConnectionLost(err("ZodError", "bad", { code: "invalid_type" }))).toBe(false);
    expect(isConnectionLost("DAEMON_CONNECTION_LOST")).toBe(false);
    expect(isConnectionLost(undefined)).toBe(false);
  });
});
