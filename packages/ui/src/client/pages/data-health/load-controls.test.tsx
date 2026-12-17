import type { LoadList } from "@dipper/core/browser";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test } from "bun:test";
import { failing, fakeApi, CALENDAR } from "../../../../test/client/fake-api.ts";
import { ACME_LOADS, HEALTH_NOW } from "../../../../stories/sample-health.ts";
import { ACME_RUNS, getSampleRun } from "../../../../stories/sample-runs.ts";
import { isDeveloper } from "../../data/person.ts";
import { DataHealthPage } from "./data-health.tsx";

const tagged: LoadList = {
  loads: [
    {
      name: "orders_refresh",
      title: "Orders",
      location: "external",
      dataset: "orders",
      settings: [],
      schedules: [
        { name: "every_day", title: "Daily", on: true, when: "Daily", cron: "0 4 * * *" },
      ],
    },
    {
      name: "items_load",
      title: "Items",
      location: "external",
      dataset: "items",
      settings: [],
      schedules: [],
    },
  ],
};
const roles = ["developer", "viewer"] as const;

for (const role of roles) {
  const developer = role === "developer";
  test(`a ${role} sees no setup error or actions without loads`, async () => {
    const disconnected = failing("Set DIPPER_DAGSTER_URL.", "not_set_up");
    render(
      <DataHealthPage
        runsLoads={isDeveloper({ role })}
        now={HEALTH_NOW}
        api={fakeApi({
          listKeptDrafts: async () => Promise.resolve([]),
          listLoads: disconnected,
          runHistory: disconnected,
          calendar: async () => Promise.resolve(CALENDAR),
        })}
      />,
    );
    await screen.findByText("Loads aren’t connected on this Dipper.");
    expect(screen.queryByRole("region", { name: "Runs" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/DIPPER_DAGSTER_URL/u)).toBeNull();
    expect(screen.queryByRole("button", { name: /Run .* now|How often|Cancel|Retry/u })).toBeNull();
  });

  test.each([
    { setup: "a tagged job", list: tagged },
    { setup: "Pipelines", list: ACME_LOADS },
  ])(`shows start, schedule and cancel controls for a ${role} with $setup`, async ({ list }) => {
    const api = fakeApi({
      listLoads: async () => Promise.resolve(list),
      runHistory: async () => Promise.resolve(ACME_RUNS),
      getRun: getSampleRun,
      calendar: async () => Promise.resolve(CALENDAR),
      listKeptDrafts: async () => Promise.resolve([]),
    });
    render(<DataHealthPage api={api} runsLoads={isDeveloper({ role })} now={HEALTH_NOW} />);
    const loads = within(await screen.findByRole("region", { name: "Loads" }));
    await loads.findByRole("table");
    expect(loads.queryAllByRole("button", { name: /^Run .* now$/u }).length > 0).toBe(developer);
    expect(loads.queryAllByRole("button", { name: /^How often /u }).length > 0).toBe(developer);
    expect(loads.queryByRole("button", { name: "Run Items now" }) !== null).toBe(
      developer && list === tagged,
    );
    expect(loads.queryByRole("button", { name: /^How often Items/u })).toBeNull();
    // Even an unrelated job can be canceled on a connected instance. A tag grants no role.
    fireEvent.click(await screen.findByRole("button", { name: /Running, 9:19 AM/u }));
    const details = within(await screen.findByRole("dialog"));
    expect(details.queryByRole("button", { name: "Cancel this run…" }) !== null).toBe(developer);
  });

  test(`a ${role} can retry a failed connection`, async () => {
    const offline = failing("Can't reach Dagster. Check the connection.", "upstream");
    render(
      <DataHealthPage
        runsLoads={isDeveloper({ role })}
        now={HEALTH_NOW}
        api={fakeApi({
          listKeptDrafts: async () => Promise.resolve([]),
          listLoads: offline,
          runHistory: offline,
          calendar: async () => Promise.resolve(CALENDAR),
        })}
      />,
    );
    for (const name of ["Loads", "Runs"]) {
      const card = within(await screen.findByRole("region", { name }));
      expect((await card.findByRole("alert")).textContent).toContain("Can't reach Dagster");
      expect(card.getByRole("button", { name: "Retry" })).toBeDefined();
    }
  });
}
