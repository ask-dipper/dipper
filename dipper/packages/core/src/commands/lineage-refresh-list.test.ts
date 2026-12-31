// lineage.refresh.list on a synthetic stack: a waiting model isn't up to date, its data is as old as
// what it read, and a rule nothing would meet says so.
import { beforeEach, describe, expect, it } from "bun:test";
import { Value } from "typebox/value";
import { tempFolder } from "../../../../scripts/test/temp-folder.ts";
import type { ModelResults, RuleResult } from "../dagster/model-results.ts";
import type { BuildRuns } from "../dagster/reads.ts";
import { RefreshStandings, type RefreshStanding } from "../lineage/refresh-schema.ts";
import type { RunHistory } from "../loads/run-reader.ts";
import { runCommand } from "../registry.ts";
import { ATTRIBUTION, buildRun, reportWith } from "../test/build-runs.ts";
import { fakeCube } from "../test/fake-cube.ts";
import {
  BUILD,
  CLIENT,
  liveStack,
  LOADS,
  ORDERS,
  refreshContext,
  TOUCHPOINTS,
  writeRefreshRepo,
  type RefreshStack,
} from "../test/refresh-stack.ts";

// It is the afternoon of 18 November in UTC on the synthetic stack.
const fake = fakeCube();
let repoDir: string;

async function repoWith(rules: string): Promise<string> {
  return writeRefreshRepo(await tempFolder(), {
    "client.yaml": CLIENT.replace("sources:", `  model_refresh:\n${rules}sources:`),
  });
}

beforeEach(async () => {
  repoDir = await repoWith(
    "    fct_attribution: { after: [touchpoints_load], max_age_hours: 30 }\n",
  );
});

const entry = (more: Partial<RuleResult> = {}): RuleResult => ({
  model: "fct_attribution",
  id: ATTRIBUTION,
  state: "waiting",
  why: "trigger_not_met",
  rule: { after: ["touchpoints_load"], max_age_hours: 30 },
  waiting_for: ["touchpoints_load"],
  still_due: false,
  period: null,
  read_at: "2026-11-18T09:20:00+00:00",
  loaded: {
    "source.acme.raw.orders": "2026-11-18T09:18:00+00:00",
    "source.acme.raw.touchpoints": "2026-11-18T09:00:00+00:00",
  },
  problem: null,
  ...more,
});

const builds = (...reports: Partial<ModelResults>[]): BuildRuns => ({
  runs: reports.map((more, place) =>
    buildRun(`run-${String(place)}`, { report: reportWith({ cannot_wait: null, ...more }) }),
  ),
  truncated: false,
});

async function standings(stack: RefreshStack = {}): Promise<RefreshStandings> {
  const { context } = await liveStack(fake, repoDir, stack);
  const answer = await runCommand("lineage.refresh.list", {}, context);
  if (!answer.ok) {
    throw new Error(answer.error.message);
  }
  return Value.Parse(RefreshStandings, answer.result);
}
async function standing(stack: RefreshStack): Promise<RefreshStanding> {
  const [first] = (await standings(stack)).rules;
  if (first === undefined) {
    throw new Error("No rule.");
  }
  return first;
}
const codes = ({ problems }: RefreshStanding): string[] => problems.map(({ code }) => code);

describe("lineage.refresh.list", () => {
  it("says a model waits, for what, and how old its data is", async () => {
    expect(await standing({ builds: builds({ refresh: [entry()] }) })).toMatchObject({
      name: "fct_attribution",
      words: "After Touchpoints succeeds",
      state: "waiting",
      text: "It waits for the scheduled refresh of Touchpoints to succeed. Until then it keeps the data of its last build.",
      waitingFor: ["touchpoints_load"],
      oldestData: "2026-11-18T09:00:00.000Z",
      coverage: "known",
      problems: [],
    });
  });

  it("goes by the newest run that says anything of the rule", async () => {
    const built: Partial<RuleResult> = { state: "builds", why: "trigger_met", waiting_for: [] };
    const found = await standing({
      builds: builds({}, { refresh: [entry(built)] }, { refresh: [entry()] }),
    });
    expect(found).toMatchObject({ state: "built", waitingFor: [] });
  });

  it("says a due model whose build or test failed is still due", async () => {
    // Its own build passed here: only the report knows of the test.
    const due: Partial<RuleResult> = { state: "builds", why: "trigger_met", waiting_for: [] };
    const refresh = [entry({ ...due, still_due: true })];
    const found = await standing({ builds: builds({ refresh }) });
    expect(found.state).toBe("failed");
    expect(codes(found)).toEqual(["build_failed"]);
  });

  it("doesn't take what a build did under an earlier rule for this one", async () => {
    const found = await standing({
      builds: builds({ refresh: [entry({ rule: { at: "06:00" } })] }),
    });
    expect(found).toMatchObject({ state: "no_build", waitingFor: [] });
    expect(found.oldestData).toBe("2026-11-18T09:00:00.000Z");
  });

  it("says when a newer run failed before it got to the rule", async () => {
    const { runs } = builds({ refresh: [entry()] });
    const crashed = buildRun("crashed", { status: "failed" });
    const found = await standing({ builds: { runs: [crashed, ...runs], truncated: false } });
    expect(found.state).toBe("waiting");
    expect(codes(found)).toEqual(["builds_failing"]);
  });

  it("still finds old data when no build ran lately", async () => {
    const loaded = {
      "source.acme.raw.orders": "2026-11-01T09:18:00+00:00",
      "source.acme.raw.touchpoints": "2026-11-01T09:00:00+00:00",
    };
    const [before] = builds({ refresh: [entry({ loaded })] }).runs;
    const found = await standing({
      builds: { runs: [], truncated: false, ...(before === undefined ? {} : { before }) },
    });
    expect(codes(found)).toContain("overdue");
  });

  it("counts age from when data was loaded, not from when the model was built", async () => {
    const loaded = {
      "source.acme.raw.orders": "2026-11-18T09:18:00+00:00",
      "source.acme.raw.touchpoints": "2026-11-16T09:00:00+00:00",
    };
    const found = await standing({ builds: builds({ refresh: [entry({ loaded })] }) });
    expect(found.problems).toEqual([
      {
        code: "overdue",
        text: "Past its limit of 30 hours: its Touchpoints data is 53 hours old, counted from when it was loaded.",
      },
    ]);
  });

  const looked = (endedAt: string, more: Partial<RunHistory["runs"][number]> = {}) => ({
    ...{ id: "t", job: "touchpoints_load", status: "succeeded" as const },
    ...{ queuedAt: "2026-11-18T09:00:00.000Z", startedAt: "2026-11-18T09:00:00.000Z", endedAt },
    ...more,
  });
  it.each([
    ["counts", looked("2026-11-18T09:10:00.000Z"), []],
    [
      "doesn't count when it ended after the build read",
      looked("2026-11-18T10:00:00.000Z"),
      ["overdue"],
    ],
    [
      "doesn't count for past days",
      looked("2026-11-18T09:10:00.000Z", { backfill: true }),
      ["overdue"],
    ],
  ])("a load that found nothing new %s", async (_, run, expected) => {
    const loaded = { "source.acme.raw.touchpoints": "2026-11-10T09:00:00+00:00" };
    const found = await standing({
      builds: builds({ refresh: [entry({ loaded })] }),
      past: [run],
    });
    expect(codes(found)).toEqual(expected);
  });

  it("never guesses an age that nothing recorded", async () => {
    const loaded = { "source.acme.raw.orders": null };
    const unknown = await standing({ builds: builds({ refresh: [entry({ loaded })] }) });
    expect(unknown.coverage).toBe("unknown");
    expect(unknown).not.toHaveProperty("oldestData");
    expect(codes(unknown)).toEqual(["coverage_unknown"]);

    const never = await standing({ builds: builds({}) });
    expect(never.state).toBe("no_build");
    expect(codes(never)).toEqual(["coverage_unknown"]);
  });

  it("says when what it follows failed, is off, or is gone", async () => {
    const waiting = builds({ refresh: [entry()] });
    const lastRun = { id: "x", status: "failed" as const };
    const off = TOUCHPOINTS.schedules.map((each) => ({ ...each, on: false }));
    const among = async (touchpoints: Partial<typeof TOUCHPOINTS>) =>
      codes(
        await standing({
          builds: waiting,
          loads: [ORDERS, { ...TOUCHPOINTS, ...touchpoints }, BUILD],
        }),
      );

    expect(await among({ lastRun })).toEqual(["trigger_failed"]);
    expect(await among({ schedules: off })).toEqual(["trigger_off"]);
    expect(codes(await standing({ builds: waiting, loads: [ORDERS, BUILD] }))).toContain(
      "trigger_missing",
    );
    const stopped = { ...BUILD, sensors: [{ name: "s", title: "After loads", on: false }] };
    const loads = [...LOADS.filter(({ name }) => name !== BUILD.name), stopped];
    expect(codes(await standing({ builds: waiting, loads }))).toEqual(["builds_off"]);
  });

  it("passes on why a rule isn't applied or a model was stopped", async () => {
    const said = async (state: RuleResult["state"]) =>
      standing({ builds: builds({ refresh: [entry({ state, problem: "Do this." })] }) });

    expect(await said("stopped")).toMatchObject({
      state: "stopped",
      problems: [{ code: "stopped", text: "Do this." }],
    });
    expect(await said("not_applied")).toMatchObject({
      state: "not_held",
      problems: [{ code: "not_applied", text: "Do this." }],
    });
  });

  it("says when the running stack doesn't hold a saved rule", async () => {
    const context = refreshContext(fake, repoDir, { builds: builds({ refresh: [entry()] }) });
    expect(await runCommand("lineage.refresh.list", {}, context)).toMatchObject({
      result: { rules: [{ state: "not_held", problems: [{ code: "not_in_force" }] }] },
    });
  });

  it("lists a rule whose model is gone, and those with problems first", async () => {
    repoDir = await repoWith(
      "    fct_attribution: { after: [touchpoints_load] }\n    fct_old: { at: '06:00' }\n",
    );
    const { rules } = await standings({ builds: builds({ refresh: [entry()] }) });
    expect(rules.map(({ name }) => name)).toEqual(["fct_old", "fct_attribution"]);
    expect(rules.map(codes)).toEqual([["unknown_model"], []]);
  });

  it("reads nothing where no model has a rule", async () => {
    repoDir = await writeRefreshRepo(await tempFolder());
    expect(await standings()).toEqual({ rules: [] });
  });

  it("is part of what lineage.refresh.get says", async () => {
    const { context } = await liveStack(fake, repoDir, { builds: builds({ refresh: [entry()] }) });
    expect(
      await runCommand("lineage.refresh.get", { model: "fct_attribution" }, context),
    ).toMatchObject({
      result: { standing: { state: "waiting" }, activation: { available: true } },
    });
  });
});
