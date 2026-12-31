// Lineage's Refresh and Execution time views on the synthetic day: orders often, touchpoints daily, and
// attribution on both. Each says what was recorded, and says so where nothing was.
import type { LineageBuilds } from "@dipper/core/browser";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import type { ComponentProps } from "react";
import { BUSY_DAY, NO_BUILDS, SAMPLE_BUILDS } from "../../../../../stories/sample-builds.ts";
import { HEALTH_NOW } from "../../../../../stories/sample-health.ts";
import { WAITING_BUILDS } from "../../../../../stories/sample-rule.ts";
import { SAMPLE_REFRESH } from "../../../../../stories/sample-refresh.ts";
import { sampleApi } from "../../../../../stories/sample.ts";
import { navigate } from "../../../navigation/router.tsx";
import { DataPage } from "../data.tsx";
import { whyWords } from "./build-words.ts";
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
    "stg_orders, staging, View, read when opened",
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
  press(/^fct_attribution, model, Old input · built 4 hours ago · 2 builds/);
  expect(fact("fct_attribution", "Last successful build")).toStartWith(
    "4:30 AM. Something it reads is out of date",
  );
  // The source itself has no old input: it is what is late.
  expect(labels()).toContain("Ad touchpoints, raw, Late · Daily at 4:00 AM");
  expect(labels()).toContain("Attribution, cube, Old input · No build of its own");
});

test("a failed or skipped build says so first, and still says when it last worked", () => {
  const latest = { fct_touchpoints: "failed", fct_attribution: "skipped" } as const;
  const models = SAMPLE_BUILDS.models.map((model) =>
    model.name === "fct_touchpoints" || model.name === "fct_attribution"
      ? { ...model, latest: latest[model.name] }
      : model,
  );
  explore({ ...SAMPLE_BUILDS, models });
  expect(labels()).toContain(
    "fct_touchpoints, model, Last build failed · built 4 hours ago · 1 build",
  );
  expect(labels()).toContain(
    "fct_attribution, model, Skipped after a failure · built 4 hours ago · 2 builds, focus",
  );
});

test("a model that waits for its rule looks neither wrong nor up to date", () => {
  explore(WAITING_BUILDS);
  press(/^fct_attribution, model, Waiting · built 4 hours ago/);
  expect(fact("fct_attribution", "Refreshes")).toBe("By a rule of its own");
  expect(fact("fct_attribution", "Waiting for")).toBe(
    "touchpoints_load. Its inputs may have newer data.",
  );
  expect(fact("fct_attribution", "Last 24 hours")).toBe(
    "2 builds · 1 skipped after a failure · 5 left waiting for its rule",
  );
});

test("a build says when it went past the model's rule, and why", () => {
  const why = ["new_load", "refresh_rule"];
  expect(whyWords({ why, rule: "trigger_met" })).toEndWith(
    "A refresh rule made it, or something it reads, due.",
  );
  expect(whyWords({ why: ["whole_project"], rule: "not_automatic" })).toBe(
    "This run built the whole project. A run someone started builds every model, whatever its rule.",
  );
  expect(whyWords({ why: [], rule: "tests_not_passed" })).toContain("still due");
});

test("a view says it holds no rows, and that its last build failed when it did", () => {
  const models = SAMPLE_BUILDS.models.map((model) =>
    model.stored ? model : { ...model, latest: "failed" as const, failures: 1 },
  );
  explore({ ...SAMPLE_BUILDS, models });
  press("stg_orders, staging, Last build failed · view, read when opened");
  expect(fact("stg_orders", "Kind")).toStartWith("A view. It holds no rows of its own");
  expect(fact("stg_orders", "Last 24 hours")).toBe("1 build · 1 failed");
  expect(details("stg_orders").queryByText("Last successful build")).toBeNull();
});

test("Execution time keeps model time, the clock, and the queue apart, and unknown time unknown", () => {
  explore(SAMPLE_BUILDS, { initialShow: "time", initialScope: "all" });
  expect(screen.getByText(/^8 project runs/).textContent).toBe(
    "8 project runs · 10 min waiting in the queue · 39 min on the clock · 38 min of model time · 1 build of unknown length · New York time",
  );
  expect(labels()).toContain("fct_sales, model, 16 min · 1 unknown · usually 2 min 20 sec");
  expect(labels()).toContain("fct_supplier_costs, model, No build recorded");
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
  expect(said("Why")).toBe("New data arrived in a source it reads.");
  expect(said("New loads in it")).toBe(
    "orders_load (4:00 AM), touchpoints_load (4:08 AM), orders_load (4:15 AM)",
  );
  expect(said("What started the run")).toBe("Loads finished: orders_load, touchpoints_load");
  expect(said("Its result")).toBe("Succeeded");
  expect(said("Repeats")).toBe("build-2");
  expect(said("Waited in the queue")).toBe("1 min");
  expect(said("Run on the clock")).toBe("10 min");

  // Only the loads its record names are marked, not the ones that ended near it.
  const marked = screen
    .getAllByRole("img", { name: /new to the selected build$/ })
    .map((mark) => mark.getAttribute("aria-label"));
  expect(marked).toEqual([
    "orders_load, Loaded, 4 times, 3:41 AM to 4:30 AM, 2 of them new to the selected build",
    "touchpoints_load, Loaded, 4:08 AM, new to the selected build",
  ]);
  press(/^Built\s*4:30 AM$/);
  expect(screen.queryByRole("region", { name: "fct_attribution, one build" })).toBeNull();
});

test("one axis lines up the loads, the builds, what reads them, and what else the loads feed", () => {
  explore();
  press(/^fct_attribution, model/);
  const table = within(screen.getByRole("table", { name: "Loads and builds over time" }));
  expect(table.getAllByRole("rowheader").map((row) => row.textContent)).toEqual([
    "orders_load",
    "touchpoints_load",
    "fct_attribution",
    "fct_touchpoints",
    "fct_sales",
    "Attribution",
    "Growth",
    "Hourly credit check",
  ]);
  expect(
    table.getByRole("button", { name: "fct_touchpoints, Failed, 4:18 AM, 6 min" }),
  ).toBeDefined();
  // Sales isn't part of attribution, but the same loads feed it, and it builds far more often.
  expect(
    within(table.getByRole("rowgroup", { name: "Other tables these loads feed" })).getAllByRole(
      "button",
    ).length,
  ).toBeGreaterThan(3);
  expect(table.getByRole("img", { name: "orders_load, Load failed, 8:44 AM" })).toBeDefined();
  expect(table.getByRole("img", { name: "orders_load, Load still going, 9:18 AM" })).toBeDefined();
  expect(screen.getByText(/^Times are in New York time/)).not.toBeNull();
});

test("where builds left no record, the views say why and claim no zero", () => {
  explore(NO_BUILDS);
  expect(screen.getByText(/^These builds don't say what they did/)).not.toBeNull();
  expect(screen.getByText("8 project runs · model builds unknown · New York time")).not.toBeNull();
  expect(labels()).toContain("fct_attribution, model, Builds unknown, focus");
  press("Execution time");
  expect(screen.getByText(/^8 project runs/).textContent).toContain("of model time unknown");
  press(/^fct_attribution, model/);
  expect(fact("fct_attribution", "Last 24 hours")).toBe("Unknown");
  // The loads still ran, so the timeline shows them, and the model's lane says what is unknown.
  expect(within(screen.getByRole("table")).getByText("Builds unknown")).toBeDefined();
});

test("a run still going, or one that ended early, is counted apart", () => {
  const [first, second, ...rest] = SAMPLE_BUILDS.runs;
  if (first === undefined || second === undefined) {
    throw new Error("The synthetic day has runs.");
  }
  const { counts: _, modelSeconds: __, elapsedSeconds: ___, ...going } = first;
  explore({
    ...SAMPLE_BUILDS,
    runs: [
      { ...going, status: "running", evidence: "pending" },
      { ...second, status: "failed", evidence: "partial" },
      ...rest,
    ],
  });
  expect(screen.getByText(/^8 project runs/).textContent).toBe(
    "8 project runs · 1 not finished · 1 with a partial record · 10 model builds · New York time",
  );
});

test("without Dagster the map stays and says why nothing is known", () => {
  const gap = "This workspace has no Dagster, so no builds are recorded.";
  const none = { ...NO_BUILDS, gap, runs: [], loads: [], loadsTruncated: true };
  explore(none, {
    graph: { ...SAMPLE_REFRESH, dagsterConnected: false },
  });
  expect(screen.getByText(gap)).not.toBeNull();
  expect(labels()).toContain("fct_attribution, model, Builds unknown, focus");
  press(/^fct_attribution, model/);
  expect(screen.queryByRole("table")).toBeNull();
});

test("a failed read offers another try, and one under way says so", () => {
  const retry = mock();
  const read = { range: DAY_RANGE, setRange: mock() };
  explore(SAMPLE_BUILDS, {
    builds: { ...read, load: { state: "failed", message: "Dagster didn’t answer.", retry } },
  });
  expect(labels()).toContain("fct_attribution, model, Builds unknown, focus");
  expect(screen.getByRole("alert").textContent).toContain("Dagster didn’t answer.");
  press("Try again");
  expect(retry).toHaveBeenCalledTimes(1);
  cleanup();
  explore(SAMPLE_BUILDS, { builds: { ...read, load: { state: "loading" } } });
  expect(labels()).toContain("fct_attribution, model, Reading builds…, focus");
});

test("nothing outside the map the person may see is named, however it was built", () => {
  const secret = { node: "model:secret_margin", name: "secret_margin", latest: "failed" as const };
  const [model] = SAMPLE_BUILDS.models;
  const [attempt] = SAMPLE_BUILDS.attempts;
  if (model === undefined || attempt === undefined) {
    throw new Error("The synthetic day has models.");
  }
  explore({
    ...SAMPLE_BUILDS,
    models: [...SAMPLE_BUILDS.models, { ...model, ...secret }],
    attempts: [...SAMPLE_BUILDS.attempts, { ...attempt, node: secret.node }],
  });
  press(/^fct_attribution, model/);
  expect(document.body.innerHTML).not.toContain("secret_margin");
});

test("a busy lane groups its builds, takes one Tab stop, and moves by arrow keys", () => {
  explore(BUSY_DAY, { focusId: "model:fct_sales" });
  press(/^fct_sales, model/);
  const table = within(screen.getByRole("table", { name: "Loads and builds over time" }));
  const marks = table.getAllByRole("button", { name: /^fct_sales, Built/ });
  expect(marks.length).toBeLessThan(40);
  expect(marks.at(-1)?.getAttribute("aria-label")).toContain("times");
  expect(marks.filter(({ tabIndex }) => tabIndex === 0)).toHaveLength(1);

  marks.at(-1)?.focus();
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "ArrowLeft" });
  expect(document.activeElement).toBe(marks.at(-2) ?? null);
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Home" });
  expect(document.activeElement).toBe(marks[0] ?? null);

  const listed = () => screen.getByRole("list", { name: "Newest builds" }).children.length;
  expect(listed()).toBe(9);
  press("Show older builds");
  expect(listed()).toBe(17);
});

test("what didn't fit is said apart: runs that aren't counted, and builds that aren't drawn", () => {
  explore({
    ...BUSY_DAY,
    truncated: true,
    attemptsTruncated: true,
    loadsTruncated: true,
  });
  expect(screen.getByText(/^There were more project runs than fit/).textContent).toEndWith(
    "start at 3:46 AM.",
  );
  press(/^fct_attribution, model/);
  expect(screen.getByText(/are counted but not drawn/)).not.toBeNull();
  expect(screen.getAllByText("Too many builds to draw this one’s")).toHaveLength(2);
  expect(screen.getByText("Some loads may be missing here.")).not.toBeNull();
});

test("Escape closes the build, then the item, and puts focus back on its card", () => {
  explore();
  press(/^fct_attribution, model/);
  press(/^Built\s*4:30 AM$/);
  const build = screen.getByRole("button", { name: /^Built\s*4:30 AM$/ });
  build.focus();
  fireEvent.keyDown(build, { key: "Escape" });
  expect(screen.queryByRole("region", { name: "fct_attribution, one build" })).toBeNull();
  fireEvent.keyDown(build, { key: "Escape" });
  expect(screen.queryByRole("region", { name: "Selected: fct_attribution" })).toBeNull();
  expect(document.activeElement?.getAttribute("aria-label")).toStartWith("fct_attribution, model");
});

test("a build stays picked when the builds are read again, and closes once it is gone", () => {
  const props = (answer: LineageBuilds) => ({
    graph: SAMPLE_REFRESH,
    focusId: "model:fct_attribution",
    clock: { now: HEALTH_NOW, timezone: "America/New_York" },
    builds: {
      load: { state: "loaded" as const, value: answer },
      range: DAY_RANGE,
      setRange: mock(),
    },
    initialShow: "refresh" as const,
    onFocusNode: mock(),
    onOpenNode: mock(),
  });
  const { rerender } = render(<LineageExplorer {...props(SAMPLE_BUILDS)} />);
  press(/^fct_attribution, model/);
  press(/^Built\s*4:30 AM$/);
  rerender(<LineageExplorer {...props(structuredClone(SAMPLE_BUILDS))} />);
  expect(
    screen.getByRole("button", { name: /^Built\s*4:30 AM$/ }).getAttribute("aria-pressed"),
  ).toBe("true");
  rerender(<LineageExplorer {...props({ ...SAMPLE_BUILDS, attempts: [] })} />);
  expect(screen.queryByRole("region", { name: "fct_attribution, one build" })).toBeNull();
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
