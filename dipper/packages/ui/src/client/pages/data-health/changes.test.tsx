// What a developer changes from the Data health page: each change locks its buttons while it runs,
// says why it failed, and asks once more where it stops something.
import { expect, it } from "bun:test";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { HistoryLoad } from "@dipper/core/browser";
import { ACME_LOADS, HEALTH_NOW } from "../../../../stories/sample-health.ts";
import { ApiError } from "../../api.ts";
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
