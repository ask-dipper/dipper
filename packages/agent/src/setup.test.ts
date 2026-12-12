import { chmod, link, mkdir, mkdtemp, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { expect, it } from "bun:test";
import { rejectionOf } from "../../../scripts/test/rejection.ts";
import { openStorage } from "./setup.ts";

const dataFolder = async () => mkdtemp(join(tmpdir(), "dipper-storage-"));

it("keeps the conversation database private on creation and when reopening an existing store", async () => {
  const dir = await dataFolder();
  const folder = join(dir, "agent");
  const file = join(folder, "pi.sqlite");
  const openAndCheck = async () => {
    const storage = await openStorage(dir);
    try {
      expect((await stat(folder)).mode & 0o777).toBe(0o700);
      expect((await stat(file)).mode & 0o777).toBe(0o600);
    } finally {
      await storage.close(BACKGROUND_CONTEXT);
    }
  };
  await openAndCheck();
  await chmod(folder, 0o755);
  await chmod(file, 0o644);
  await openAndCheck();
});

it("leaves another directory and any linked files alone", async () => {
  const dir = await dataFolder();
  const sibling = await dataFolder();
  await chmod(sibling, 0o755);
  await symlink(sibling, join(dir, "agent"));
  expect(await rejectionOf(openStorage(dir))).toBeInstanceOf(Error);
  expect((await stat(sibling)).mode & 0o777).toBe(0o755);
  const existing = join(sibling, "existing");
  await writeFile(existing, "");
  await chmod(existing, 0o644);
  for (const makeLink of [link, symlink]) {
    const other = await dataFolder();
    await mkdir(join(other, "agent"));
    await makeLink(existing, join(other, "agent", "pi.sqlite"));
    expect(await rejectionOf(openStorage(other))).toBeInstanceOf(Error);
    expect((await stat(existing)).mode & 0o777).toBe(0o644);
  }
});

it("checks recovery files before handing the database to SQLite", async () => {
  const dir = await dataFolder();
  const folder = join(dir, "agent");
  await mkdir(folder);
  const other = join(dir, "other");
  await writeFile(other, "");
  await chmod(other, 0o644);
  await symlink(other, join(folder, "pi.sqlite-wal"));
  expect(await rejectionOf(openStorage(dir))).toBeInstanceOf(Error);
  expect((await stat(other)).mode & 0o777).toBe(0o644);
});
