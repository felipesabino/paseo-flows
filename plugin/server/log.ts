// The only place Flows writes diagnostics. Every line is redacted: no tokens, no emails, no transcript text.
const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
const TOKEN = /\b(Bearer\s+\S+|sk-[\w-]{8,}|gh[pousr]_\w{16,}|xox[abprs]-[\w-]+|eyJ[\w-]+\.[\w-]+\.[\w-]+|[A-Za-z0-9_]{32,})/g;
const MAX = 200;

/** Emails and token-like strings replaced; nothing cut. For files Flows writes (the step 1 probe). */
export const scrub = (s: string) => s.replace(EMAIL, "[email]").replace(TOKEN, "[token]");
/** One line, scrubbed, cut to 200 characters (an error never carries a whole transcript). */
export const redact = (s: string) => {
  const line = scrub(s.split("\n")[0]);
  return line.length > MAX ? `${line.slice(0, MAX - 1)}…` : line;
};
const why = (e: unknown) => redact(e instanceof Error ? e.message : String(e));

export const log = {
  info: (msg: string) => console.log(`[flows] ${redact(msg)}`),
  /** Logs only the error's first message line, never the object (its fields may hold request or reply text). */
  error: (msg: string, e?: unknown) => console.error(`[flows] ${redact(msg)}${e === undefined ? "" : `: ${why(e)}`}`),
};
