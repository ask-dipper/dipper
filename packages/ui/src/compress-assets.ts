// Run once after Vite creates a clean dist/. Express can stream any of the three versions
// straight from disk. Keep the same filenames so it also supplies the original MIME type.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

export function compressAssets(dist: string): void {
  const assets = join(dist, "assets");
  const br = join(dist, ".br", "assets");
  const gzip = join(dist, ".gzip", "assets");
  mkdirSync(br, { recursive: true });
  mkdirSync(gzip, { recursive: true });
  for (const file of readdirSync(assets, { withFileTypes: true })) {
    if (!file.isFile() || !/\.(?:js|css)$/u.test(file.name)) {
      continue;
    }
    const content = readFileSync(join(assets, file.name));
    // Most chunks are individual icons that already fit in one packet.
    if (content.length < 1536) {
      continue;
    }
    const params = { [constants.BROTLI_PARAM_QUALITY]: 6 };
    writeFileSync(join(br, file.name), brotliCompressSync(content, { params }));
    writeFileSync(join(gzip, file.name), gzipSync(content));
  }
}

if (import.meta.main) {
  compressAssets(fileURLToPath(new URL("../dist", import.meta.url)));
}
