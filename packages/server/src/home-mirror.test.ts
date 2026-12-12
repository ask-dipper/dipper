import { duckdbMirror } from "@dipper/core";
import {
  chmod,
  copyFile,
  link,
  mkdir,
  mkdtemp,
  mkdtempDisposable,
  readFile,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "bun:test";
import { fakeClock, settle } from "../test/clock-harness.ts";
import { openHomeMirror, startHomeMirror } from "./home-mirror.ts";

const cube = { apiUrl: "http://127.0.0.1:1/cubejs-api/v1", secret: "test" };

describe("startHomeMirror", () => {
  it("makes a pass as it starts and each minute after, until stopped", async () => {
    const { clock, tickAt, state } = fakeClock("2026-11-18T14:00:00.000Z");
    const pass = vi.fn(async () => Promise.resolve(false));
    const stop = startHomeMirror(pass, clock);
    expect(pass).toHaveBeenCalledTimes(1);
    await settle();
    await tickAt("2026-11-18T14:01:00.000Z");
    expect(pass).toHaveBeenCalledTimes(2);
    expect(state.everyMs).toBe(60_000);
    await stop();
    expect(state.stopped).toBe(true);
  });
});

describe("openHomeMirror", () => {
  it("opens one mirror in the data folder, and none for a second server on the same folder", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "dipper-data-"));
    const mirror = await openHomeMirror({ repoDir: "/nowhere", cube, dataDir });
    expect(mirror).toBeDefined();
    const folder = join(dataDir, "home-mirror");
    expect((await stat(folder)).mode & 0o777).toBe(0o700);
    expect((await stat(join(folder, "home-mirror.duckdb"))).isFile()).toBe(true);
    mirror?.close();
    // A folder in the file's place can't be opened either.
    await mkdir(join(dataDir, "other", "home-mirror.duckdb"), { recursive: true });
    expect(
      await openHomeMirror({ repoDir: "/nowhere", cube, dataDir: join(dataDir, "other") }),
    ).toBeUndefined();
  });

  it("retains the old cache and restricts it without changing access to sibling folders", async () => {
    await using base = await mkdtempDisposable(join(tmpdir(), "dipper-mirror-upgrade-"));
    const legacy = join(base.path, "home-mirror.duckdb");
    const old = await duckdbMirror(legacy);
    await old.markRefreshed("2026-11-18T14:00:00Z");
    old.close();
    await chmod(legacy, 0o644);
    await chmod(base.path, 0o750);
    const options = { repoDir: "/nowhere", cube, dataDir: base.path };
    const next = await openHomeMirror(options);
    try {
      expect(await next?.refreshedAt()).toBe("2026-11-18T14:00:00.000Z");
      expect((await stat(base.path)).mode & 0o777).toBe(0o750);
      const folder = join(base.path, "home-mirror");
      expect((await stat(folder)).mode & 0o777).toBe(0o700);
      expect((await stat(join(folder, "home-mirror.duckdb"))).mode & 0o777).toBe(0o600);
    } finally {
      next?.close();
    }
    const again = await openHomeMirror(options);
    try {
      expect(await again?.refreshedAt()).toBe("2026-11-18T14:00:00.000Z");
    } finally {
      again?.close();
    }
  });

  it("recovers a journal even when interrupted between the two moves", async () => {
    await using seed = await mkdtempDisposable(join(tmpdir(), "dipper-mirror-seed-"));
    const name = "home-mirror.duckdb";
    const database = join(seed.path, name);
    const source = await duckdbMirror(database);
    try {
      await source.markRefreshed("2026-11-18T14:00:00Z");
      // Take a snapshot before a clean close folds the journal into the database.
      for (const interrupted of [false, true]) {
        await using dir = await mkdtempDisposable(join(tmpdir(), "dipper-mirror-recovery-"));
        const folder = join(dir.path, "home-mirror");
        await mkdir(folder);
        await copyFile(database, join(dir.path, name));
        await copyFile(`${database}.wal`, join(interrupted ? folder : dir.path, `${name}.wal`));
        const spill = join(dir.path, `${name}.tmp`);
        await mkdir(spill);
        await chmod(spill, 0o755);
        const recovered = await openHomeMirror({ repoDir: "/nowhere", cube, dataDir: dir.path });
        try {
          expect(await recovered?.refreshedAt()).toBe("2026-11-18T14:00:00.000Z");
          expect((await stat(spill)).mode & 0o777).toBe(0o700);
        } finally {
          recovered?.close();
        }
      }
    } finally {
      source.close();
    }
  });

  it("does not overwrite a conflicting database or guess which journal belongs to it", async () => {
    await using dir = await mkdtempDisposable(join(tmpdir(), "dipper-mirror-conflict-"));
    const folder = join(dir.path, "home-mirror");
    await mkdir(folder);
    const name = "home-mirror.duckdb";
    const legacy = join(dir.path, name);
    const current = join(folder, name);
    await writeFile(legacy, "original");
    await writeFile(current, "current");
    expect(await openHomeMirror({ repoDir: "/nowhere", cube, dataDir: dir.path })).toBeUndefined();
    expect(await readFile(legacy, "utf8")).toBe("original");
    expect(await readFile(current, "utf8")).toBe("current");
  });

  it("leaves linked caches and recovery journals alone and falls back to Cube", async () => {
    for (const kind of ["database", "journal", "directory", "hardlink"]) {
      await using base = await mkdtempDisposable(join(tmpdir(), "dipper-linked-mirror-"));
      const other = join(base.path, "untouched");
      await writeFile(other, "synthetic");
      await chmod(other, 0o644);
      const name = join(base.path, "home-mirror.duckdb");
      if (kind === "hardlink") {
        await link(other, name);
      } else if (kind === "directory") {
        await symlink(other, join(base.path, "home-mirror"));
      } else {
        await symlink(other, kind === "database" ? name : `${name}.wal`);
      }
      const mirror = await openHomeMirror({ repoDir: "/nowhere", cube, dataDir: base.path });
      mirror?.close();
      expect(mirror).toBeUndefined();
      expect((await stat(other)).mode & 0o777).toBe(0o644);
      expect(await readFile(other, "utf8")).toBe("synthetic");
    }
  });

  it("keeps no mirror for a server with no data folder", async () => {
    expect(await openHomeMirror({ repoDir: "/nowhere", cube })).toBeUndefined();
  });
});
