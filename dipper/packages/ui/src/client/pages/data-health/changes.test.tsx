// What a developer changes from the Data health page: each change locks its buttons while it runs,
// says why it failed, and asks once more where it stops something.
import { expect, it } from "bun:test";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { HistoryLoad, LoadRun, OneRun } from "@dipper/core/browser";
import { ACME_LOADS, HEALTH_NOW } from "../../../../stories/sample-health.ts";
import { sampleHistory } from "../../../../stories/sample-history.ts";
import { sampleApi } from "../../../../stories/sample.ts";
import { ApiError } from "../../api.ts";
import { DataHealthPage } from "./data-health.tsx";
import { EmptyTable } from "./empty-table.tsx";
import { FirstSchedule } from "./first-schedule.tsx";
import { HistoryRunning } from "./history-run.tsx";
import { useScheduleManager } from "./manage-schedules.tsx";
import { RunDetails } from "./run-details.tsx";
import { ScheduleForm } from "./schedule-form.tsx";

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

it("adds a first schedule, and stays open with the reason when it can't", async () => {
  const add = command<[object]>();
  const target = { source: "klaviyo", connection: "main", cadences: ["hourly", "daily"] };
  render(<FirstSchedule title="Klaviyo" target={target} add={add.call} />);
  click("Add schedule for Klaviyo");
  click("Add daily schedule");
  expect(button("Adding…").disabled).toBe(true);
  await add.fail("Dagster is down.");
  expect(problem()).toBe("Dagster is down.");

  click("Add daily schedule");
  expect(problem()).toBeUndefined();
  await add.answer(undefined);
  expect(add.calls).toEqual([
    [{ source: "klaviyo", connection: "main", cadence: "daily" }],
    [{ source: "klaviyo", connection: "main", cadence: "daily" }],
  ]);
  await waitFor(() => {
    expect(screen.queryByRole("button", { name: "Add daily schedule" })).toBeNull();
  });
  expect(button("Add schedule for Klaviyo").disabled).toBe(false);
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

it("reviews schedule changes before applying them, and Back clears why one failed", async () => {
  const loads = ACME_LOADS.loads.map((load) => ({
    ...load,
    schedules: load.schedules.map((row) => ({
      ...row,
      calendar: { cron: row.cron, zone: "America/New_York", value: {} },
    })),
  }));
  const plan = { version: "v1", changes: [] };
  const preview = command<[object], typeof plan>();
  const apply = command<[object, string], { changed: string[] }>();
  const said: string[] = [];
  const say = (text: string): void => {
    said.push(text);
  };
  const changes = {
    api: { previewSchedules: preview.call, applySchedules: apply.call },
    started: () => {
      say("started");
    },
  };
  function Manager() {
    const { button: opens, dialog } = useScheduleManager(loads, changes, say);
    return (
      <>
        {opens}
        {dialog}
      </>
    );
  }
  render(<Manager />);
  click("Manage schedules");
  click("Undo last change");
  expect(screen.getByText("Checking schedules…")).toBeTruthy();
  await preview.fail("There is nothing to undo.");
  expect(problem()).toBe("There is nothing to undo.");

  click("Undo last change");
  await preview.answer(plan);
  click("Apply changes");
  expect(screen.getByText("Verifying schedules…")).toBeTruthy();
  await apply.fail("The schedules changed.");
  expect(problem()).toBe("The schedules changed.");
  click("Back");
  expect(problem()).toBeUndefined();

  click("Undo last change");
  await preview.answer(plan);
  click("Apply changes");
  await apply.answer({ changed: [] });
  expect(apply.calls).toEqual([
    [{ undo: "latest" }, "v1"],
    [{ undo: "latest" }, "v1"],
  ]);
  expect(said).toEqual(["Schedule changes verified.", "started"]);
  expect(screen.queryByRole("dialog")).toBeNull();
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

it("blocks review while an audit has no enabled windows but permits an empty refresh", () => {
  const choice = {
    key: "orders",
    title: "Orders",
    load: "orders",
    location: "ingestion",
    schedule: "daily",
    audit: true,
    timing: { zone: "UTC", cron: "0 6 * * *", value: { rules: [{ start: "06:00" }] } },
    on: true,
    when: "Daily",
  };
  const form = (audit: boolean) => (
    <ScheduleForm
      selected={[{ ...choice, audit }]}
      loads={[]}
      review={() => undefined}
      close={() => undefined}
    />
  );
  const { rerender } = render(form(true));
  fireEvent.click(screen.getByRole("checkbox", { name: "Window 1" }));
  expect(button("Review changes").disabled).toBe(true);
  expect(screen.getByText(/keep at least one audit window enabled/i)).toBeDefined();
  click("Remove window 1");
  expect(button("Review changes").disabled).toBe(true);
  rerender(form(false));
  expect(button("Review changes").disabled).toBe(false);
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
  expect(screen.queryByText(/Dagster is checking the new start date/u)).not.toBeNull();
  const start = screen.getByRole<HTMLButtonElement>("button", { name: /^Load 39 days$/u });
  expect(start.disabled).toBe(true);
  await extend.answer(undefined);
  await waitFor(() => {
    expect(screen.queryByText(/Dagster is checking/u)).toBeNull();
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
