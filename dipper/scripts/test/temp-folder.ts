import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished } from "bun:test";

/** A new folder, removed when the test that asks for it ends. Bun refuses it in a beforeAll. */
export async function tempFolder(): Promise<string> {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "dipper-test-")));
  onTestFinished(async () => rm(folder, { recursive: true, force: true }));
  return folder;
}
