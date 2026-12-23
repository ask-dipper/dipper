import { afterEach, expect, setSystemTime, test } from "bun:test";
import { mkdir, mkdtemp, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { liveFiles, namesUnder, perFile, perFiles, type LiveFile } from "./live-files.ts";

afterEach(() => {
  setSystemTime();
});

async function repoWith(files: Record<string, string>): Promise<string> {
  const repoDir = await mkdtemp(join(tmpdir(), "dipper-live-"));
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(repoDir, file)), { recursive: true });
    await writeFile(join(repoDir, file), text);
  }
  return repoDir;
}

async function one(repoDir: string, file: string): Promise<LiveFile | undefined> {
  return (await liveFiles(repoDir, [file]))[0];
}

/** From here on, every file reads as written long ago, so only its signature is looked at. */
async function letFilesSettle(): Promise<void> {
  // A file system may keep times to a few milliseconds.
  await Bun.sleep(20);
  setSystemTime(new Date(Date.now() + 60_000));
}

test("a file is the same object until its text changes, even for two readers at once", async () => {
  const repoDir = await repoWith({ "model/a.yml": "a: 1", "model/b.yml": "b: 1" });
  const [first, second] = await Promise.all([
    liveFiles(repoDir, ["model/a.yml", "model/b.yml"]),
    liveFiles(repoDir, ["model/a.yml", "model/b.yml"]),
  ]);
  expect(first).toEqual([
    { file: "model/a.yml", text: "a: 1" },
    { file: "model/b.yml", text: "b: 1" },
  ]);
  expect(second[0]).toBe(first[0]);
  await letFilesSettle();
  expect(await one(repoDir, "model/a.yml")).toBe(first[0]);
  expect(await one(repoDir, "model/a.yml")).toBe(first[0]);

  await writeFile(join(repoDir, "model/a.yml"), "a: 1");
  expect(await one(repoDir, "model/a.yml")).toBe(first[0]);
  await writeFile(join(repoDir, "model/a.yml"), "a: 1, longer");
  expect(await one(repoDir, "model/a.yml")).toEqual({ file: "model/a.yml", text: "a: 1, longer" });
  expect(await one(repoDir, "model/b.yml")).toBe(first[1]);
});

test("quick edits that keep the file's size are seen", async () => {
  const repoDir = await repoWith({ "a.yml": "0" });
  for (const text of ["1", "2", "3", "4", "5"]) {
    await writeFile(join(repoDir, "a.yml"), text);
    expect((await one(repoDir, "a.yml"))?.text).toBe(text);
  }
});

test("an edit that puts the file's size and modified time back is seen", async () => {
  const repoDir = await repoWith({ "a.yml": "old" });
  const path = join(repoDir, "a.yml");
  await letFilesSettle();
  await one(repoDir, "a.yml");
  const { atime, mtime } = await stat(path);
  await writeFile(path, "new");
  await utimes(path, atime, mtime);
  expect((await one(repoDir, "a.yml"))?.text).toBe("new");
});

test("a file added, deleted, renamed, or replaced by a rename is seen", async () => {
  const repoDir = await repoWith({ "m/a.yml": "a", "m/b.yml": "b" });
  const texts = async () => {
    const files = (await namesUnder(repoDir, "m")).sort().map((name) => `m/${name}`);
    return (await liveFiles(repoDir, files)).map(({ file, text }) => `${file}=${text}`);
  };
  expect(await texts()).toEqual(["m/a.yml=a", "m/b.yml=b"]);
  await letFilesSettle();
  await texts();
  await writeFile(join(repoDir, "m/c.yml"), "c");
  expect(await texts()).toEqual(["m/a.yml=a", "m/b.yml=b", "m/c.yml=c"]);
  await rename(join(repoDir, "m/c.yml"), join(repoDir, "m/a.yml"));
  expect(await texts()).toEqual(["m/a.yml=c", "m/b.yml=b"]);
  await rename(join(repoDir, "m/b.yml"), join(repoDir, "m/d.yml"));
  expect(await texts()).toEqual(["m/a.yml=c", "m/d.yml=b"]);
  await rm(join(repoDir, "m/a.yml"));
  expect(await texts()).toEqual(["m/d.yml=b"]);
  expect(await liveFiles(repoDir, ["m/a.yml"])).toEqual([]);
  expect(await namesUnder(repoDir, "missing")).toEqual([]);
});

test("a path that can't be read as a file is an error, not a missing file", async () => {
  const repoDir = await repoWith({ "m/a.yml": "a" });
  const error: unknown = await liveFiles(repoDir, ["m"]).catch((caught: unknown) => caught);
  expect(error).toMatchObject({ code: "EISDIR" });
});

test("only the four client repos used last are kept", async () => {
  const kept = await repoWith({ "a.yml": "a" });
  const dropped = await repoWith({ "a.yml": "a" });
  const [first, second] = [await one(kept, "a.yml"), await one(dropped, "a.yml")];
  for (const repoDir of [await repoWith({}), await repoWith({}), await repoWith({})]) {
    await liveFiles(repoDir, []);
    expect(await one(kept, "a.yml")).toBe(first);
  }
  expect(await one(dropped, "a.yml")).not.toBe(second);
});

test("a value is worked out once for each file object, frozen, and a failure isn't kept", () => {
  let runs = 0;
  const lengths = perFile(({ text }) => {
    runs += 1;
    if (text === "bad") {
      throw new Error("bad file");
    }
    return text === "" ? undefined : { inner: [{ length: text.length }] };
  });
  const entry = { file: "a.yml", text: "abc" };
  const value = lengths(entry);
  expect(value).toEqual({ inner: [{ length: 3 }] });
  expect(lengths(entry)).toBe(value);
  expect(runs).toBe(1);
  expect(() => value?.inner.push({ length: 0 })).toThrow(TypeError);
  expect(Object.isFrozen(value?.inner[0])).toBe(true);
  // Another object with the same text, such as a draft's, shares nothing.
  expect(lengths({ ...entry })).not.toBe(value);

  const empty = { file: "b.yml", text: "" };
  runs = 0;
  expect([lengths(empty), lengths(empty), runs]).toEqual([undefined, undefined, 1]);
  const bad = { file: "c.yml", text: "bad" };
  expect(() => lengths(bad)).toThrow("bad file");
  expect(() => lengths(bad)).toThrow("bad file");
  expect(runs).toBe(3);
});

test("a value from several files is kept only for the same files in the same order", () => {
  let runs = 0;
  const joined = perFiles((files) => {
    runs += 1;
    return { text: files.map(({ text }) => text).join() };
  });
  const [a, b, c] = ["a", "b", "c"].map((text) => ({ file: `${text}.yml`, text }));
  if (a === undefined || b === undefined || c === undefined) {
    throw new Error("Three files were just made.");
  }
  const first = joined([a, b, c]);
  expect(joined([a, b, c])).toBe(first);
  expect(runs).toBe(1);
  for (const files of [[a, c, b], [a, b], [a, { ...b }, c], [b, c], []]) {
    expect(joined(files).text).toBe(files.map(({ text }) => text).join());
  }
  expect(runs).toBe(6);
});
