import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "bun:test";
import { eventually } from "../../../../../../scripts/test/eventually.ts";
import { fakeTimers, restoreClock, currentClock } from "../../../../../../scripts/test/clock.ts";
import type { Api } from "../../api.ts";
import { failing, fakeApi, never, CALENDAR } from "../../../../test/client/fake-api.ts";
import { ACME_LOADS, HEALTH_NOW, sampleLoads } from "../../../../stories/sample-health.ts";
import { getSampleRun } from "../../../../stories/sample-runs.ts";
import { DataHealthPage } from "./data-health.tsx";
import { agoInWords } from "./updated.tsx";

function acme(commands: Partial<Api> = {}): Api {
  return fakeApi({
    ...sampleLoads(),
    listKeptDrafts: async () => Promise.resolve([]),
    calendar: async () => Promise.resolve(CALENDAR),
    ...commands,
  });
}

const draw = (commands: Partial<Api> = {}, runsLoads = false) =>
  render(<DataHealthPage api={acme(commands)} runsLoads={runsLoads} now={HEALTH_NOW} />);
const loads = () => within(screen.getByRole("region", { name: "Loads" }));
const cells = (row: HTMLElement) =>
  within(row)
    .getAllByRole("cell")
    .map((cell) => cell.textContent);
/** Every row's cells but the load's own, which spans its rows. */
const table = async () => (await loads().findAllByRole("row")).slice(1).map(cells);

beforeEach(() => {
  document.title = "Dipper";
});
afterEach(() => {
  restoreClock();
});

/** Lets the page's timers run for a while, and what they start settle. */
const pass = async (ms: number) =>
  act(async () => {
    await currentClock().tickAsync(ms);
  });

test("titles the page and says what it shows", async () => {
  draw();
  expect(screen.getByRole("heading", { level: 1, name: "Data health" })).toBeDefined();
  await loads().findByRole("table");
  expect(document.title).toBe("Data health · Dipper");
});

test("lists a row for each schedule that starts a source, with Build models in a strip above", async () => {
  draw();
  expect(await table()).toEqual([
    ["Off", "Not run yet", "–", "–", "–"],
    ["", "", "", "", ""],
    ["HourlyKeep up to date", "9:07 AM", "10:07 AM", "39s", "41s"],
    ["OffNightly catch-up", "Nov 16, 1:43 AM", "–", "2m 10s", "2m 8s"],
    ["On", "1:30 AMFailed", "Nov 19, 1:30 AM", "12s", "14s"],
    ["Not scheduled", "Running", "–", "–", "–"],
  ]);
  expect(loads().getByText("Build models")).toBeDefined();
  expect(loads().getByText("After loads")).toBeDefined();
  expect(loads().getByText("9:08 AM")).toBeDefined();
  expect(loads().getByText("54s")).toBeDefined();
  expect(loads().getByText("9:07 AM").getAttribute("datetime")).toBe("2026-11-18T14:07:41.000Z");
});

test("shows Build models alone above the sources table, whatever other jobs the server sends", async () => {
  // A server older than this page may still list maintenance jobs: none may show or be startable.
  const job = (name: string, title: string) => ({
    name,
    title,
    location: "ops",
    about: `${title} does maintenance.`,
    settings: [],
    schedules: [],
  });
  const extra = [
    job("bigquery_estimate", "BigQuery Estimate"),
    job("lake_move", "Lake Move"),
    job("lake_rollback", "Lake Rollback"),
    job("a_job_pipelines_adds_later", "Future Job"),
  ];
  const listLoads = async () => Promise.resolve({ loads: [...extra, ...ACME_LOADS.loads] });
  draw({ listLoads }, true);
  const region = await screen.findByRole("region", { name: "Loads" });
  const sources = await within(region).findByRole("table");
  const outside = (all: HTMLElement[]) => all.filter((each) => !sources.contains(each));
  expect(
    outside(within(region).getAllByRole("button")).map(
      (button) => button.getAttribute("aria-label") ?? button.textContent,
    ),
  ).toEqual(["Run Build models now"]);
  for (const { title } of extra) {
    expect(within(region).queryByText(title)).toBeNull();
    expect(within(region).queryByText(`${title} does maintenance.`)).toBeNull();
    expect(within(region).queryByRole("button", { name: `Run ${title} now` })).toBeNull();
  }
});

test("names each source once, beside all its rows, with what it does", async () => {
  draw();
  await loads().findByRole("table");
  const names = loads()
    .getAllByRole("rowheader")
    .map((cell) => [cell.textContent, cell.getAttribute("rowspan")]);
  expect(names).toEqual([
    ["Klaviyo Load every profile, list, and campaign.", "1"],
    ["Shopify 3 loads", null],
    ["OrdersHistory of Shopify ordersKeep raw orders current.", "2"],
    ["ProductsLoad the catalog as it is now.", "1"],
    [
      "SessionsHistory of Shopify sessionsRefresh yesterday, today, and the oldest missing day.",
      "1",
    ],
  ]);
  expect(loads().getByText("Orders").getAttribute("title")).toBe("shopify_orders_dlt_load");
});

/** The sample loads with nothing failed, so the Shopify group starts closed. */
const NONE_FAILED = {
  loads: ACME_LOADS.loads.map((load) =>
    load.lastRun?.status === "failed"
      ? {
          ...load,
          lastRun: { ...load.lastRun, status: "succeeded" as const },
          schedules: load.schedules.map((schedule) => {
            const { lastRun: _failed, ...rest } = schedule;
            return rest;
          }),
        }
      : load,
  ),
};

test("closes a connector's group where none of its loads failed, and opens it from its row", async () => {
  fakeTimers();
  draw({ listLoads: async () => Promise.resolve(NONE_FAILED) });
  await pass(0);
  const group = loads().getByRole("button", { name: /^Shopify/u });
  expect(group.getAttribute("aria-expanded")).toBe("false");
  expect(loads().getByText("2 of 3 on")).toBeDefined();
  expect(loads().queryByText("Orders")).toBeNull();
  fireEvent.click(group);
  expect(group.getAttribute("aria-expanded")).toBe("true");
  expect(loads().queryByText("2 of 3 on")).toBeNull();
  expect(loads().getByText("Orders")).toBeDefined();
  // A newer reading of the loads leaves the group as the person left it.
  await pass(15_000);
  expect(loads().getByText("Orders")).toBeDefined();
  fireEvent.click(loads().getByRole("button", { name: /^Shopify/u }));
  expect(loads().queryByText("Orders")).toBeNull();
});

test.each(["Weekly audit", "Daily audit"])(
  "names a failed %s even after a refresh succeeds",
  async (failed) => {
    const getRun = vi.fn(getSampleRun);
    const success = { id: "r-ok", status: "succeeded" as const, endedAt: "2026-11-15T06:15:00Z" };
    const schedules = (["refresh", "daily_audit", "weekly_audit"] as const).map((role, i) => {
      const title = ["Refresh", "Daily audit", "Weekly audit"][i] ?? role;
      return {
        name: role,
        role,
        title,
        when: "Daily",
        cron: "0 6 * * *",
        on: true,
        lastRun:
          title === failed
            ? { id: "r-2", status: "failed" as const, endedAt: "2026-11-15T03:00:00Z" }
            : success,
      };
    });
    const jobs = NONE_FAILED.loads.map((load) =>
      load.title === "Shopify orders" ? { ...load, lastRun: success, schedules } : load,
    );
    draw({ listLoads: async () => Promise.resolve({ loads: jobs }), getRun });
    const group = await loads().findByRole("button", { name: /^Shopify/u });
    expect(group.getAttribute("aria-expanded")).toBe("true");
    expect(loads().getByRole("row", { name: new RegExp(`${failed}.*Failed`, "u") })).toBeDefined();
    fireEvent.pointerEnter(loads().getByRole("button", { name: /Failed/u }), {
      pointerType: "mouse",
    });
    await eventually(() => {
      expect(getRun).toHaveBeenCalledWith("r-2");
    });
    fireEvent.click(group);
    expect(loads().getByText(`Orders · ${failed} failed`)).toBeDefined();
    expect(loads().queryByText("Orders failed")).toBeNull();
  },
);

test("marks a load from Pipelines' library, and a group, once", async () => {
  draw();
  await loads().findByRole("table");
  const marks = loads()
    .getAllByRole("img", { name: /^From Dipper’s library/u })
    .map((mark) => mark.closest("th")?.textContent);
  expect(marks).toEqual(["Klaviyo Load every profile, list, and campaign.", "Shopify 3 loads"]);
});

test("says why a load's last run failed to anyone who points at it", async () => {
  const getRun = vi.fn(getSampleRun);
  draw({ getRun });
  const failed = await loads().findByRole("button", { name: /Failed/u });
  expect(getRun).not.toHaveBeenCalled();
  fireEvent.pointerEnter(failed, { pointerType: "mouse" });
  expect(
    await screen.findByText("Shopify answered 429 Too Many Requests three times in a row."),
  ).toBeDefined();
  expect(getRun).toHaveBeenCalledWith("r-2");
});

test("shows no Freshness or Schedules card", async () => {
  draw();
  await loads().findByRole("table");
  expect(screen.queryByRole("region", { name: "Freshness" })).toBeNull();
  expect(screen.queryByRole("region", { name: "Schedules" })).toBeNull();
});

test("gives no choices and no Run now to someone who may not change schedules", async () => {
  draw();
  await loads().findByRole("table");
  // Only the group, which opens and closes, the History buttons, which open a load's days to read,
  // and the failed run, which says why.
  const buttons = loads()
    .getAllByRole("button")
    .map((button) => button.textContent);
  expect(buttons).toEqual([
    "Shopify 3 loads",
    "History of Shopify orders",
    "1:30 AMFailed",
    "History of Shopify sessions",
  ]);
});

const ORDERS = "How often Shopify orders Keep up to date runs";
const KLAVIYO = "How often Klaviyo Keep up to date runs";

/** The button that opens a schedule's choices, which says how often it runs now. */
const often = async (group: string) =>
  loads().findByRole("button", { name: new RegExp(`^${group}: `, "u") });

/** One of a schedule's choices, opening them first. */
const choice = async (group: string, name: string) => {
  if (screen.queryByRole("radiogroup", { name: group }) === null) {
    fireEvent.click(await often(group));
  }
  return within(await screen.findByRole("radiogroup", { name: group })).getByRole("radio", {
    name,
  });
};

test("lets a developer switch a schedule off, and shows the load as Dagster now has it", async () => {
  const [, orders] = ACME_LOADS.loads;
  if (orders === undefined) {
    throw new Error("The sample has no orders load.");
  }
  const { nextRunAt: _next, ...unscheduled } = orders;
  const after = {
    ...unscheduled,
    schedules: orders.schedules.map(({ nextRunAt: _at, ...each }) => ({ ...each, on: false })),
  };
  const switchSchedule = vi.fn(async () => Promise.resolve(after));
  draw({ switchSchedule }, true);
  const hourly = await choice(ORDERS, "Hourly");
  expect(hourly.getAttribute("aria-checked")).toBe("true");
  expect(screen.getByText(/queued and running work continues/iu)).toBeDefined();
  fireEvent.click(await choice(ORDERS, "Off"));
  expect(switchSchedule).toHaveBeenCalledWith(
    "shopify_orders_dlt_load",
    "shopify_orders_refresh_schedule",
    false,
  );
  await eventually(async () => {
    expect((await often(ORDERS)).getAttribute("aria-label")).toBe(`${ORDERS}: Off`);
  });
  expect(screen.queryByRole("radiogroup")).toBeNull();
  const ordersRow = loads().getByText("Orders").closest("tr");
  expect(ordersRow === null ? [] : cells(ordersRow)[2]).toBe("–");
});

test("switches a schedule Pipelines times itself on with On", async () => {
  const sample = sampleLoads();
  const switchSchedule = vi.fn(sample.switchSchedule);
  draw({ ...sample, switchSchedule }, true);
  fireEvent.click(await choice("How often Shopify orders Nightly catch-up runs", "On"));
  expect(switchSchedule).toHaveBeenCalledWith(
    "shopify_orders_dlt_load",
    "shopify_orders_lookback_schedule",
    true,
  );
});

test("says why a schedule didn't switch, and leaves it as it was", async () => {
  draw(
    { switchSchedule: failing("Can't reach Dagster at http://127.0.0.1:3000.", "upstream") },
    true,
  );
  fireEvent.click(await choice(KLAVIYO, "Daily"));
  expect(await loads().findByRole("alert")).toBeDefined();
  expect(loads().getByText("Can't reach Dagster at http://127.0.0.1:3000.")).toBeDefined();
  expect((await often(KLAVIYO)).getAttribute("aria-label")).toBe(`${KLAVIYO}: Off`);
});

test("lets a developer change how often a schedule runs, once they confirm it", async () => {
  const sample = sampleLoads();
  const setCadence = vi.fn(sample.setCadence);
  const switchSchedule = vi.fn(sample.switchSchedule);
  draw({ ...sample, setCadence, switchSchedule }, true);
  fireEvent.click(await choice(ORDERS, "Daily"));
  expect(setCadence).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Run daily" }));
  expect(setCadence).toHaveBeenCalledWith(
    "shopify_orders_dlt_load",
    "shopify_orders_refresh_schedule",
    "daily",
  );
  await eventually(async () => {
    expect((await often(ORDERS)).getAttribute("aria-label")).toBe(`${ORDERS}: Daily`);
  });
  expect(switchSchedule).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Run daily" })).toBeNull();
});

test("switches a schedule on at the new cadence picked while it was off", async () => {
  const sample = sampleLoads();
  const setCadence = vi.fn(sample.setCadence);
  const switchSchedule = vi.fn(sample.switchSchedule);
  draw({ ...sample, setCadence, switchSchedule }, true);
  fireEvent.click(await choice(KLAVIYO, "Weekly"));
  fireEvent.click(screen.getByRole("button", { name: "Run weekly" }));
  await eventually(() => {
    expect(switchSchedule).toHaveBeenCalledWith("klaviyo_load", "klaviyo_refresh_schedule", true);
  });
  expect(setCadence).toHaveBeenCalledWith("klaviyo_load", "klaviyo_refresh_schedule", "weekly");
  expect(await loads().findByRole("button", { name: `${KLAVIYO}: Weekly` })).toBeDefined();
});

test("shows the pending cadence only on the submitted schedule until the server responds", async () => {
  const sample = sampleLoads();
  const saved = Promise.withResolvers<undefined>();
  const setCadence: Api["setCadence"] = async (...args) => {
    await saved.promise;
    return sample.setCadence(...args);
  };
  draw({ ...sample, setCadence }, true);
  fireEvent.click(await choice(ORDERS, "Daily"));
  fireEvent.click(screen.getByRole("button", { name: "Run daily" }));
  expect(screen.queryByRole("radiogroup")).toBeNull();
  const button = loads().getByRole("button", { name: `${ORDERS}: Daily` });
  expect(button.getAttribute("aria-disabled")).toBe("true");
  button.focus();
  expect(document.activeElement).toBe(button);
  fireEvent.click(button);
  expect(screen.queryByRole("radiogroup")).toBeNull();
  expect(button.getAttribute("aria-busy")).toBe("true");
  expect((await often(KLAVIYO)).getAttribute("aria-disabled")).toBe("false");
  saved.resolve(undefined);
  await eventually(() => {
    expect(
      loads()
        .getByRole("button", { name: `${ORDERS}: Daily` })
        .getAttribute("aria-disabled"),
    ).toBe("false");
  });
});

test("checks a timed out switch before undoing it", async () => {
  const sample = sampleLoads();
  const listLoads = vi.fn(sample.listLoads);
  const switchSchedule: Api["switchSchedule"] = async (...args) => {
    await sample.switchSchedule(...args);
    throw new Error("Timed out");
  };
  draw({ ...sample, listLoads, switchSchedule }, true);
  fireEvent.click(await choice(KLAVIYO, "Daily"));
  await eventually(() => {
    expect(listLoads).toHaveBeenCalledTimes(2);
    expect(
      loads()
        .getByRole("button", { name: `${KLAVIYO}: Daily` })
        .getAttribute("aria-disabled"),
    ).toBe("false");
  });
  expect(loads().queryByRole("alert")).toBeNull();
});

test("waits for Dagster even if the new frequency is already in the settings", async () => {
  const sample = sampleLoads();
  const before = await sample.listLoads();
  const setCadence = vi
    .fn(sample.setCadence)
    .mockImplementationOnce(failing("Reload timed out.", "upstream"));
  const switchSchedule = vi.fn(sample.switchSchedule);
  const stale = {
    loads: before.loads.map((load) => ({
      ...load,
      schedules: load.schedules.map((s) =>
        s.name === "klaviyo_refresh_schedule" && s.cadence !== undefined
          ? { ...s, cadence: { ...s.cadence, current: "weekly" } }
          : s,
      ),
    })),
  };
  const listLoads = vi
    .fn(sample.listLoads)
    .mockResolvedValueOnce(before)
    .mockResolvedValueOnce(stale);
  draw({ listLoads, setCadence, switchSchedule }, true);
  fireEvent.click(await choice(KLAVIYO, "Weekly"));
  fireEvent.click(screen.getByRole("button", { name: "Run weekly" }));
  expect(await loads().findByText("Reload timed out.")).toBeDefined();
  expect(switchSchedule).not.toHaveBeenCalled();
  fireEvent.click(loads().getByRole("button", { name: "Retry" }));
  await eventually(() => {
    expect(switchSchedule).toHaveBeenCalledTimes(1);
  });
  expect(setCadence).toHaveBeenCalledTimes(2);
});

test("never enables a custom clock that looks like a rejected preset", async () => {
  const sample = sampleLoads();
  const before = await sample.listLoads();
  const changed = structuredClone(before);
  const schedule = changed.loads.find((load) => load.name === "klaviyo_load")?.schedules[0];
  if (!schedule?.cadence) {
    throw new Error("Missing test cadence");
  }
  schedule.cadence.current = "weekly";
  schedule.cron = "0 8 * * 0";
  schedule.calendar = {
    cron: schedule.cron,
    zone: "UTC",
    value: { rules: [{ start: "08:00", weekdays: [7] }] },
  };
  const listLoads = vi
    .fn(sample.listLoads)
    .mockResolvedValueOnce(before)
    .mockResolvedValueOnce(changed);
  const switchSchedule = vi.fn(sample.switchSchedule);
  draw(
    { listLoads, setCadence: failing("Custom timing is active.", "invalid_input"), switchSchedule },
    true,
  );
  fireEvent.click(await choice(KLAVIYO, "Weekly"));
  fireEvent.click(screen.getByRole("button", { name: "Run weekly" }));
  expect(await loads().findByText("Custom timing is active.")).toBeDefined();
  expect(switchSchedule).not.toHaveBeenCalled();
});

test("keeps an off schedule off when its new cadence fails", async () => {
  const sample = sampleLoads();
  const switchSchedule = vi.fn(sample.switchSchedule);
  draw(
    { ...sample, setCadence: failing("Could not change cadence.", "upstream"), switchSchedule },
    true,
  );
  fireEvent.click(await choice(KLAVIYO, "Weekly"));
  fireEvent.click(screen.getByRole("button", { name: "Run weekly" }));
  expect((await loads().findByRole("alert")).textContent).toBe("Could not change cadence.");
  expect(loads().getByRole("button", { name: `${KLAVIYO}: Off` })).toBeDefined();
  expect(switchSchedule).not.toHaveBeenCalled();
});

test("reports an enable failure after changing the cadence of an off schedule", async () => {
  const sample = sampleLoads();
  const switchSchedule = vi
    .fn(sample.switchSchedule)
    .mockImplementationOnce(failing("Could not enable.", "upstream"));
  const setCadence = vi.fn(sample.setCadence);
  draw({ ...sample, switchSchedule, setCadence }, true);
  fireEvent.click(await choice(KLAVIYO, "Weekly"));
  fireEvent.click(screen.getByRole("button", { name: "Run weekly" }));
  expect((await loads().findByRole("alert")).textContent).toBe("Could not enable.");
  expect(await loads().findByRole("button", { name: `${KLAVIYO}: Off` })).toBeDefined();
  fireEvent.click(loads().getByRole("button", { name: "Retry" }));
  await eventually(() => {
    expect(switchSchedule).toHaveBeenCalledTimes(2);
  });
  expect(setCadence).toHaveBeenCalledTimes(1);
  expect(await loads().findByRole("button", { name: `${KLAVIYO}: Weekly` })).toBeDefined();
});

test("puts a picked cadence back on Cancel", async () => {
  const sample = sampleLoads();
  const setCadence = vi.fn(sample.setCadence);
  draw({ ...sample, setCadence }, true);
  fireEvent.click(await choice(ORDERS, "Weekly"));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("button", { name: "Run weekly" })).toBeNull();
  expect(setCadence).not.toHaveBeenCalled();
  expect((await often(ORDERS)).getAttribute("aria-label")).toBe(`${ORDERS}: Hourly`);
});

test("says why a cadence didn't change", async () => {
  const reason =
    "Dagster couldn't load shopify_orders_dlt_load at daily, so Dipper put back hourly. Dagster said: ValueError";
  draw({ setCadence: failing(reason, "upstream") }, true);
  fireEvent.click(await choice(ORDERS, "Daily"));
  fireEvent.click(screen.getByRole("button", { name: "Run daily" }));
  expect(await loads().findByText(reason)).toBeDefined();
  expect((await often(ORDERS)).getAttribute("aria-label")).toBe(`${ORDERS}: Hourly`);
});

test("starts the run of the row a developer presses Run now on, then reads the loads again", async () => {
  const startLoad = vi.fn(async () => Promise.resolve());
  const listLoads = vi.fn(async () => Promise.resolve(ACME_LOADS));
  draw({ startLoad, listLoads }, true);
  fireEvent.click(
    await loads().findByRole("button", { name: "Run Shopify orders Nightly catch-up now" }),
  );
  expect(startLoad).toHaveBeenCalledWith(
    "shopify_orders_dlt_load",
    "shopify_orders_lookback_schedule",
  );
  await eventually(() => {
    expect(listLoads).toHaveBeenCalledTimes(2);
  });
});

test("starts a load with no schedule as itself", async () => {
  const startLoad = vi.fn(async () => Promise.resolve());
  draw({ startLoad }, true);
  fireEvent.click(await loads().findByRole("button", { name: "Run Build models now" }));
  expect(startLoad).toHaveBeenCalledWith("dbt_build", undefined);
});

test("offers no second run while a row's run is queued or running", async () => {
  draw({}, true);
  const running = await loads().findByRole("button", { name: "Run Shopify sessions now" });
  expect(running.hasAttribute("disabled")).toBe(true);
});

test("says why a run didn't start", async () => {
  draw({ startLoad: failing("Dagster has no schedule named that.", "not_found") }, true);
  fireEvent.click(await loads().findByRole("button", { name: "Run Build models now" }));
  expect(await loads().findByRole("alert")).toBeDefined();
  expect(loads().getByText("Dagster has no schedule named that.")).toBeDefined();
});

test("says loads aren't connected, without an error, where Dagster isn't set", async () => {
  draw({ listLoads: failing("Loads aren't set up here. Set DIPPER_DAGSTER_URL.", "not_set_up") });
  expect(await loads().findByText("Loads aren’t connected on this Dipper.")).toBeDefined();
  expect(loads().queryByRole("alert")).toBeNull();
  expect(loads().queryByRole("button", { name: "Retry" })).toBeNull();
});

test("shows a load failure as an error when Dagster is set but can't be reached", async () => {
  draw({ listLoads: failing("Can't reach Dagster at http://127.0.0.1:3000.", "upstream") });
  expect(await loads().findByRole("alert")).toBeDefined();
  expect(loads().getByRole("button", { name: "Retry" })).toBeDefined();
});

test("says so when no load can be started", async () => {
  draw({ listLoads: async () => Promise.resolve({ loads: [] }) });
  expect(await loads().findByText("No loads can be started here yet.")).toBeDefined();
});

test("holds the card's place while it loads", () => {
  draw({ listLoads: never });
  expect(loads().getByRole("status")).toBeDefined();
});

test("uses this browser's time zone when the client's can't be read", async () => {
  draw({ calendar: failing("Cube didn't answer within 2 minutes.") });
  expect((await loads().findAllByRole("row")).length).toBe(7);
});

test("reads the loads again every 15 seconds while a run is queued or running", async () => {
  fakeTimers();
  const listLoads = vi.fn(async () => Promise.resolve(ACME_LOADS));
  draw({ listLoads });
  await pass(0);
  expect(listLoads).toHaveBeenCalledTimes(1);
  expect(screen.getByText("Updated just now")).toBeDefined();
  await pass(15_000);
  expect(listLoads).toHaveBeenCalledTimes(2);
  await pass(15_000);
  await pass(15_000);
  await pass(15_000);
  expect(listLoads).toHaveBeenCalledTimes(5);
});

test("does not immediately poll again when the last run ends", async () => {
  fakeTimers();
  const idle = { loads: ACME_LOADS.loads.filter(({ lastRun }) => lastRun?.status !== "running") };
  const listLoads = vi
    .fn<Api["listLoads"]>()
    .mockResolvedValueOnce(ACME_LOADS)
    .mockResolvedValue(idle);
  draw({
    listLoads,
    runHistory: vi.fn<Api["runHistory"]>().mockResolvedValue({ runs: [], truncated: false }),
  });
  await pass(0);
  await pass(15_000);
  await pass(0);
  expect(listLoads).toHaveBeenCalledTimes(2);
  await pass(15_000);
  expect(listLoads).toHaveBeenCalledTimes(2);
});

test("reads the loads again every minute while no run is in flight", async () => {
  fakeTimers();
  const idle = { loads: ACME_LOADS.loads.filter(({ lastRun }) => lastRun?.status !== "running") };
  const listLoads = vi.fn(async () => Promise.resolve(idle));
  draw({ listLoads });
  await pass(0);
  await pass(45_000);
  expect(listLoads).toHaveBeenCalledTimes(1);
  expect(screen.getByText("Updated 45 sec ago")).toBeDefined();
  await pass(15_000);
  expect(listLoads).toHaveBeenCalledTimes(2);
  expect(screen.getByText("Updated just now")).toBeDefined();
});

test("does not revert a schedule change when an earlier poll comes back last", async () => {
  fakeTimers();
  const poll = Promise.withResolvers<typeof ACME_LOADS>();
  const listLoads = vi
    .fn<Api["listLoads"]>()
    .mockResolvedValueOnce(ACME_LOADS)
    .mockReturnValue(poll.promise);
  draw({ listLoads }, true);
  await pass(0);
  await pass(15_000);
  expect(listLoads).toHaveBeenCalledTimes(2);
  fireEvent.click(loads().getByRole("button", { name: `${KLAVIYO}: Off` }));
  fireEvent.click(
    within(screen.getByRole("radiogroup", { name: KLAVIYO })).getByRole("radio", { name: "Daily" }),
  );
  await pass(0);
  expect(loads().getByRole("button", { name: `${KLAVIYO}: Daily` })).toBeDefined();
  await act(async () => {
    poll.resolve({ loads: [...ACME_LOADS.loads].reverse() });
    await poll.promise;
  });
  expect(loads().getByRole("button", { name: `${KLAVIYO}: Daily` })).toBeDefined();
});

test("shows a newer reading of the loads over a switch made here", async () => {
  fakeTimers();
  const [klaviyo, ...rest] = ACME_LOADS.loads;
  const [refresh] = klaviyo?.schedules ?? [];
  if (klaviyo === undefined || refresh === undefined) {
    throw new Error("The sample has no Klaviyo load.");
  }
  const lastRun = {
    id: "r-9",
    status: "succeeded" as const,
    startedAt: "2026-11-18T14:20:00.000Z",
    endedAt: "2026-11-18T14:20:30.000Z",
  };
  const ran = { ...klaviyo, lastRun, schedules: [{ ...refresh, on: true, lastRun }] };
  const listLoads = vi
    .fn(async () => Promise.resolve({ loads: [ran, ...rest] }))
    .mockResolvedValueOnce(ACME_LOADS);
  draw({ listLoads }, true);
  await pass(0);
  fireEvent.click(loads().getByRole("button", { name: `${KLAVIYO}: Off` }));
  fireEvent.click(
    within(screen.getByRole("radiogroup", { name: KLAVIYO })).getByRole("radio", { name: "Daily" }),
  );
  await pass(15_000);
  const [, klaviyoRow] = loads().getAllByRole("row");
  expect(klaviyoRow === undefined ? [] : cells(klaviyoRow)[3]).toBe("30s");
});

test.each([
  [0, "Updated just now"],
  [9, "Updated just now"],
  [23, "Updated 20 sec ago"],
  [59, "Updated 55 sec ago"],
  [61, "Updated 1 min ago"],
  [600, "Updated 10 min ago"],
])("says %i seconds ago as %s", (seconds, words) => {
  expect(agoInWords(seconds)).toBe(words);
});

function auditOrders() {
  const orders: (typeof ACME_LOADS.loads)[number] = {
    name: "shopify_orders_dlt_load",
    title: "Shopify orders",
    location: "ingestion",
    origin: "library",
    connector: { name: "shopify", title: "Shopify" },
    description: "Keep orders up to date.",
    about: "Keep orders up to date.",
    settings: [],
    schedules: [
      {
        name: "shopify_orders_refresh_schedule",
        title: "Keep up to date",
        role: "refresh",
        description: "Incrementally load today's order updates.",
        when: "Every hour at :07",
        cron: "7 * * * *",
        timeZone: "America/New_York",
        on: true,
        nextRunAt: "2026-11-18T15:07:00.000Z",
        cadence: {
          setting: "sources.shopify_orders.schedule.refresh",
          allowed: ["every_5_minutes", "hourly", "daily", "weekly"],
          current: "hourly",
        },
      },
      {
        name: "shopify_orders_daily_audit_schedule",
        title: "Daily audit",
        role: "daily_audit",
        description: "Reload order IDs and reread yesterday and today once a day.",
        when: "Daily at 4:00 AM",
        cron: "0 4 * * *",
        timeZone: "America/New_York",
        on: true,
        nextRunAt: "2026-11-19T09:00:00.000Z",
        timeSetting: "sources.shopify_orders.schedule.audits.daily.at",
      },
      {
        name: "shopify_orders_weekly_audit_schedule",
        title: "Weekly audit",
        role: "weekly_audit",
        description: "Reread weekly history every Sunday.",
        when: "Weekly on Sunday at 1:00 AM",
        cron: "0 1 * * 0",
        timeZone: "America/New_York",
        on: false,
        timeSetting: "sources.shopify_orders.schedule.audits.weekly.at",
      },
    ],
  };
  return orders;
}

test("verifies a timed-out refresh switch independently of the audits", async () => {
  const orders = auditOrders();
  const off = {
    ...orders,
    schedules: orders.schedules.map((s) => ({ ...s, on: s.role === "daily_audit" })),
  };
  const listLoads = vi
    .fn<Api["listLoads"]>()
    .mockResolvedValueOnce({ loads: [orders] })
    .mockResolvedValue({ loads: [off] });
  const switchSchedule = vi.fn(failing("Timed out.", "upstream"));
  draw({ listLoads, switchSchedule }, true);
  fireEvent.click(await choice(ORDERS, "Off"));
  expect(await loads().findByText("Waiting for the refresh to be switched on.")).toBeDefined();
  expect(loads().queryByRole("alert")).toBeNull();
  expect(loads().queryByRole("button", { name: "Retry" })).toBeNull();
  expect(switchSchedule).toHaveBeenCalledTimes(1);
});

test("keeps audit switches independent of the refresh and shows each description", async () => {
  const orders = auditOrders();
  const syncedOrder: (typeof ACME_LOADS.loads)[number] = {
    ...orders,
    schedules: orders.schedules.map((s) => ({ ...s, on: true })),
  };
  const switchSchedule = vi.fn(async () => Promise.resolve(syncedOrder));
  draw({ listLoads: async () => Promise.resolve({ loads: [orders] }), switchSchedule }, true);

  await loads().findByRole("table");
  expect(loads().getByText("Incrementally load today's order updates.")).toBeDefined();
  expect(
    loads().getByText("Reload order IDs and reread yesterday and today once a day."),
  ).toBeDefined();
  expect(loads().getByText("Reread weekly history every Sunday.")).toBeDefined();
  expect(loads().getByText("Daily at 4:00 AM")).toBeDefined();
  expect(
    loads().getByRole("button", { name: /How often Shopify orders Daily audit/u }),
  ).toBeDefined();
  fireEvent.click(
    loads().getByRole("button", { name: "How often Shopify orders Weekly audit runs: Off" }),
  );
  expect(screen.getByText(/older data may stay incorrect/iu)).toBeDefined();
  fireEvent.click(screen.getByRole("radio", { name: "On" }));
  expect(switchSchedule).toHaveBeenCalledWith(
    "shopify_orders_dlt_load",
    "shopify_orders_weekly_audit_schedule",
    true,
  );
  await eventually(() => {
    expect(
      loads().getByRole("button", {
        name: "How often Shopify orders Weekly audit runs: Weekly on Sunday at 1:00 AM",
      }),
    ).toBeDefined();
  });
});
