// What a developer changes from the Data health page: each change locks its buttons while it runs,
// says why it failed, and asks once more where it stops something.
import { expect, it } from "bun:test";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { HistoryLoad, LoadRun, OneRun, SettingsChanged } from "@dipper/core/browser";
import { ACME_LOADS, HEALTH_NOW } from "../../../../stories/sample-health.ts";
import { sampleHistory } from "../../../../stories/sample-history.ts";
import { sampleApi } from "../../../../stories/sample.ts";
import { ApiError } from "../../api.ts";
import { DataHealthPage } from "./data-health.tsx";
import { EmptyTable } from "./empty-table.tsx";
import { HistoryRunning } from "./history-run.tsx";
import { RunDetails } from "./run-details.tsx";
import { PageChatProvider, type ChatSelection } from "../../page-chat.ts";

const clock = { now: HEALTH_NOW, timezone: "America/New_York" };
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const click = (name: string): void => {
  fireEvent.click(button(name));
};
const problem = () => screen.queryByRole("alert")?.textContent;

/** A command that answers when told to, and what it was called with. */
function command<A extends readonly unknown[], T = undefined>() {
  const calls: A[] = [];
  let next = Promise.withResolvers<T>();
  const settle = async (end: () => void) =>
    act(async () => {
      end();
      next = Promise.withResolvers<T>();
      // Let everything waiting on the answer run before the test looks.
      await new Promise((done) => setTimeout(done, 0));
    });
  return {
    calls,
    call: async (...args: A) => {
      calls.push(args);
      return next.promise;
    },
    answer: async (value: T) => {
      const { resolve } = next;
      return settle(() => {
        resolve(value);
      });
    },
    fail: async (message: string) => {
      const { reject } = next;
      return settle(() => {
        reject(new ApiError(message));
      });
    },
  };
}

it("confirms the prepared project commit without starting a live build", async () => {
  const check = command<[string]>();
  const start = command<[string]>();
  const commit = "12ab".repeat(10);
  const loads = ACME_LOADS.loads
    .filter((load) => load.name === "dbt_build")
    .map((load) => ({ ...load, projectCommit: commit }));
  const api = sampleApi({
    listLoads: async () => Promise.resolve({ loads }),
    checkProject: check.call,
    startLoad: start.call,
  });
  render(<DataHealthPage api={api} now={HEALTH_NOW} runsLoads />);
  fireEvent.click(await screen.findByRole("button", { name: "Check the new setup" }));
  expect(screen.getByText(commit.slice(0, 12))).not.toBeNull();
  expect(check.calls).toHaveLength(0);
  click("Start check");
  expect(check.calls).toEqual([[commit]]);
  expect(start.calls).toHaveLength(0);
  await check.answer(undefined);
  expect(screen.getByText(/Checking the new setup/u)).not.toBeNull();
});

it("publishes only the confirmed project and its passing check, without repeating the check", async () => {
  const check = command<[string]>();
  const publish = command<[string, string], { buildProblem?: string }>();
  const commit = "12ab".repeat(10);
  const loads = ACME_LOADS.loads
    .filter((load) => load.name === "dbt_build")
    .map((load) => ({ ...load, projectCommit: commit, projectCheck: "reviewed-run" }));
  const api = sampleApi({
    listLoads: async () => Promise.resolve({ loads }),
    checkProject: check.call,
    publishProject: publish.call,
  });
  render(<DataHealthPage api={api} now={HEALTH_NOW} runsLoads />);
  fireEvent.click(await screen.findByRole("button", { name: "Publish the new setup" }));
  expect(screen.getByText(commit.slice(0, 12))).not.toBeNull();
  expect(publish.calls).toHaveLength(0);
  click("Publish and update");
  expect(publish.calls).toEqual([[commit, "reviewed-run"]]);
  expect(check.calls).toHaveLength(0);
  await publish.answer({ buildProblem: "Start Build models again." });
  expect(screen.getByText(/Start Build models again/u)).not.toBeNull();
});

it("closes at once on a first schedule, and the row says how it went", async () => {
  const add = command<[object], SettingsChanged>();
  const [load] = ACME_LOADS.loads;
  if (load === undefined) {
    throw new Error("missing load");
  }
  const target = { source: "klaviyo", connection: "main", cadences: ["hourly", "daily"] };
  const bare = { ...load, name: "klaviyo_load", title: "Klaviyo", schedules: [] };
  let loads = [{ ...bare, firstSchedule: target }];
  const api = sampleApi({
    listLoads: async () => Promise.resolve({ loads }),
    addSchedule: add.call,
  });
  render(<DataHealthPage api={api} now={HEALTH_NOW} runsLoads />);
  fireEvent.click(await screen.findByRole("button", { name: "Add schedule for Klaviyo" }));
  click("Add daily schedule");
  expect(screen.queryByText("Adding daily schedule…")).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Add daily schedule" })).toBeNull();
  await add.fail("Dagster is down.");
  expect(screen.queryByText("Dagster is down.")).not.toBeNull();

  click("Add schedule for Klaviyo");
  click("Add daily schedule");
  expect(screen.queryByText("Dagster is down.")).toBeNull();
  loads = [];
  await add.answer({ changed: [], next: "Its schedule is off until someone switches it on." });
  expect(screen.queryByText(/^Schedule added\. Its schedule is off/u)).not.toBeNull();
  expect(add.calls).toEqual([
    [{ source: "klaviyo", connection: "main", cadence: "daily" }],
    [{ source: "klaviyo", connection: "main", cadence: "daily" }],
  ]);
});

it("cancels a run after asking once more", async () => {
  const cancel = command<[string]>();
  let changed = 0;
  render(
    <RunDetails
      title="Shopify"
      run={{ id: "run-1", job: "shopify", status: "running", queuedAt: HEALTH_NOW.toISOString() }}
      clock={clock}
      actions={{
        getRun: async () => Promise.reject(new Error("Not read")),
        cancelRun: cancel.call,
        changed: () => {
          changed += 1;
        },
      }}
    />,
  );
  click("Cancel this run…");
  expect(screen.getByText("It stops where it is.")).toBeTruthy();
  click("Keep it");
  click("Cancel this run…");
  click("Cancel run");
  expect(button("Canceling…").disabled && button("Keep it").disabled).toBe(true);
  await cancel.fail("It already ended.");
  expect(problem()).toBe("It already ended.");
  expect(changed).toBe(0);
  // The reason stays when the person keeps the run.
  click("Keep it");
  expect(problem()).toBe("It already ended.");

  click("Cancel this run…");
  click("Cancel run");
  await cancel.answer(undefined);
  expect(cancel.calls).toEqual([["run-1"], ["run-1"]]);
  expect(changed).toBe(1);
  expect(button("Cancel run").disabled).toBe(false);
});

it("cancels a history load after saying what stays", () => {
  const [load] = ACME_LOADS.loads;
  if (load === undefined) {
    throw new Error("missing load");
  }
  const run: HistoryLoad = {
    id: "history-1",
    from: "2026-10-01",
    to: "2026-10-10",
    status: "running",
    startedAt: HEALTH_NOW.toISOString(),
    days: 10,
    loaded: 3,
    failed: 1,
    canceled: 0,
  };
  let canceled = 0;
  render(
    <HistoryRunning
      load={load}
      run={run}
      clock={clock}
      cancel={() => {
        canceled += 1;
      }}
    />,
  );
  click("Cancel this history load…");
  expect(
    screen.getByText("The 3 days loaded so far stay loaded. The other 6 won’t load."),
  ).toBeTruthy();
  click("Keep loading");
  expect(canceled).toBe(0);
  click("Cancel this history load…");
  click("Cancel history load");
  expect(canceled).toBe(1);
});

it("changes how often a load runs from its row, once the new cadence is confirmed", async () => {
  const samples = sampleApi();
  const applied: unknown[] = [];
  const api = sampleApi({
    ...samples,
    applySchedules: async (request, version) => {
      applied.push(request, version);
      return samples.applySchedules(request, version);
    },
  });
  render(<DataHealthPage api={api} runsLoads now={HEALTH_NOW} />);
  const often = { name: /^How often Shopify orders Keep up to date runs: Hourly/u };
  fireEvent.click(await screen.findByRole("button", often));
  fireEvent.click(await screen.findByRole("radio", { name: "Daily" }));
  expect(applied).toEqual([]);
  click("Run daily");
  const now = { name: /^How often Shopify orders Keep up to date runs: Daily/u };
  expect(await screen.findByRole("button", now)).toBeTruthy();
  expect(applied).toMatchObject([{ changes: [{ cadence: "daily" }] }, "sample"]);
});

/** Editable calendars support custom timing in chat. */
const timedLoads = () =>
  ACME_LOADS.loads.map((load) => ({
    ...load,
    schedules: load.schedules.map((row) => ({
      ...row,
      calendar: { cron: row.cron, zone: "America/New_York", value: {} },
    })),
  }));

it("opens Custom with a draft for the chosen schedule without sending or scheduling", async () => {
  const drafts: ChatSelection[] = [];
  const chat = {
    conversations: [],
    ask: () => {
      throw new Error("Must not send a message");
    },
    open: () => undefined,
    askAbout: (selection: ChatSelection) => drafts.push(selection),
  };
  const api = sampleApi({ listLoads: async () => Promise.resolve({ loads: timedLoads() }) });
  render(
    <PageChatProvider value={chat}>
      <DataHealthPage api={api} now={HEALTH_NOW} runsLoads />
    </PageChatProvider>,
  );
  await screen.findByRole("button", { name: "Custom schedule" });
  fireEvent.click(
    await screen.findByRole("button", { name: /^How often Shopify orders Keep up to date runs/u }),
  );
  click("Custom Opens chat");
  expect(drafts).toEqual([
    { draft: "Set a custom schedule for Shopify orders (Keep up to date): " },
  ]);
  expect(screen.queryByRole("radiogroup", { name: /^How often/u })).toBeNull();
  click("Custom schedule");
  expect(drafts[1]).toEqual({ draft: "Help me customize my load schedules: " });
});

it("keeps presets without a chat shortcut when chat is unavailable", async () => {
  const api = sampleApi({ listLoads: async () => Promise.resolve({ loads: timedLoads() }) });
  render(<DataHealthPage api={api} now={HEALTH_NOW} runsLoads />);
  fireEvent.click(
    await screen.findByRole("button", { name: /^How often Shopify orders Keep up to date runs/u }),
  );
  expect(screen.getByRole("radio", { name: "Daily" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Custom/u })).toBeNull();
});

it("confirms an emptied table from its failed load, with the rows named before the delete", async () => {
  const at = { source: "shopify_discounts", table: "discounts" };
  const seen = { id: "count-1", job: "source_table_empty", queuedAt: HEALTH_NOW.toISOString() };
  const preview = command<[object], { source: string; table: string; run: LoadRun }>();
  const apply = command<[object], { source: string; table: string; run: LoadRun }>();
  let read = 0;
  render(
    <RunDetails
      title="Shopify discounts"
      run={{ ...seen, id: "run-1", job: "shopify_discounts_load", status: "failed" }}
      clock={clock}
      actions={{
        getRun: async () =>
          Promise.resolve({
            ...seen,
            id: "run-1",
            status: "failed",
            reason: "Nothing pruned.",
            failure: { emptied: at },
          }),
        emptyTable: {
          preview: preview.call,
          apply: apply.call,
          status: async (id) => {
            read += 1;
            return Promise.resolve({
              ...at,
              run: { ...seen, id, status: "succeeded" },
              rows: { discounts: 1200, discounts__items: 34 },
              total: 1234,
            });
          },
        },
        changed: () => undefined,
      }}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Count the rows to delete" }));
  expect(preview.calls).toEqual([[at]]);
  await preview.fail("Dagster has no source_table_empty job.");
  expect(problem()).toBe("Dagster has no source_table_empty job.");
  click("Count the rows to delete");
  await preview.answer({ ...at, run: { id: "count-1", status: "queued" } });
  expect(
    await screen.findByText(/deletes 1,234 rows of discounts from shopify_discounts/u),
  ).toBeTruthy();
  expect(apply.calls).toEqual([]);
  click("Keep them");
  expect(screen.queryByRole("button", { name: "Delete rows" })).toBeNull();

  click("Count the rows to delete");
  await preview.answer({ ...at, run: { id: "count-2", status: "queued" } });
  fireEvent.click(await screen.findByRole("button", { name: "Delete rows" }));
  expect(apply.calls).toEqual([[{ ...at, preview: "count-2", rows: 1234 }]]);
  await apply.answer({ ...at, run: { id: "apply-1", status: "queued" } });
  expect(await screen.findByText(/Deleted 1,234 rows of discounts/u)).toBeTruthy();
  expect(read).toBeGreaterThan(2);
});

it("says nothing about the rows that the deletion's run doesn't show", async () => {
  const at = { source: "shopify_discounts", table: "discounts" };
  const seen = { job: "source_table_empty", queuedAt: HEALTH_NOW.toISOString() };
  const started = async (id: string) =>
    Promise.resolve({ ...at, run: { id, status: "queued" as const } });
  const deleting = async (status: () => Promise<Pick<OneRun, "status" | "reason">>) => {
    render(
      <EmptyTable
        at={at}
        changed={() => undefined}
        api={{
          preview: async () => started("count-1"),
          apply: async () => started("apply-1"),
          status: async (id) =>
            id === "count-1"
              ? { run: { ...seen, id, status: "succeeded" }, rows: { discounts: 2 }, total: 2 }
              : { run: { ...seen, id, ...(await status()) }, rows: {} },
        }}
      />,
    );
    click("Count the rows to delete");
    fireEvent.click(await screen.findByRole("button", { name: "Delete rows" }));
  };

  for (const status of ["canceled", "succeeded"] as const) {
    await deleting(async () => Promise.resolve({ status }));
    expect(await screen.findByText(/^Rows may have been deleted\./u)).toBeTruthy();
    cleanup();
  }

  const lost = { status: "failed", reason: "The worker stopped." } as const;
  await deleting(async () => Promise.resolve(lost));
  expect(await screen.findByText(/^The worker stopped\. Rows may have been/u)).toBeTruthy();
  cleanup();

  const refused = { status: "failed", reason: "It lists 1 row. Nothing was deleted." } as const;
  await deleting(async () => Promise.resolve(refused));
  expect(await screen.findByText(refused.reason)).toBeTruthy();
  cleanup();

  await deleting(async () => Promise.reject(new Error("Dagster is down.")));
  expect(await screen.findByText("Still checking the run…")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Count the rows to delete" })).toBeNull();
});

it("offers load, extension and trim controls but leaves copied history to chat and the CLI", async () => {
  const { loadHistory } = sampleHistory("gaps");
  const api = sampleApi({
    listLoads: async () => Promise.resolve(ACME_LOADS),
    loadHistory: async (load) => ({
      ...(await loadHistory(load)),
      canAdopt: true,
      canExtend: true,
      canTrim: true,
    }),
  });
  render(<DataHealthPage api={api} now={HEALTH_NOW} runsLoads />);
  fireEvent.click(await screen.findByRole("button", { name: "History of Shopify orders" }));
  await screen.findByRole("button", { name: "Extend history…" });
  expect(button("Preview trim")).toBeTruthy();
  expect(button("Load 38 days")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Record copied history" })).toBeNull();
});

/** Picks the day before the first one in Shopify orders' History dialog, and saves it. */
async function extendOrders() {
  const extend = command<[string, string]>();
  const { loadHistory } = sampleHistory("gaps");
  const api = sampleApi({
    listLoads: async () => Promise.resolve(ACME_LOADS),
    loadHistory: async (load) => ({ ...(await loadHistory(load)), canExtend: true }),
    extendHistory: extend.call,
  });
  render(<DataHealthPage api={api} now={HEALTH_NOW} runsLoads />);
  const openHistory = async () => {
    fireEvent.click(await screen.findByRole("button", { name: "History of Shopify orders" }));
    await screen.findByText(/^History starts/u);
  };
  await openHistory();
  click("Extend history…");
  click("Earlier start date");
  fireEvent.click(await screen.findByRole("button", { name: /December 31st, 2022/u }));
  click("Save start date");
  await waitFor(() => {
    expect(screen.queryByRole("button", { name: "Save start date" })).toBeNull();
  });
  return { extend, openHistory };
}

it("shows an earlier start date at once, and lets nothing start until Dagster has it", async () => {
  const { extend } = await extendOrders();
  expect(extend.calls).toEqual([["shopify_orders_dlt_load", "2022-12-31"]]);
  expect(screen.queryByText("History starts Dec 31, 2022")).not.toBeNull();
  expect(screen.queryByText(/Checking the new start date/u)).not.toBeNull();
  const start = screen.getByRole<HTMLButtonElement>("button", { name: /^Load 39 days$/u });
  expect(start.disabled).toBe(true);
  await extend.answer(undefined);
  await waitFor(() => {
    expect(screen.queryByText(/Checking the new start date/u)).toBeNull();
  });
  expect(button("Extend history…").disabled).toBe(false);
});

it("puts the old start date back when Dagster refuses it, and says why on the closed card", async () => {
  const { extend, openHistory } = await extendOrders();
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  await extend.fail("Dagster couldn’t verify it.");
  expect(screen.queryByText("Shopify orders: Dagster couldn’t verify it.")).not.toBeNull();
  await openHistory();
  expect(screen.queryByText("History starts Jan 1, 2023")).not.toBeNull();
  expect(screen.queryByText("Dagster couldn’t verify it.")).not.toBeNull();
});
