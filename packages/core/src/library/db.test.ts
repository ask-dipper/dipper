import { expect, test } from "bun:test";
import { chmod, link, mkdir, mkdtemp, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Type from "typebox";
import { changeLibrary, records } from "./db.ts";

const entries = records("test", Type.String());

async function library() {
  const root = await mkdtemp(join(tmpdir(), "library-permissions-"));
  const libraryDir = join(root, "library");
  return { root, libraryDir, file: join(libraryDir, "library.sqlite") };
}

async function mode(path: string) {
  return (await stat(path)).mode & 0o7777;
}

test("every open restricts the private library, including when upgrading an older store", async () => {
  const ctx = await library();
  changeLibrary(ctx, (db) => {
    entries.put(db, "first", "kept");
  });
  expect(await mode(ctx.libraryDir)).toBe(0o700);
  expect(await mode(ctx.file)).toBe(0o600);
  await chmod(ctx.libraryDir, 0o755);
  await chmod(ctx.file, 0o664);
  expect(entries.list(ctx)).toEqual(["kept"]);
  expect(await mode(ctx.libraryDir)).toBe(0o700);
  expect(await mode(ctx.file)).toBe(0o600);
});

test("refuses a redirected library without opening anything in the target directory", async () => {
  const ctx = await library();
  const outside = join(ctx.root, "outside");
  await mkdir(outside);
  await chmod(outside, 0o755);
  await symlink(outside, ctx.libraryDir);
  expect(() => entries.list(ctx)).toThrow();
  expect(await mode(outside)).toBe(0o755);
});

for (const suffix of ["", "-shm", "-wal", "-journal"]) {
  test(`a linked library.sqlite${suffix} is refused before SQLite opens it`, async () => {
    const ctx = await library();
    await mkdir(ctx.libraryDir);
    const other = join(ctx.root, "other");
    await writeFile(other, "");
    await chmod(other, 0o644);
    await link(other, ctx.file + suffix);
    expect(() => entries.list(ctx)).toThrow(/links/u);
    expect(await mode(other)).toBe(0o644);
  });
}
