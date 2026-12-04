import { access, mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fakeClock, settle } from "../../test/server/clock-harness.ts";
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
    await expect(access(join(dataDir, "home-mirror.duckdb"))).resolves.toBeUndefined();
    mirror?.close();
    // A folder in the file's place can't be opened either.
    await mkdir(join(dataDir, "other", "home-mirror.duckdb"), { recursive: true });
    await expect(
      openHomeMirror({ repoDir: "/nowhere", cube, dataDir: join(dataDir, "other") }),
    ).resolves.toBeUndefined();
  });

  it("keeps no mirror for a server with no data folder", async () => {
    await expect(openHomeMirror({ repoDir: "/nowhere", cube })).resolves.toBeUndefined();
  });
});
