/** The host's RPC throws this when the daemon connection drops (probed 2026-12-15: name DaemonConnectionError,
 *  code DAEMON_CONNECTION_LOST, sometimes outcome "unknown"). Only this error is worth resending with the same key. */
export const isConnectionLost = (e: unknown) =>
  e instanceof Error && ((e as { code?: unknown }).code === "DAEMON_CONNECTION_LOST" || e.name === "DaemonConnectionError");
