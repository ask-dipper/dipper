import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";

test.each([
  [`nightly-${"a1".repeat(20)}`, "nightly-a1a1a1a1a1a1"],
  ["0.11.0", "0.11.0"],
])("Dipper in the release checkout %s says it is %s", (folder, version) => {
  const releases = mkdtempSync(join(tmpdir(), "dipper-version-"));
  try {
    const dipper = join(releases, folder, "dipper");
    const source = join(dipper, "packages/core/src");
    mkdirSync(source, { recursive: true });
    writeFileSync(join(dipper, "VERSION"), "0.11.0\n");
    cpSync(join(import.meta.dirname, "version.ts"), join(source, "version.ts"));
    const code = 'console.log((await import("./packages/core/src/version.ts")).version)';
    const { stdout } = spawnSync(process.execPath, ["--eval", code], {
      cwd: dipper,
      encoding: "utf8",
    });
    expect(stdout.trim()).toBe(version);
  } finally {
    rmSync(releases, { recursive: true, force: true });
  }
});
