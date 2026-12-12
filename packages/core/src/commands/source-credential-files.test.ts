// Credential storage rules for the same web form developers use with the Pipelines library.
import { chmod, link, mkdir, readFile, rename, stat, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { runCommand } from "../registry.ts";
import { keyStatus, removeKey } from "../sources/keys.ts";
import { sourcesOf } from "../sources/setup.ts";
import { KEY, setUp } from "../test/sources.ts";

const FILE = "klaviyo.json";
const refused = { ok: false, error: { code: "invalid_file" } };

describe("a source credential and its note", () => {
  it("keeps the note private even when Dagster reads the credential", async () => {
    const { context, settingsDir } = await setUp();
    await chmod(settingsDir, 0o2750);
    const note = join(settingsDir, ".dipper", FILE);
    expect(await runCommand("source.key.set", KEY, context)).toMatchObject({ ok: true });
    const before = await stat(note);
    expect(before.mode & 0o777).toBe(0o600);
    expect((await stat(dirname(note))).mode & 0o777).toBe(0o700);
    expect(await runCommand("source.key.set", KEY, context)).toMatchObject({ ok: true });
    expect((await stat(note)).ino).not.toBe(before.ino);
  });

  it("returns only the public fields from a note", async () => {
    const { context, settingsDir } = await setUp();
    await runCommand("source.key.set", KEY, context);
    const note = { setBy: context.person.email, setAt: context.now().toISOString(), hosts: [] };
    await writeFile(
      join(settingsDir, ".dipper", FILE),
      JSON.stringify({ ...note, extra: "private" }),
    );
    expect(await keyStatus(settingsDir, FILE)).toEqual({ set: true, ...note });
  });

  it.each(["folder", "notes"])("refuses a linked %s directory before saving", async (part) => {
    const { context, settingsDir } = await setUp();
    const outside = join(dirname(settingsDir), "outside");
    const directory = part === "folder" ? settingsDir : join(settingsDir, ".dipper");
    await mkdir(dirname(directory), { recursive: true, mode: 0o700 });
    await mkdir(outside, { mode: 0o700 });
    if (part === "folder") {
      await rename(settingsDir, join(dirname(settingsDir), "original"));
    }
    await symlink(outside, directory);
    expect(await runCommand("source.key.set", KEY, context)).toMatchObject(refused);
    expect(await rejectionOf(stat(join(outside, FILE)))).toMatchObject({ code: "ENOENT" });
    expect(await rejectionOf(stat(join(settingsDir, FILE)))).toMatchObject({ code: "ENOENT" });
  });

  it.each(["key", "note"])("refuses a linked %s file before saving", async (part) => {
    const { context, settingsDir } = await setUp();
    const outside = join(dirname(settingsDir), "outside");
    const notes = join(settingsDir, ".dipper");
    await mkdir(notes, { recursive: true, mode: 0o700 });
    await writeFile(outside, "untouched", { mode: 0o600 });
    await symlink(outside, join(part === "key" ? settingsDir : notes, FILE));
    expect(await runCommand("source.key.set", KEY, context)).toMatchObject(refused);
    expect(await readFile(outside, "utf8")).toBe("untouched");
    const unchanged = part === "key" ? notes : settingsDir;
    expect(await rejectionOf(stat(join(unchanged, FILE)))).toMatchObject({ code: "ENOENT" });
  });

  it("refuses linked notes on lookup and removal, preserving the original key", async () => {
    const { settingsDir, context } = await setUp();
    const file = join(settingsDir, FILE);
    await writeFile(file, "original", { mode: 0o600 });
    await symlink(dirname(settingsDir), join(settingsDir, ".dipper"));
    expect(await rejectionOf(keyStatus(settingsDir, FILE))).toMatchObject(refused.error);
    expect(await runCommand("source.key.remove", { source: "klaviyo" }, context)).toMatchObject(
      refused,
    );
    expect(await readFile(file, "utf8")).toBe("original");
  });

  it("keeps a note from being an alias for a credential", async () => {
    const { settingsDir } = await setUp();
    const notes = join(settingsDir, ".dipper");
    await mkdir(notes, { recursive: true, mode: 0o700 });
    await writeFile(join(settingsDir, FILE), "original", { mode: 0o600 });
    await link(join(settingsDir, FILE), join(notes, FILE));
    expect(await rejectionOf(keyStatus(settingsDir, FILE))).toMatchObject(refused.error);
  });

  it("leaves an unsafe notes directory for its owner to fix", async () => {
    const { context, settingsDir } = await setUp();
    const notes = join(settingsDir, ".dipper");
    await mkdir(notes, { recursive: true });
    await chmod(notes, 0o755);
    expect(await runCommand("source.key.set", KEY, context)).toMatchObject(refused);
    expect(await rejectionOf(stat(join(settingsDir, FILE)))).toMatchObject({ code: "ENOENT" });
  });

  it("refuses writable shared directories without group inheritance", async () => {
    const { context, settingsDir } = await setUp();
    await chmod(settingsDir, 0o770);
    expect(await runCommand("source.key.set", KEY, context)).toMatchObject(refused);
    expect(await rejectionOf(stat(join(settingsDir, FILE)))).toMatchObject({ code: "ENOENT" });
  });

  it("keeps settings outside the client checkout, including through a directory alias", async () => {
    const { context, settingsDir, repoDir } = await setUp();
    await rename(settingsDir, join(dirname(settingsDir), "original"));
    await symlink(repoDir, settingsDir);
    const sources = { ...sourcesOf(context), settingsDir: join(settingsDir, "nested") };
    expect(await runCommand("source.key.set", KEY, { ...context, sources })).toMatchObject(refused);
    expect(await rejectionOf(stat(join(repoDir, "nested", FILE)))).toMatchObject({
      code: "ENOENT",
    });
  });

  it("accepts only a settings filename for a lookup or removal", async () => {
    const { settingsDir } = await setUp();
    expect(await rejectionOf(keyStatus(settingsDir, "../elsewhere.json"))).toMatchObject(
      refused.error,
    );
    expect(await rejectionOf(removeKey(settingsDir, "../elsewhere.json"))).toMatchObject(
      refused.error,
    );
  });
});
