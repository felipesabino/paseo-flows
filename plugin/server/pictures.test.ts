import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { keepPictures } from "./pictures";

describe("keepPictures", () => {
  it("copies a picture from a seat branch and an absolute file, and notes a missing one", async () => {
    const repo = mkdtempSync(join(tmpdir(), "pics-"));
    const git = (...a: string[]) => execFileSync("git", a, { cwd: repo });
    git("init", "-q", "-b", "main"); git("config", "user.email", "t@t"); git("config", "user.name", "t");
    git("commit", "-q", "--allow-empty", "-m", "root"); git("checkout", "-q", "-b", "flows/f1/D1-1");
    writeFileSync(join(repo, "shot.png"), "PNG1"); git("add", "."); git("commit", "-qm", "x");
    git("checkout", "-q", "main");
    const abs = join(repo, "abs.png"); writeFileSync(abs, "PNG2");
    const media = mkdtempSync(join(tmpdir(), "media-"));
    const text = `a\n![F1](flows/f1/D1-1:shot.png)\n![F2](file://${abs})\n![F3](flows/f1/D1-1:gone.png)\n![F4](https://x.example/p.png)`;
    const { text: r, images } = await keepPictures(text, "f1", media, repo);
    expect(images.map((i) => [Buffer.from(i.data, "base64").toString(), i.mimeType])).toEqual([["PNG1", "image/png"], ["PNG2", "image/png"]]);
    const links = [...r.matchAll(/\(file:\/\/([^)]+)\)/g)].map((m) => m[1]);
    expect(links).toHaveLength(2);
    expect(links.every((p) => p.startsWith(join(media, "f1")) && existsSync(p))).toBe(true);
    expect(readFileSync(links[0], "utf8")).toBe("PNG1");
    expect(r).toMatch(/\(F3: picture not found at flows\/f1\/D1-1:gone\.png\)/);
    expect(r).toContain("![F4](https://x.example/p.png)"); // a web picture is left as it is
  });
});
