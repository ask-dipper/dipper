// The Data health page's History buttons and the dialog they open: a load's days, and loading the
// missing ones (concept/data-stack.md#history).
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "bun:test";
import { fakeTimers, restoreClock, currentClock } from "../../../../../../scripts/test/clock.ts";
import { pickChoice } from "../../../../test/client/pick-choice.ts";
import { ApiError, type Api } from "../../api.ts";
import { fakeApi, CALENDAR } from "../../../../test/client/fake-api.ts";
import { ACME_LOADS, HEALTH_NOW } from "../../../../stories/sample-health.ts";
import {
  RUNS_WITH_HISTORY,
  sampleHistory,
  type HistoryState,
} from "../../../../stories/sample-history.ts";
import { ACME_RUNS } from "../../../../stories/sample-runs.ts";
import { DataHealthPage } from "./data-health.tsx";

interface Drawn {
  readonly state?: HistoryState;
  readonly runsLoads?: boolean;
  readonly commands?: Partial<Api>;
}

function draw({ state = "never", runsLoads = true, commands = {} }: Drawn = {}) {
  const history = sampleHistory(state);
  const api = {
    loadHistory: vi.fn(history.loadHistory),
    startHistory: vi.fn(history.startHistory),
    cancelHistory: vi.fn(history.cancelHistory),
  };
  render(
    <DataHealthPage
      api={fakeApi({
        listLoads: async () => Promise.resolve(ACME_LOADS),
        calendar: async () => Promise.resolve(CALENDAR),
        runHistory: async () => Promise.resolve(ACME_RUNS),
        ...api,
        ...commands,
      })}
      runsLoads={runsLoads}
      now={HEALTH_NOW}
    />,
  );
  return api;
}

// The page keeps the range picked, which no test should hand the next.
afterEach(() => {
  window.localStorage.clear();
  restoreClock();
});

const loads = () => within(screen.getByRole("region", { name: "Loads" }));
const historyButton = async (load: string) =>
  loads().findByRole("button", { name: new RegExp(`^History of ${load}`, "u") });

/** Clicks a control, focusing it first as a browser does. */
function pick(control: HTMLElement) {
  control.focus();
  fireEvent.click(control);
}

/** Opens a load's History dialog and waits for its days. */
async function open(load = "Shopify orders") {
  fireEvent.click(await historyButton(load));
  const dialog = await screen.findByRole("dialog", { name: `${load} history` });
  await within(dialog).findByText("All days");
  return within(dialog);
}

test("gives History to the loads kept by day, and not to loads read whole or the build", async () => {
  const { loadHistory } = draw();
  await loads().findByRole("table");
  const named = loads()
    .getAllByRole("button", { name: /History/u })
    .map((button) => button.textContent);
  expect(named).toEqual(["History of Shopify orders", "History of Shopify sessions"]);
  expect(loads().getByTitle("shopify_products_dlt_load").closest("th")?.textContent).not.toContain(
    "history to trim",
  );
  // Nothing reads a load's history until the page shows one of its history loads running.
  expect(loadHistory).not.toHaveBeenCalled();
});

test("explains why a dated source cannot be trimmed in its History dialog", async () => {
  const sample = sampleHistory("never");
  const reason = "This Pipelines release has no date-cutoff rule for this source.";
  draw({
    commands: {
      loadHistory: async (load) => ({
        ...(await sample.loadHistory(load)),
        retainFrom: "2023-01-01",
        trimBlocked: reason,
      }),
    },
  });
  const dialog = await open();
  expect(dialog.getByText(reason)).toBeTruthy();
  expect(
    dialog.getByText(
      "Dates before Jan 1, 2023 are outside this load’s retention cutoff, not missing days.",
    ),
  ).toBeTruthy();
  expect(dialog.queryByRole("button", { name: "Preview trim" })).toBeNull();
});

test("keeps the prior trim receipt visible when new trims require an upgrade", async () => {
  const sample = sampleHistory("never");
  const run = {
    id: "prior-trim",
    status: "succeeded",
    job: "source_history_trim",
    queuedAt: "",
  } as const;
  draw({
    commands: {
      loadHistory: async (load) => ({
        ...(await sample.loadHistory(load)),
        trimRun: run,
        trimBlocked: "Upgrade Pipelines before trimming.",
      }),
      trimHistory: {
        preview: vi.fn(),
        apply: vi.fn(),
        check: vi.fn(),
        rebuild: vi.fn(),
        status: async () =>
          Promise.resolve({ run, receipt: run.id, appliedBy: "dev@example.com", rows: {} }),
      },
    },
  });
  const dialog = await open();
  expect(await dialog.findByText("Requested by dev@example.com")).toBeTruthy();
  expect(dialog.getByText("Upgrade Pipelines before trimming.")).toBeTruthy();
  expect(dialog.queryByRole("button", { name: "Preview trim" })).toBeNull();
});

test("distinguishes a pending cutoff from removed history and offers a fresh preview", async () => {
  const sample = sampleHistory("never");
  draw({
    commands: {
      loadHistory: async (load) => ({
        ...(await sample.loadHistory(load)),
        retainFrom: "2023-01-01",
        trimPending: true,
        canTrim: true,
      }),
    },
  });
  const dialog = await open();
  expect(dialog.getByText(/The trim before Jan 1, 2023 is not verified/u)).toBeTruthy();
  expect(dialog.queryByText(/Loads are paused/u)).toBeNull();
  expect(dialog.getByRole("button", { name: /^Load [0-9]/u })).toBeTruthy();
  expect(dialog.queryByText(/are outside this load’s retention cutoff/u)).toBeNull();
  expect(dialog.getByRole("button", { name: "Preview trim again" })).toBeTruthy();
});

test("shows someone who is not a Developer the retained history, but no way to trim it", async () => {
  const sample = sampleHistory("never");
  const trimHistory = {
    preview: vi.fn(),
    apply: vi.fn(),
    status: vi.fn(),
    check: vi.fn(),
    rebuild: vi.fn(),
  };
  draw({
    runsLoads: false,
    commands: {
      trimHistory,
      loadHistory: async (load) => ({
        ...(await sample.loadHistory(load)),
        retainFrom: "2023-01-01",
        canTrim: true,
        trimRun: { id: "trim", status: "succeeded", job: "source_history_trim", queuedAt: "" },
      }),
    },
  });
  const dialog = await open();
  expect(
    dialog.getByText(
      "Dates before Jan 1, 2023 are outside this load’s retention cutoff, not missing days.",
    ),
  ).toBeTruthy();
  expect(dialog.queryByText("Trim older data")).toBeNull();
  expect(dialog.queryByRole("button", { name: /trim/u })).toBeNull();
  // Every trim step is a Developer's command, so the dialog runs none of them.
  for (const step of Object.values(trimHistory)) {
    expect(step).not.toHaveBeenCalled();
  }
});

test("shows on the button how much of a history load under way has loaded", async () => {
  const { loadHistory } = draw({
    state: "running",
    commands: { runHistory: async () => Promise.resolve(RUNS_WITH_HISTORY) },
  });
  // The button shows before the page reads the history load's progress.
  await historyButton("Shopify orders");
  await waitFor(() => {
    const button = loads().getByRole("button", { name: /^History of Shopify orders/u });
    expect(button.textContent).toBe("History of Shopify orders, 32% loaded");
  });
  expect(loadHistory).toHaveBeenCalledExactlyOnceWith(
    "shopify_orders_dlt_load",
    expect.any(AbortSignal),
  );
});

test("with the dialog open on a history load under way, one reading each tick serves it and the button", async () => {
  fakeTimers();
  const pass = async (ms: number) =>
    act(async () => {
      await currentClock().tickAsync(ms);
    });
  const { loadHistory } = draw({
    state: "running",
    commands: { runHistory: async () => Promise.resolve(RUNS_WITH_HISTORY) },
  });
  await pass(0);
  const button = loads().getByRole("button", { name: /^History of Shopify orders/u });
  fireEvent.click(button);
  await pass(0);
  const dialog = within(screen.getByRole("dialog", { name: "Shopify orders history" }));
  expect(dialog.getAllByText(/loaded/u).length).toBeGreaterThan(0);
  loadHistory.mockClear();
  await pass(15_000);
  expect(loadHistory).toHaveBeenCalledExactlyOnceWith(
    "shopify_orders_dlt_load",
    expect.any(AbortSignal),
  );
  expect(button.textContent).toBe("History of Shopify orders, 32% loaded");
});

test("reads the load's days when the dialog opens, and says them in words", async () => {
  const { loadHistory } = draw({ state: "gaps" });
  const dialog = await open();
  expect(loadHistory).toHaveBeenCalledWith("shopify_orders_dlt_load", expect.any(AbortSignal));
  const facts = dialog.getAllByRole("definition").map((each) => each.textContent);
  expect(facts).toEqual([
    "Jan 1, 2023 to today · 1,418 days",
    "1,380 days",
    "Jan 1 – 29, 2023 · 29 daysMar 3 – 9, 2024 · 7 daysAug 14 – 15, 2025 · 2 days",
  ]);
  expect(
    dialog.getByRole("img", { name: /^Shopify orders days: 1,380 days loaded, 38 days not/u }),
  ).toBeDefined();
});

test("extends the earliest day without starting a backfill", async () => {
  const read = sampleHistory("gaps").loadHistory;
  const from = "2022-01-01";
  let first = "2023-01-01";
  const extendHistory = vi.fn(async () => {
    first = from;
    return Promise.resolve();
  });
  const { startHistory } = draw({
    commands: {
      extendHistory,
      loadHistory: async (load) => {
        const history = await read(load);
        if (history.days === undefined) {
          return history;
        }
        return { ...history, canExtend: true, days: { ...history.days, first } };
      },
    },
  });
  const dialog = await open();
  fireEvent.click(dialog.getByRole("button", { name: "Extend history…" }));
  const extend = within(screen.getByRole("dialog", { name: "Extend history" }));
  const save = extend.getByRole("button", { name: "Save start date" });
  expect(save).toHaveProperty("disabled", true);
  pick(extend.getByLabelText("Earlier start date"));
  pickChoice(await screen.findByRole("combobox", { name: "Choose the Month" }), "Jan");
  fireEvent.click(await screen.findByRole("button", { name: /January 1st, 2022/u }));
  fireEvent.click(save);
  await screen.findByText(/Every day this load keeps, from Jan 1, 2022/);
  expect(extendHistory).toHaveBeenCalledWith("shopify_orders_dlt_load", from);
  expect(startHistory).not.toHaveBeenCalled();
});

test("lets a developer pick days and start, then shows the history load under way", async () => {
  const { startHistory } = draw();
  const dialog = await open();
  expect(dialog.getByText("Loads 1,298 days in about 186 runs, 7 days per run.")).toBeDefined();
  const from = dialog.getByRole("button", { name: /^From:/u });
  pick(from);
  fireEvent.click(await screen.findByRole("button", { name: /January 2nd, 2023/u }));
  // The calendar closes, and gives focus back to its pill, before the next click.
  await waitFor(() => {
    expect(document.activeElement).toBe(from);
  });
  // To opens on its day, today, so it goes back to January 2023 first. Each control takes focus
  // as a click in a browser gives it, or the dialog takes focus back and the calendar closes.
  pick(dialog.getByRole("button", { name: /^To:/u }));
  const year = await screen.findByRole("combobox", { name: "Choose the Year" });
  expect(document.body.querySelector("select")).toBeNull();
  pickChoice(year, "2023");
  pickChoice(screen.getByRole("combobox", { name: "Choose the Month" }), "Jan");
  fireEvent.click(await screen.findByRole("button", { name: /January 15th, 2023/u }));
  fireEvent.click(dialog.getByRole("checkbox", { name: "Load again days already loaded" }));
  expect(dialog.getByText("Loads 14 days in about 2 runs, 7 days per run.")).toBeDefined();
  fireEvent.click(dialog.getByRole("button", { name: "Load 14 days" }));
  expect(startHistory).toHaveBeenCalledWith({
    load: "shopify_orders_dlt_load",
    from: "2023-01-02",
    to: "2023-01-15",
    reload: true,
  });
  expect(await dialog.findByText("Loading Jan 2 – 15, 2023")).toBeDefined();
  expect(dialog.getByRole("status").textContent).toBe(
    "Started. Dagster makes 2 runs, and each waits its turn.",
  );
  expect(dialog.getByRole("progressbar", { name: "Days loaded" })).toBeDefined();
});

test("cancels the history load under way by its id, once asked twice", async () => {
  const { cancelHistory } = draw({ state: "running" });
  const dialog = await open();
  fireEvent.click(dialog.getByRole("button", { name: "Cancel this history load…" }));
  fireEvent.click(dialog.getByRole("button", { name: "Cancel history load" }));
  expect(cancelHistory).toHaveBeenCalledWith("kvjtclec");
  expect(await dialog.findByText("Canceling. Days loaded so far stay loaded.")).toBeDefined();
});

test("lets a Developer cancel a history load while a trim is pending", async () => {
  const sample = sampleHistory("running");
  const { cancelHistory } = draw({
    state: "running",
    commands: {
      loadHistory: async (load) => ({
        ...(await sample.loadHistory(load)),
        retainFrom: "2023-01-01",
        trimPending: true,
      }),
    },
  });
  const dialog = await open();
  fireEvent.click(dialog.getByRole("button", { name: "Cancel this history load…" }));
  fireEvent.click(dialog.getByRole("button", { name: "Cancel history load" }));
  expect(cancelHistory).toHaveBeenCalledWith("kvjtclec");
});

test("shows someone who isn't a developer the days and progress, with no form or Cancel", async () => {
  draw({ state: "running", runsLoads: false });
  const dialog = await open();
  expect(dialog.getByText("Loading Jan 1, 2023 – Jul 21, 2026")).toBeDefined();
  const progress = dialog.getByRole("progressbar", { name: "Days loaded" });
  expect([progress.getAttribute("aria-valuenow"), progress.getAttribute("aria-valuemax")]).toEqual([
    "420",
    "1298",
  ]);
  const buttons = dialog.getAllByRole("button").map((button) => button.textContent);
  expect(buttons).toEqual(["Close", "Close"]);
});

test("shows a refused start in the dialog, such as another history load running", async () => {
  const conflict = new ApiError("shopify_orders_dlt_load is loading history: kvjtclec.", {
    code: "conflict",
  });
  draw({ commands: { startHistory: async () => Promise.reject(conflict) } });
  const dialog = await open();
  fireEvent.click(dialog.getByRole("button", { name: "Load 1,298 days" }));
  expect((await dialog.findByRole("alert")).textContent).toBe(
    "shopify_orders_dlt_load is loading history: kvjtclec.",
  );
});

test("says how the last history load failed, and offers its days again", async () => {
  draw({ state: "failed" });
  const dialog = await open();
  expect(
    dialog.getByText(/14 days failed: Mar 3 – 9, 2024 and Aug 10 – 16, 2025\./u),
  ).toBeDefined();
  expect(dialog.getByRole("button", { name: "Load 14 days" })).toBeDefined();
});
