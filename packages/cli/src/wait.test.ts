import { fileURLToPath } from "node:url";
import { contextFor, readConfig, type Context } from "@dipper/core";
import { describe, expect, test, vi } from "bun:test";
import { allSucceeded, waitOnRuns, WAIT_EVERY_MS } from "./wait.ts";

type Runs = NonNullable<Context["runs"]>;
type Status = NonNullable<Awaited<ReturnType<Runs["get"]>>>["status"];

const env = {
  DIPPER_REPO: fileURLToPath(new URL("../../../fixtures/client", import.meta.url)),
  DIPPER_CUBE_URL: "http://127.0.0.1:1/cubejs-api/v1",
  DIPPER_CUBE_SECRET: "test",
};

const STARTED: { readonly input: unknown; readonly result: unknown } = {
  input: { load: "shopify_orders" },
  result: { run: { id: "r-1" } },
};

/** Waits on the run r-1, which Dagster reports with these statuses in turn. */
async function waitThrough(statuses: readonly Status[], call = STARTED) {
  const get = vi.fn<Runs["get"]>();
  for (const status of statuses) {
    get.mockResolvedValueOnce({
      id: "r-1",
      status,
      job: "shopify_orders",
      queuedAt: "2026-11-22T02:10:00.000Z",
    });
  }
  const active = vi.fn<Runs["active"]>().mockResolvedValue({ runs: [], atOnce: 1 });
  const runs: Runs = { active, get, history: vi.fn(), logs: vi.fn(), cancel: vi.fn() };
  const context = await contextFor(readConfig(env), "dev@acme.com", { name: "cli" });
  const pause = vi.fn<(ms: number) => Promise<void>>().mockResolvedValue();
  const said: string[] = [];
  const ended = await waitOnRuns(
    call,
    { ...context, runs },
    { pause, say: (text) => said.push(text) },
  );
  return { ended, pause, said, get };
}

describe("--wait", () => {
  test("reads the run until it ends, then says how it ended", async () => {
    const { ended, pause, said, get } = await waitThrough(["queued", "running", "succeeded"]);
    expect(get).toHaveBeenCalledTimes(3);
    expect(pause).toHaveBeenCalledTimes(2);
    expect(pause).toHaveBeenCalledWith(WAIT_EVERY_MS);
    expect(ended).toMatchObject([{ status: "succeeded" }]);
    expect(said.at(-1)).toMatch(/succeeded\.$/u);
    expect(allSucceeded(ended)).toBe(true);
  });

  test("fails a run that didn't succeed", async () => {
    const { ended } = await waitThrough(["failed"]);
    expect(allSucceeded(ended)).toBe(false);
  });

  test("says so when the command started nothing", async () => {
    const { ended, said, get } = await waitThrough([], {
      input: { load: "shopify_orders" },
      result: { alreadyLoaded: 3, runs: 0 },
    });
    expect(get).not.toHaveBeenCalled();
    expect(ended).toEqual([]);
    expect(said).toEqual(["The command started no run, so there is nothing to wait for."]);
  });
});
