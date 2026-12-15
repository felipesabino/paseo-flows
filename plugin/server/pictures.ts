// Pictures in a delivery outlive the seat copy: each is copied into Flows' media folder before the copy is archived.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const PICTURE = /!\[([^\]]*)\]\(([^)\s]+)\)/g;

/** Rewrites each `![id](file://abs)` or `![id](flows/<branch>:path)` to a copy under `<dir>/<flowId>/`. A picture that cannot
 *  be read becomes a plain note, so the delivery never links a missing file. */
export async function keepPictures(text: string, flowId: string, dir: string, cwd?: string): Promise<string> {
  const found = [...text.matchAll(PICTURE)];
  if (!found.length) return text;
  const out = join(dir, flowId.replace(/[^\w-]/g, "-"));
  await mkdir(out, { recursive: true, mode: 0o700 });
  let result = text;
  for (const [all, label, target] of found) {
    const dest = join(out, `${createHash("sha256").update(target).digest("hex").slice(0, 8)}-${basename(target.split(":").at(-1)!)}`);
    try {
      if (target.startsWith("file://")) await copyFile(target.slice(7), dest);
      else if (/^flows\/[^:]+:[^/]/.test(target) && cwd) {
        const { stdout } = await run("git", ["show", target], { cwd, encoding: "buffer", maxBuffer: 50 * 1024 * 1024, timeout: 20_000 });
        await writeFile(dest, stdout);
      } else continue;
      result = result.replace(all, `![${label}](file://${dest})`);
    } catch {
      result = result.replace(all, `(${label}: picture not found at ${target})`);
    }
  }
  return result;
}
