// What lineage.builds works out from each run's own report, on a synthetic day of builds.
import { describe, expect, it } from "bun:test";
import type { RuleResult } from "../dagster/model-results.ts";
import type { BuildRun } from "../dagster/reads.ts";
import { BUILD_DAY, LOAD_DAY } from "../test/build-day.ts";
import {
  at,
  ATTRIBUTION,
  buildRun,
  model,
  reportWith,
  SALES,
  STAGED_ORDERS,
} from "../test/build-runs.ts";
import { buildHistory, type Asked } from "./build-history.ts";

const DAY: Asked = {
  since: "2026-11-17T18:00:00.000Z",
  until: "2026-11-18T18:00:00.000Z",
  timezone: "America/New_York",
  limit: 200,
};

const historyOf = (runs: BuildRun[], asked: Partial<Asked> = {}, before?: BuildRun) =>
  buildHistory(
    { runs, truncated: false, ...(before === undefined ? {} : { before }) },
    { ...DAY, ...asked },
  );

describe("buildHistory", () => {
  it("counts only the models a successful run built, never the one it left alone", () => {
    const history = historyOf([
      buildRun("a", {
        report: reportWith({
          models: [model(SALES), model(STAGED_ORDERS, { kind: "view" })],
          unchanged: [ATTRIBUTION],
          last_built: { [ATTRIBUTION]: at("04:10") },
          tests: { passed: 7, warned: 0, failed: 0, skipped: 0 },
        }),
      }),
    ]);

    expect(history.runs[0]?.counts).toEqual({ built: 2, failed: 0, skipped: 0, unchanged: 1 });
    const [attribution] = history.models.filter(({ name }) => name === "fct_attribution");
    expect(attribution).toMatchObject({
      builds: 0,
      unchanged: 1,
      stored: true,
      samples: 0,
      lastSuccess: { at: at("04:10") },
    });
    expect(attribution).not.toHaveProperty("usualSeconds");
    // A view's build moves no rows, so the list of attempts leaves it out until it is asked for.
    expect(history.attempts.map(({ node }) => node)).toEqual(["model:fct_sales"]);
    expect(historyOf([], { model: "stg_orders" }).gap).toContain("stg_orders");
  });

  it("counts a run that only tested as no build", () => {
    const tested = reportWith({ tests: { passed: 12, warned: 1, failed: 0, skipped: 0 } });
    const history = historyOf([buildRun("a", { report: tested })]);

    expect(history.available).toBe(true);
    expect(history.models).toEqual([]);
    expect(history.runs[0]).toMatchObject({
      counts: { built: 0, failed: 0, skipped: 0, unchanged: 0 },
      tests: { passed: 12 },
    });
    expect(history.runs[0]).not.toHaveProperty("modelSeconds");
  });

  it("adds up models that ran side by side apart from the clock and the queue", () => {
    const [run] = historyOf([
      buildRun("a", {
        endedAt: at("10:05"),
        report: reportWith({ models: [model(SALES), model(ATTRIBUTION)] }),
      }),
    ]).runs;

    expect(run).toMatchObject({ modelSeconds: 600, elapsedSeconds: 300, queueSeconds: 120 });
  });

  it("keeps an unknown time unknown, and leaves it out of the sums and the median", () => {
    const history = historyOf([
      buildRun("b", {
        report: reportWith({
          models: [model(SALES, { started_at: null, ended_at: null, seconds: null })],
        }),
      }),
      buildRun("a", { report: reportWith({ models: [model(SALES)] }) }),
    ]);

    expect(history.models[0]).toMatchObject({
      builds: 2,
      samples: 1,
      usualSeconds: 300,
      modelSeconds: 300,
      missingDurations: 1,
    });
    const unknown = history.attempts.find(({ run }) => run === "b");
    expect(unknown).not.toHaveProperty("seconds");
    expect(unknown).not.toHaveProperty("startedAt");
  });

  it("takes the middle of the successful builds, and adds failed ones to the time spent", () => {
    const took = (id: string, seconds: number, status: "built" | "failed" = "built") =>
      buildRun(id, { report: reportWith({ models: [model(SALES, { seconds, status })] }) });
    const [sales] = historyOf([
      took("a", 100),
      took("b", 200),
      took("c", 900),
      took("d", 300),
      took("e", 50, "failed"),
    ]).models;

    expect(sales).toMatchObject({
      builds: 4,
      failures: 1,
      samples: 4,
      usualSeconds: 250,
      modelSeconds: 1550,
    });
  });

  it("counts a run or a model listed twice once", () => {
    const run = buildRun("a", { report: reportWith({ models: [model(SALES), model(SALES)] }) });
    const history = historyOf([run, run]);

    expect(history.runs).toHaveLength(1);
    expect(history.runs[0]).toMatchObject({ modelSeconds: 300, counts: { built: 1 } });
    expect(history.models[0]).toMatchObject({ builds: 1, modelSeconds: 300 });
  });

  it("shows a failed attempt and the retry that worked, with the last success from the retry", () => {
    const failed = buildRun("a", {
      status: "failed",
      report: reportWith({
        models: [
          model(STAGED_ORDERS, { kind: "view", status: "failed" }),
          model(SALES, {
            status: "skipped",
            started_at: null,
            ended_at: null,
            seconds: null,
            why: ["upstream_failed"],
          }),
        ],
      }),
    });
    const retry = buildRun("b", {
      askedAt: at("10:10"),
      startedAt: at("10:11"),
      endedAt: at("10:20"),
      tags: {
        "analytics/after-loads": "orders_load",
        "dagster/parent_run_id": "a",
        "dagster/retry_number": "1",
      },
      report: reportWith({
        models: [model(SALES, { started_at: at("10:12"), ended_at: at("10:17") })],
      }),
    });
    const history = historyOf([retry, failed], { model: "fct_sales" });

    expect(history.attempts.map(({ run, status }) => [run, status])).toEqual([
      ["b", "built"],
      ["a", "skipped"],
    ]);
    expect(history.models[0]).toMatchObject({
      builds: 1,
      failures: 0,
      skips: 1,
      latest: "built",
      missingDurations: 0,
      lastSuccess: { at: at("10:17"), run: "b" },
    });
    expect(history.runs[0]).toMatchObject({ cause: "loads", attempt: { of: "a", number: 2 } });
  });

  it("names the loads a model was the first to include, as its run found them", () => {
    const loads = [
      { run: "o-1", job: "orders_load", ended_at: at("09:50") },
      { run: "t-1", job: "touchpoints_load", ended_at: at("09:52") },
    ];
    const history = historyOf([
      buildRun("a", {
        report: reportWith({
          loads,
          models: [
            model(SALES, { loads: [0] }),
            model(ATTRIBUTION, { loads: [0, 1], loads_known: false }),
          ],
        }),
      }),
    ]);

    const loadsOf = (node: string) => {
      const attempt = history.attempts.find((each) => each.node === node);
      return [attempt?.newLoads.map(({ run }) => run), attempt?.loadsKnown];
    };
    expect(loadsOf("model:fct_sales")).toEqual([["o-1"], true]);
    expect(loadsOf("model:fct_attribution")).toEqual([["o-1", "t-1"], false]);
  });

  it("says the loads aren't all known when the run names one it doesn't list", () => {
    const report = reportWith({ models: [model(SALES, { loads: [3] })] });
    const [attempt] = historyOf([buildRun("a", { report })]).attempts;

    expect(attempt).toMatchObject({ newLoads: [], loadsKnown: false });
  });

  it("lists every load that ran in the window, also those no build read", () => {
    const { loads, loadsTruncated } = buildHistory(BUILD_DAY, DAY, LOAD_DAY);

    expect(loads.slice(0, 3)).toMatchObject([
      { run: "orders-7", status: "running" },
      { run: "orders-build-8", load: "orders_load", status: "succeeded" },
      { run: "orders-6", status: "failed", endedAt: at("13:44") },
    ]);
    expect(loads[0]).not.toHaveProperty("endedAt");
    expect(loadsTruncated).toBe(false);
    // Only those a build recorded, where Dagster couldn't list them.
    expect(buildHistory(BUILD_DAY, DAY)).toMatchObject({ loadsTruncated: true });
  });

  it.each([
    ["loads", { "analytics/after-loads": "orders_load, refunds_load" }],
    [
      "history",
      {
        "analytics/after-loads": "orders_load",
        "analytics/full-refresh-after-history": "true",
      },
    ],
    ["history_trim", { "dipper/after-trim": "receipt", "dipper/started-by": "ana@acme.com" }],
    ["schedule", { "dagster/schedule_name": "nightly" }],
    ["person", { "dipper/started-by": "ana@acme.com" }],
    ["rerun", { "analytics/after-loads": "orders_load", "dagster/parent_run_id": "z" }],
    ["unknown", {}],
  ] as const)("tells a run started by %s from the rest", (cause, tags) => {
    expect(historyOf([buildRun("a", { tags })]).runs[0]?.cause).toBe(cause);
  });

  it("leaves out the last load of a list that was cut short", () => {
    const names = Array.from({ length: 20 }, (_, index) => `load_number_${String(index)}`);
    const cut = names.join(", ").slice(0, 255);
    const [run] = historyOf([buildRun("a", { tags: { "analytics/after-loads": cut } })]).runs;

    expect(run?.loads.every((name) => names.includes(name))).toBe(true);
    expect(run?.loads.length).toBeGreaterThan(5);
  });

  it("says which runs left no report, and claims nothing for them", () => {
    const silent = buildRun("a", { status: "canceled" });
    const going = buildRun("b", { status: "running" });
    const none = historyOf([silent, going]);
    const some = historyOf([
      silent,
      buildRun("c", { report: reportWith({ models: [model(SALES)] }) }),
      buildRun("d", { status: "failed", report: reportWith({ complete: false }) }),
    ]);

    expect(none).toMatchObject({ available: false, models: [], attempts: [] });
    expect(none.runs.map(({ evidence }) => evidence)).toEqual(["missing", "pending"]);
    // Unknown, so no count of zero models built.
    expect(none.runs[0]).not.toHaveProperty("counts");
    expect(some.gap).toStartWith("1 of 3 project runs left no report");
    expect(some.runs.map(({ evidence }) => evidence)).toEqual(["missing", "complete", "partial"]);
  });

  const told = (report = reportWith()) => buildRun("told", { report });
  const quiet = buildRun("a", { status: "failed" });
  const stopped = buildRun("a", { status: "canceled" });
  it.each([
    ["an old toolkit", [quiet], {}, undefined, "update it"],
    ["runs someone stopped", [stopped], {}, undefined, "stopped before"],
    ["a run cut off on a toolkit that reports", [quiet], {}, told(), "stopped before"],
    ["one run someone stopped", [stopped], { run: "a" }, undefined, "This run was stopped"],
    ["one run that was cut off", [quiet], { run: "a" }, undefined, "cut off partway"],
    ["a run still going", [buildRun("a", { status: "running" })], {}, undefined, "still going"],
    ["a newer toolkit", [buildRun("a", { unreadable: true })], {}, undefined, "Update Dipper"],
    ["no run", [], {}, undefined, "didn't run in this window"],
    ["a model with a wrong name", [told()], { model: "fct_x" }, undefined, "Check its name"],
    [
      "a model whose raw tables never loaded",
      [told(reportWith({ not_loaded: [STAGED_ORDERS] }))],
      { model: "stg_orders" },
      undefined,
      "raw tables have never loaded",
    ],
  ])("explains the gap left by %s", (_, runs, asked, before, why) => {
    expect(historyOf(runs, asked, before).gap).toContain(why);
  });

  it("knows no build that came after the window", () => {
    const report = reportWith({ unchanged: [SALES], last_built: { [SALES]: at("11:30") } });
    const run = buildRun("a", { askedAt: at("10:00"), endedAt: at("11:40"), report });
    const until = { until: at("11:00") };
    const early = buildRun("b", { report: reportWith({ unchanged: [SALES] }) });

    expect(historyOf([run, early], until).models[0]).not.toHaveProperty("lastSuccess");
  });

  it("knows a model's last build from before the window", () => {
    const before = buildRun("old", {
      report: reportWith({
        models: [model(SALES, { ended_at: at("03:00") })],
        last_built: { [ATTRIBUTION]: at("02:00") },
      }),
    });
    const today = buildRun("a", { report: reportWith({ unchanged: [SALES, ATTRIBUTION] }) });
    const { models } = historyOf([today], { since: at("09:00") }, before);

    expect(models.map(({ name, lastSuccess, builds }) => [name, lastSuccess?.at, builds])).toEqual([
      ["fct_attribution", at("02:00"), 0],
      ["fct_sales", at("03:00"), 0],
    ]);
  });

  it("counts an attempt in the window it ended in, and reads one run whole", () => {
    const run = buildRun("a", {
      report: reportWith({ models: [model(SALES, { ended_at: at("10:02") }), model(ATTRIBUTION)] }),
    });
    const later = { since: at("10:04"), until: at("11:00") };

    expect(historyOf([run], later).attempts.map(({ node }) => node)).toEqual([
      "model:fct_attribution",
    ]);
    expect(historyOf([run], { ...later, run: "a" }).attempts).toHaveLength(2);
  });

  it("counts a run that left a model waiting apart from one that found nothing to do", () => {
    const rule = (more: Partial<RuleResult>): RuleResult => ({
      ...{ model: "fct_attribution", id: ATTRIBUTION, state: "waiting", why: "trigger_not_met" },
      rule: { after: ["touchpoints_load"] },
      ...{ waiting_for: ["touchpoints_load"], still_due: false, period: null },
      ...{ read_at: at("09:00"), loaded: {}, problem: null, ...more },
    });
    const built = rule({ state: "builds", why: "trigger_met", waiting_for: [] });
    const history = historyOf([
      buildRun("c", { report: reportWith({ models: [model(SALES)], refresh: [rule({})] }) }),
      buildRun("b", { report: reportWith({ models: [model(SALES)], refresh: [rule({})] }) }),
      buildRun("a", {
        report: reportWith({ models: [model(ATTRIBUTION)], refresh: [built] }),
        tags: { "analytics/refresh-due": "fct_attribution" },
      }),
    ]);
    const attribution = history.models.find(({ name }) => name === "fct_attribution");

    expect(attribution).toMatchObject({
      ...{ builds: 1, waits: 2, unchanged: 0, latest: "built" },
      rule: { state: "waiting", waitingFor: ["touchpoints_load"], readAt: at("09:00") },
    });
    const attempt = history.attempts.find(({ node }) => node === "model:fct_attribution");
    expect(attempt).toMatchObject({ rule: "trigger_met" });
    expect(history.runs.at(-1)).toMatchObject({ cause: "refresh_rule" });
    expect(history.models.find(({ name }) => name === "fct_sales")).toMatchObject({ waits: 0 });
  });

  it("forgets a rule that the newest run no longer names, or that was taken out", () => {
    const entry: RuleResult = {
      ...{ model: "fct_attribution", id: ATTRIBUTION, state: "waiting", why: "trigger_not_met" },
      ...{ rule: { at: "06:00" }, waiting_for: [], still_due: false, period: null },
      ...{ read_at: at("09:00"), loaded: {}, problem: null },
    };
    const models = [model(ATTRIBUTION)];
    const ruleAfter = (refresh: RuleResult[]) =>
      historyOf([
        buildRun("b", { report: reportWith({ models, refresh }) }),
        buildRun("a", { report: reportWith({ models, refresh: [entry] }) }),
      ]).models.find(({ name }) => name === "fct_attribution")?.rule;

    expect(ruleAfter([entry])).toBeDefined();
    expect(ruleAfter([])).toBeUndefined();
    expect(ruleAfter([{ ...entry, state: "builds", rule: null }])).toBeUndefined();
  });

  it("leaves out an old run Dagster lists since someone edited its tags", () => {
    const old = buildRun("old", { report: reportWith({ models: [model(SALES)] }) });
    const history = historyOf([old], { since: at("12:00") });

    expect(history).toMatchObject({ runs: [], models: [], available: false });
  });

  it("says when it lists only some of the attempts", () => {
    const run = buildRun("a", {
      report: reportWith({ models: [model(SALES), model(ATTRIBUTION)] }),
    });

    expect(historyOf([run], { limit: 1 })).toMatchObject({
      truncated: false,
      attemptsTruncated: true,
      models: [{ builds: 1 }, { builds: 1 }],
    });
  });

  it("tells a day apart: which models ran, why attribution did, and how long it took", () => {
    const { models, runs, gap, loads } = buildHistory(BUILD_DAY, DAY);
    const [last, , first] = buildHistory(BUILD_DAY, { ...DAY, model: "fct_attribution" }).attempts;

    expect(models.map(({ name, builds }) => [name, builds])).toEqual([
      ["fct_sales", 7],
      ["fct_attribution", 2],
      ["fct_touchpoints", 1],
      ["stg_orders", 1],
      ["fct_supplier_costs", 0],
    ]);
    // Each model's own builds add up to what the runs say they built.
    expect(models.reduce((total, { builds }) => total + builds, 0)).toBe(
      runs.reduce((total, { counts }) => total + (counts?.built ?? 0), 0),
    );
    expect(gap).toStartWith("1 of 8 project runs left no report");
    expect(loads.map(({ run }) => run)).toEqual([
      "orders-build-8",
      "orders-build-7",
      "orders-build-6",
      "orders-5",
      "orders-4",
      "orders-3",
      "touchpoints-1",
      "orders-2",
      "orders-1",
    ]);
    expect(first?.newLoads.map(({ load }) => load)).toEqual(["orders_load"]);
    expect(last).toMatchObject({
      run: "build-3",
      seconds: 380,
      newLoads: [
        { run: "orders-2" },
        { run: "touchpoints-1", load: "touchpoints_load" },
        { run: "orders-3" },
      ],
    });
  });
});
