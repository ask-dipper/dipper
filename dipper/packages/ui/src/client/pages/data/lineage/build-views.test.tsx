// Lineage's Refresh and Execution time views on the synthetic day: orders often, touchpoints daily, and
// attribution on both. Each says what was recorded, and says so where nothing was.
import type { LineageBuilds } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import type { ComponentProps } from "react";
import { NO_BUILDS, SAMPLE_BUILDS } from "../../../../../stories/sample-builds.ts";
import { HEALTH_NOW } from "../../../../../stories/sample-health.ts";
import { SAMPLE_REFRESH } from "../../../../../stories/sample-refresh.ts";
import { sampleApi } from "../../../../../stories/sample.ts";
import { navigate } from "../../../navigation/router.tsx";
import { DataPage } from "../data.tsx";
import { DAY_RANGE } from "./builds.ts";
import { LineageExplorer } from "./lineage-explorer.tsx";

beforeEach(() => {
  spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => undefined);
});

afterEach(() => {
  mock.restore();
});

function explore(
  answer: LineageBuilds = SAMPLE_BUILDS,
  more: Partial<ComponentProps<typeof LineageExplorer>> = {},
) {
  const setRange = mock();
  render(
    <LineageExplorer
      graph={SAMPLE_REFRESH}
      focusId="model:fct_attribution"
      clock={{ now: HEALTH_NOW, timezone: "America/New_York" }}
      builds={{ load: { state: "loaded", value: answer }, range: DAY_RANGE, setRange }}
      initialShow="refresh"
      onFocusNode={mock()}
      onOpenNode={mock()}
      {...more}
    />,
  );
  return { setRange };
}

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const labels = (): (string | null)[] =>
  screen
    .getAllByRole("region")
    .flatMap((column) => [...column.querySelectorAll("button")])
    .map((card) => card.getAttribute("aria-label"));
const details = (title: string) =>
  within(screen.getByRole("region", { name: `Selected: ${title}` }));
const fact = (title: string, name: string): string | null | undefined =>
  details(title).getByText(name).nextElementSibling?.textContent;

test("Refresh shows each load's schedule and each model's last build that worked", () => {
  explore();
  expect(labels()).toEqual([
    "Shopify orders, raw, Every 15 minutes",
    "Ad touchpoints, raw, Daily at 4:00 AM",
    "stg_orders, staging, Built 5 hours ago · 1 build",
    "fct_attribution, model, Built 4 hours ago · 2 builds, focus",
    "fct_touchpoints, model, Built 4 hours ago · 1 build",
    "Attribution, cube, No build of its own",
    "Growth, app, No build of its own",
    "Hourly credit check, routine, No build of its own",
  ]);
  expect(screen.getByText("8 project runs · 11 model builds · New York time")).not.toBeNull();

  press(/^fct_attribution, model/);
  expect(fact("fct_attribution", "Refreshes")).toBe("Automatic, after loads it reads");
  // The run at 9:12 AM skipped it, and later runs left it alone, so its last build stays 4:30 AM.
  expect(fact("fct_attribution", "Last successful build")).toBe("4:30 AM");
  expect(fact("fct_attribution", "Last 24 hours")).toBe(
    "2 builds · 1 skipped after a failure · 4 left as it was",
  );
});

test("a model just built from old data doesn't look fresh", () => {
  const nodes = SAMPLE_REFRESH.nodes.map((node) =>
    node.name === "touchpoints"
      ? { ...node, freshness: { status: "stale" as const, at: "2026-11-16T09:00:00.000Z" } }
      : node,
  );
  explore(SAMPLE_BUILDS, { graph: { ...SAMPLE_REFRESH, nodes } });
  press(/^fct_attribution, model, Built 4 hours ago · 2 builds · old input/);
  expect(fact("fct_attribution", "Last successful build")).toStartWith(
    "4:30 AM. Something it reads is out of date",
  );
});

test("a failed or skipped build says so in words", () => {
  const until = "2026-11-18T09:20:00.000Z";
  const attempts = SAMPLE_BUILDS.attempts.filter(({ run }) => run === "build-2");
  explore({ ...SAMPLE_BUILDS, until, attempts });
  expect(labels()).toContain("fct_touchpoints, model, Last build failed");
  expect(labels()).toContain("fct_attribution, model, Skipped after a failure, focus");
});

test("Execution time keeps model time, the clock, and the queue apart, and unknown time unknown", () => {
  explore(SAMPLE_BUILDS, { initialShow: "time", initialScope: "all" });
  expect(screen.getByText(/^8 project runs/).textContent).toBe(
    "8 project runs · 10 min waiting in the queue · 39 min on the clock · 38 min of model time · 1 build of unknown length · New York time",
  );
  expect(labels()).toContain("fct_sales, model, 16 min · usually 2 min 20 sec · 1 unknown");
  expect(labels()).toContain("fct_supplier_costs, model, Not built");
  press(/^fct_sales, model/);
  expect(fact("fct_sales", "Usual time")).toBe(
    "2 min 20 sec, the middle of 6 timed builds. 1 build left no time.",
  );
});

test("the views' totals are the ones lineage.builds gives", () => {
  const { runs, models, attempts } = SAMPLE_BUILDS;
  const sum = (values: readonly (number | undefined)[]) =>
    values.reduce<number>((total, value) => total + (value ?? 0), 0);
  expect(sum(models.map(({ builds }) => builds))).toBe(
    sum(runs.map(({ counts }) => counts?.built)),
  );
  expect(sum(models.map(({ modelSeconds }) => modelSeconds))).toBeCloseTo(
    sum(runs.map(({ modelSeconds }) => modelSeconds)),
  );
  for (const { node, stored, builds } of models.filter((model) => model.stored)) {
    const built = attempts.filter((each) => each.node === node && each.status === "built");
    expect([node, stored, built.length]).toEqual([node, true, builds]);
  }
});

test("a build says why it ran, which loads it took in, and how its run went", () => {
  explore();
  press(/^fct_attribution, model/);
  press(/^Built\s*4:30 AM$/);
  const build = within(screen.getByRole("region", { name: "fct_attribution, one build" }));
  const said = (name: string) => build.getByText(name).nextElementSibling?.textContent;
  expect(said("Took")).toBe("6 min 20 sec");
  expect(said("Why")).toBe("New data arrived in something it reads.");
  expect(said("New loads in it")).toBe(
    "orders_load (4:00 AM), touchpoints_load (4:08 AM), orders_load (4:15 AM)",
  );
  expect(said("What started the run")).toBe("Loads finished: orders_load, touchpoints_load");
  expect(said("Repeats")).toBe("build-2");
  expect(said("Waited in the queue")).toBe("1 min");
  expect(said("Run on the clock")).toBe("10 min");

  // Only the loads its record names are marked, not the ones that ended near it.
  const marked = screen
    .getAllByRole("img", { name: /new to the selected build$/ })
    .map((mark) => mark.getAttribute("aria-label"));
  expect(marked).toEqual([
    "Shopify orders, Load ended, 4:15 AM, new to the selected build",
    "Shopify orders, Load ended, 4:00 AM, new to the selected build",
    "Ad touchpoints, Load ended, 4:08 AM, new to the selected build",
  ]);
  press(/^Built\s*4:30 AM$/);
  expect(screen.queryByRole("region", { name: "fct_attribution, one build" })).toBeNull();
});

test("one axis lines up the loads, the builds, and what reads them, but only what is connected", () => {
  explore();
  press(/^fct_attribution, model/);
  const table = within(screen.getByRole("table", { name: "Loads and builds over time" }));
  expect(table.getAllByRole("rowheader").map((row) => row.textContent)).toEqual([
    "Shopify orders",
    "Ad touchpoints",
    "fct_attribution",
    "fct_touchpoints",
    "Attribution",
    "Growth",
    "Hourly credit check",
  ]);
  expect(
    table.getByRole("button", { name: "fct_touchpoints, Failed, 4:18 AM, 6 min" }),
  ).toBeDefined();
  expect(screen.getByText(/^Times are in New York time/)).not.toBeNull();
});

test("where builds left no record, the views say why and claim no zero", () => {
  explore(NO_BUILDS);
  expect(screen.getByText(/^These builds don't say what they did/)).not.toBeNull();
  expect(labels()).toContain("fct_attribution, model, Builds unknown, focus");
  press(/^fct_attribution, model/);
  expect(fact("fct_attribution", "Last 24 hours")).toBe("Unknown");
  expect(screen.queryByRole("table")).toBeNull();
});

test("without Dagster the map stays, and a failed read offers another try", () => {
  const retry = mock();
  explore(SAMPLE_BUILDS, {
    builds: {
      load: { state: "failed", message: "Dagster didn’t answer.", retry },
      range: DAY_RANGE,
      setRange: mock(),
    },
  });
  expect(labels()).toContain("fct_attribution, model, focus");
  expect(screen.getByRole("alert").textContent).toContain("Dagster didn’t answer.");
  press("Try again");
  expect(retry).toHaveBeenCalledTimes(1);
});

test("the period can be a week", () => {
  const { setRange } = explore();
  fireEvent.click(screen.getByRole("radio", { name: "Last 7 days" }));
  expect(setRange).toHaveBeenCalledWith(expect.objectContaining({ key: "7d" }));
});

test("on the Data page, builds are read once a view of them shows, which stays as the focus moves", async () => {
  const getLineageBuilds = mock(async () => Promise.resolve(SAMPLE_BUILDS));
  const getLineage = async () => Promise.resolve(SAMPLE_REFRESH);
  navigate("/data/orders?view=lineage");
  render(
    <DataPage
      cube="orders"
      layers
      api={sampleApi({
        getLineageBuilds,
        getLineage: async () => {
          const graph = await getLineage();
          const nodes = graph.nodes.map((node) =>
            node.id === "cube:sales" ? { ...node, id: "cube:orders" } : node,
          );
          const edges = graph.edges.map((edge) => ({
            ...edge,
            from: edge.from === "cube:sales" ? "cube:orders" : edge.from,
            to: edge.to === "cube:sales" ? "cube:orders" : edge.to,
          }));
          return { ...graph, nodes, edges };
        },
      })}
    />,
  );
  await screen.findByRole("button", { name: /^fct_sales, model/ });
  expect(getLineageBuilds).not.toHaveBeenCalled();
  press("Refresh");
  await waitFor(() => {
    expect(screen.getByRole("button", { name: /^fct_sales, model, Built/ })).toBeDefined();
  });
  expect(getLineageBuilds).toHaveBeenCalledTimes(1);
});
