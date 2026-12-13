import { rejects } from "node:assert/strict";
import { expect, onTestFinished, test } from "bun:test";
import { chmod, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localDiscovery } from "./jev.ts";

test("only a private Mac file with a key and explicit discovery can configure Jev", async () => {
  const folder = await mkdtemp(join(tmpdir(), "dipper-jev-"));
  onTestFinished(async () => rm(folder, { force: true, recursive: true }));
  const path = join(folder, "support-jev.env");
  const key = "DIPPER_TYPESAFE_API_KEY=sample\n";
  const enabled = "DIPPER_JEV_DISCOVERY=1\n";
  await writeFile(path, key, { mode: 0o600 });
  await rejects(localDiscovery(path), /Jev/);
  await writeFile(path, enabled);
  await rejects(localDiscovery(path), /Jev/);
  await writeFile(path, key + enabled);
  expect(typeof (await localDiscovery(path))).toBe("function");
  const link = join(folder, "indirect");
  await symlink(path, link);
  await rejects(localDiscovery(link));
  await chmod(path, 0o644);
  await rejects(localDiscovery(path), /private/);
});
