import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, onTestFinished, test } from "bun:test";
import { copyRepoSnapshot } from "./repo-copy.ts";

const KEPT = [
  "apps/weekly-sales/app.yaml",
  "uv.lock",
  ".git/HEAD",
  ".git/refs/heads/a.lock.b",
  ".git/refs/tags/x.lock.1",
  ".git/refs/heads/dipper-foo.lock.v1",
];
const OMITTED = [
  ".git/dipper-write.lock",
  ".git/dipper-write.lock.1234.new",
  ".git/dipper-write.lock.breaking",
  ".git/dipper-write.lock.breaking.1234.new",
  ".git/dipper-history-rebuild.lock.abc.new",
  ".git/index.lock",
  ".git/refs/heads/main.lock",
];

test("copyRepoSnapshot keeps files and valid refs, and omits git's and Dipper's lock files", async () => {
  const root = await mkdtemp(join(tmpdir(), "repo-copy-test-"));
  onTestFinished(async () => rm(root, { recursive: true, force: true }));
  const source = join(root, "source");
  const target = join(root, "target");
  for (const path of [...KEPT, ...OMITTED]) {
    await mkdir(dirname(join(source, path)), { recursive: true });
    await writeFile(join(source, path), "text");
  }

  await copyRepoSnapshot(source, target);

  const copied = (path: string) => existsSync(join(target, path));
  expect(KEPT.filter(copied)).toEqual(KEPT);
  expect(OMITTED.filter(copied)).toEqual([]);
});
