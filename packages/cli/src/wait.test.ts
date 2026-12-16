import { fileURLToPath } from "node:url";
import { contextFor, readConfig, type Context } from "@dipper/core";
import { describe, expect, test, vi } from "bun:test";
import { listedSource } from "../../../scripts/test/source-load.ts";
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

  test("waits while a history load is canceling and reports the canceled load", async () => {
    const load = "shopify_orders";
    const historyLoad = {
      id: "h-1",
      from: "2026-01-01",
      to: "2026-01-03",
      startedAt: "2026-11-22T02:10:00.000Z",
      days: 3,
      loaded: 1,
      failed: 0,
      canceled: 0,
    };
    const canceled = { ...historyLoad, status: "canceled", canceled: 2 } as const;
    const get = vi
      .fn<NonNullable<Context["histories"]>["get"]>()
      .mockResolvedValueOnce({ ...historyLoad, status: "canceling" })
      .mockResolvedValue(canceled);
    const histories = { get, read: vi.fn(), start: vi.fn(), cancel: vi.fn() };
    const context = await contextFor(readConfig(env), "dev@acme.com", { name: "cli" });
    const pause = vi.fn<() => Promise<void>>().mockResolvedValue();
    const ended = await waitOnRuns(
      { input: { load }, result: { historyLoad: { id: historyLoad.id } } },
      { ...context, histories, loads: listedSource(load) },
      { pause, say: vi.fn() },
    );
    expect(get).toHaveBeenCalledTimes(2);
    expect(pause).toHaveBeenCalledTimes(1);
    expect(ended).toEqual([
      {
        status: "canceled",
        line: "History load of Shopify Orders was canceled.",
        run: canceled,
      },
    ]);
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
