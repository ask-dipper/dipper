// A KPI's `compare` (concept/apps.md#components): the value its number is compared with, read from
// another column, another row, another dataset, or a fixed number, in place of a date period.
import type { App, Component, DatasetResult } from "@dipper/core/browser";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "bun:test";
import { spyOnGetter } from "../../../../../../scripts/test/stubs.ts";
import type { Api } from "../../api.ts";
import { fakeApi, THEME } from "../../../../test/client/fake-api.ts";
import { AppView } from "../../app-view/app-view.tsx";
import { reduceMotion } from "../../../../test/client/components/reduced-motion.ts";

beforeEach(() => {
  reduceMotion();
  spyOnGetter(HTMLElement.prototype, "clientHeight").mockReturnValue(600);
  spyOnGetter(HTMLElement.prototype, "clientWidth").mockReturnValue(800);
});

type Kpi = Extract<Component, { type: "kpi" }>;

const app = (compare: NonNullable<Kpi["compare"]>): App => ({
  id: "pacing",
  title: "Pacing",
  datasets: {
    pace: { source: "derived", sql: "SELECT 1" },
    goals: { source: "derived", sql: "SELECT 2" },
  },
  layout: [
    {
      id: "rev",
      type: "kpi",
      title: "Net revenue",
      at: { x: 0, y: 0, w: 4, h: 8 },
      dataset: "pace",
      field: "today",
      format: { style: "currency", decimals: 0 },
      better: "higher",
      compare,
    },
  ],
});

const result = (rows: DatasetResult["current"]["rows"]): DatasetResult => ({
  columns: Object.keys(rows[0] ?? {}).map((name) => ({ name, title: name, type: "number" })),
  current: { dates: null, rows, truncated: false },
  comparison: null,
  note: null,
});

const PACE = result([
  { today: 1200, usual: 1000 },
  { today: 800, usual: 900 },
]);
const GOALS = result([{ goal: 1500 }]);

function show(compare: NonNullable<Kpi["compare"]>) {
  const runDataset = vi.fn<Api["runDataset"]>(async (_app, dataset) =>
    Promise.resolve(dataset === "goals" ? GOALS : PACE),
  );
  render(
    <AppView
      app={app(compare)}
      theme={THEME}
      weekStart="monday"
      timezone="America/New_York"
      api={fakeApi({ runDataset })}
    />,
  );
  return runDataset;
}

const pill = async (): Promise<string | null> =>
  (await screen.findByRole("img", { name: /Up|Down|No change/ })).getAttribute("aria-label");

it("compares with another column of the KPI's row, and names it on the app", async () => {
  const runDataset = show({ label: "usual by this hour", field: "usual" });
  expect(await pill()).toBe("Up 20%, good. Usual by this hour: $1,000");
  expect(screen.getByText("vs. usual by this hour")).toBeTruthy();
  expect(runDataset.mock.calls.map(([, dataset]) => dataset)).toEqual(["pace"]);
});

it("compares with another row of the KPI's dataset", async () => {
  show({ label: "the row before", row: 2 });
  expect(await pill()).toBe("Up 50%, good. The row before: $800");
});

it("compares with another dataset's number, which it reads too", async () => {
  const runDataset = show({ label: "goal", dataset: "goals", field: "goal" });
  expect(await pill()).toBe("Down 20%, bad. Goal: $1,500");
  await waitFor(() => {
    expect(runDataset.mock.calls.map(([, dataset]) => dataset).toSorted()).toEqual([
      "goals",
      "pace",
    ]);
  });
});

it("compares with a fixed number", async () => {
  show({ label: "target", value: 960 });
  expect(await pill()).toBe("Up 25%, good. Target: $960");
});
