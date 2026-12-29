import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const files = (folder: string): string[] => readdirSync(folder).flatMap((name) => { const path = join(folder, name); return statSync(path).isDirectory() ? files(path) : /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : []; });
it("never asks for a redirect mode that Cloudflare Workers refuses", () => {
  // Node accepts "error", so a test passes while the same request always throws on the live server.
  const wrong = files(fileURLToPath(new URL("../src", import.meta.url))).filter((path) => /redirect:\s*["']error["']/.test(readFileSync(path, "utf8")));
  expect(wrong).toEqual([]);
});
