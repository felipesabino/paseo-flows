// Pictures in a delivery: each is read from its seat branch (or absolute path), kept in Flows' media folder so it outlives
// the seat copy, and attached to the message, so the origin chat and the person both see it.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const PICTURE = /!\[([^\]]*)\]\(([^)\s]+)\)/g;

const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
/** Attachments per message, and bytes per picture: the model's own image limits. */
const MAX_PICTURES = 8, MAX_BYTES = 5 * 1024 * 1024;
export type Picture = { data: string; mimeType: string };

/** Rewrites each `![id](file://abs)` or `![id](flows/<branch>:path)` to a copy under `<dir>/<flowId>/` and attaches it. A
 *  picture that cannot be read becomes a plain note, so the delivery never links a missing file. */
export async function keepPictures(text: string, flowId: string, dir: string, cwd?: string): Promise<{ text: string; images: Picture[] }> {
  const found = [...text.matchAll(PICTURE)];
  const images: Picture[] = [];
  if (!found.length) return { text, images };
  const out = join(dir, flowId.replace(/[^\w-]/g, "-"));
  await mkdir(out, { recursive: true, mode: 0o700 });
  let result = text;
  for (const [all, label, target] of found) {
    const dest = join(out, `${createHash("sha256").update(target).digest("hex").slice(0, 8)}-${basename(target.split(":").at(-1)!)}`);
    try {
      let bytes: Buffer;
      if (target.startsWith("file://")) bytes = await readFile(target.slice(7));
      else if (/^flows\/[^:]+:[^/]/.test(target) && cwd) bytes = (await run("git", ["show", target], { cwd, encoding: "buffer", maxBuffer: 50 * 1024 * 1024, timeout: 20_000 })).stdout;
      else continue;
      await writeFile(dest, bytes);
      const mimeType = MIME[dest.split(".").at(-1)!.toLowerCase()];
      const attach = images.length < MAX_PICTURES && bytes.length <= MAX_BYTES;
      if (attach) images.push({ data: bytes.toString("base64"), mimeType });
      result = result.replace(all, `![${label}](file://${dest})${attach ? ` (attached, picture ${images.length})` : " (not attached: too many or too large)"}`);
    } catch {
      result = result.replace(all, `(${label}: picture not found at ${target})`);
    }
  }
  return { text: result, images };
}
