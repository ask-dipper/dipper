import { mkdir, mkdtempDisposable, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { expect, it } from "bun:test";
import { compressAssets } from "./compress-assets.ts";

it("builds compressed copies of large scripts and styles, leaving all originals in place", async () => {
  await using dist = await mkdtempDisposable(join(tmpdir(), "dipper-build-"));
  const assets = join(dist.path, "assets");
  await mkdir(assets);
  const files = ["chart-A1234567.js", "index-B1234567.css"];
  const content = "/* Revenue by day • 2026 */\n".repeat(100);
  for (const file of [...files, "font-B1234567.woff2"]) {
    await writeFile(join(assets, file), content);
  }
  await writeFile(join(assets, "icon-C1234567.js"), "export default 1");
  compressAssets(dist.path);
  for (const [folder, decode] of [
    [".br", brotliDecompressSync],
    [".gzip", gunzipSync],
  ] as const) {
    const copies = join(dist.path, folder, "assets");
    expect((await readdir(copies)).toSorted()).toEqual(files);
    for (const file of files) {
      const encoded = await readFile(join(copies, file));
      expect(encoded.length).toBeLessThan(content.length);
      expect(decode(encoded).toString()).toBe(content);
      expect(await readFile(join(assets, file), "utf8")).toBe(content);
    }
  }
});
