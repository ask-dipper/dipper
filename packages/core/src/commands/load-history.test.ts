import { describe, expect, it, vi } from "vitest";
import type { HistoryLoad, LoadHistories, LoadHistory } from "../loads/history.ts";
import { runCommand } from "../registry.ts";
import { contextIn } from "./client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const RUNNING: HistoryLoad = {
  id: "abcdefgh",
  status: "running",
  from: "2026-01-01",
  to: "2026-03-31",
  days: 90,
  loaded: 14,
  failed: 0,
  canceled: 0,
  startedAt: "2026-11-20T09:00:00.000Z",
  startedBy: "omar@acme.com",
};
const HISTORY: LoadHistory = {
  load: "shop_orders_load",
  days: {
    first: "2026-01-01",
    last: "2026-11-20",
    perRun: 7,
    loaded: 230,
    missingDays: 94,
    missing: [{ from: "2026-01-01", to: "2026-04-04" }],
  },
  historyLoads: [RUNNING],
};

function histories() {
  return {
    read: vi.fn<LoadHistories["read"]>().mockResolvedValue(HISTORY),
    get: vi.fn<LoadHistories["get"]>().mockResolvedValue(RUNNING),
    start: vi
      .fn<LoadHistories["start"]>()
      .mockResolvedValue({ historyLoad: RUNNING, alreadyLoaded: 3, runs: 14 }),
    cancel: vi.fn<LoadHistories["cancel"]>().mockResolvedValue({ ...RUNNING, status: "canceling" }),
  };
}

const as = (email: string, loads: LoadHistories) => ({
  ...contextIn("/nowhere", email, CUBE),
  histories: loads,
});

const DEVELOPER = "omar@acme.com";
const NOT_DEVELOPERS = [
  "sam@acme.com",
  "li@acme.com",
  "ana@acme.com",
  "nia@acme.com",
  "maya@acme.com",
];

describe("load.history", () => {
  it("shows a load's days and history loads to a viewer", async () => {
    const loads = histories();
    await expect(
      runCommand("load.history", { load: "shop_orders_load" }, as("sam@acme.com", loads)),
    ).resolves.toEqual({ ok: true, result: HISTORY });
  });
  it("reads one history load by id when id is given", async () => {
    const loads = histories();
    await expect(
      runCommand(
        "load.history",
        { load: "shop_orders_load", id: "abcdefgh" },
        as("sam@acme.com", loads),
      ),
    ).resolves.toEqual({ ok: true, result: { load: "shop_orders_load", historyLoads: [RUNNING] } });
    expect(loads.get).toHaveBeenCalledWith("abcdefgh", undefined);
    expect(loads.read).not.toHaveBeenCalled();
  });
});

describe("load.history.start", () => {
  const input = { load: "shop_orders_load", from: "2026-01-01", to: "2026-03-31" };

  it("starts it for a developer, leaving loaded days out, tagged with who started it and where", async () => {
    const loads = histories();
    const context = as(DEVELOPER, loads);
    await expect(runCommand("load.history.start", input, context)).resolves.toEqual({
      ok: true,
      result: { historyLoad: RUNNING, alreadyLoaded: 3, runs: 14 },
    });
    expect(loads.start).toHaveBeenCalledWith(
      {
        ...input,
        reload: false,
        tags: { "dipper/started-by": DEVELOPER, "dipper/surface": context.surface.name },
      },
      undefined,
    );
  });

  it.each(NOT_DEVELOPERS)(
    "refuses anyone without the developer role, an admin included (%s), and starts nothing",
    async (email) => {
      const loads = histories();
      await expect(runCommand("load.history.start", input, as(email, loads))).resolves.toEqual({
        ok: false,
        error: {
          code: "forbidden",
          message: "load.history.start needs the developer role or higher.",
        },
      });
      expect(loads.start).not.toHaveBeenCalled();
    },
  );

  it("refuses a day that isn't written YYYY-MM-DD, and starts nothing", async () => {
    const loads = histories();
    await expect(
      runCommand("load.history.start", { ...input, from: "Jan 1" }, as(DEVELOPER, loads)),
    ).resolves.toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(loads.start).not.toHaveBeenCalled();
  });
});

describe("load.history.cancel", () => {
  it("stops a history load for a developer", async () => {
    const loads = histories();
    await expect(
      runCommand("load.history.cancel", { id: "abcdefgh" }, as(DEVELOPER, loads)),
    ).resolves.toEqual({ ok: true, result: { historyLoad: { ...RUNNING, status: "canceling" } } });
    expect(loads.cancel).toHaveBeenCalledWith("abcdefgh", undefined);
  });

  it.each(NOT_DEVELOPERS)("refuses anyone without the developer role (%s)", async (email) => {
    const loads = histories();
    await expect(
      runCommand("load.history.cancel", { id: "abcdefgh" }, as(email, loads)),
    ).resolves.toMatchObject({ ok: false, error: { code: "forbidden" } });
    expect(loads.cancel).not.toHaveBeenCalled();
  });
});

it("leaves starting and stopping a history load out of Claude and ChatGPT", async () => {
  const loads = histories();
  const mcp = { ...as(DEVELOPER, loads), surface: { name: "mcp", scope: "write" } as const };
  await expect(
    runCommand("load.history.start", { load: "shop_orders_load" }, mcp),
  ).resolves.toMatchObject({ ok: false, error: { code: "unknown_command" } });
  await expect(runCommand("load.history.cancel", { id: "abcdefgh" }, mcp)).resolves.toMatchObject({
    ok: false,
    error: { code: "unknown_command" },
  });
  await expect(
    runCommand("load.history", { load: "shop_orders_load" }, mcp),
  ).resolves.toMatchObject({ ok: true });
  expect(loads.start).not.toHaveBeenCalled();
});
