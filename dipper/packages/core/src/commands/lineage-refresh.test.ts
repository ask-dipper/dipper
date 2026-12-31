// lineage.refresh.get and lineage.refresh.preview on a synthetic stack: what a rule changes down
// every path, what it refuses, and that a preview changes nothing.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "bun:test";
import { Value } from "typebox/value";
import { tempFolder } from "../../../../scripts/test/temp-folder.ts";
import type { Context } from "../command.ts";
import { buildLineage } from "../lineage/build.ts";
import { RefreshChoices, RefreshPreview, type RefreshRule } from "../lineage/refresh-schema.ts";
import { runCommand } from "../registry.ts";
import { memoryWork } from "../kernel/store.ts";
import { withRuns } from "../routines/history.ts";
import { alertRoutine } from "../routines/scenario.ts";
import { memoryRoutines } from "../routines/store.ts";
import { model as built, reportWith, buildRun } from "../test/build-runs.ts";
import { fakeCube } from "../test/fake-cube.ts";
import {
  BUDGET,
  BUILD,
  CLIENT,
  loadOf,
  LOADS,
  ORDERS,
  refreshContext,
  STOCK,
  SUPPLIERS,
  TOUCHPOINTS,
  writeRefreshRepo,
} from "../test/refresh-stack.ts";

const fake = fakeCube();
let repoDir: string;

beforeEach(async () => {
  repoDir = await writeRefreshRepo(await tempFolder());
});

async function preview(
  model: string,
  rule: RefreshRule,
  context: Context = refreshContext(fake, repoDir),
): Promise<RefreshPreview> {
  const answer = await runCommand("lineage.refresh.preview", { model, rule }, context);
  if (!answer.ok) {
    throw new Error(answer.error.message);
  }
  return Value.Parse(RefreshPreview, answer.result);
}

/** Why a command refused, as "code: message". */
async function refusal(name: string, input: object, context?: Context): Promise<string> {
  const answer = await runCommand(name, input, context ?? refreshContext(fake, repoDir));
  return answer.ok ? "" : `${answer.error.code}: ${answer.error.message}`;
}

const codes = ({ findings }: RefreshPreview, level = "blocker"): string[] =>
  findings.filter((each) => each.level === level).map(({ code }) => code);
const changes = ({ effects }: RefreshPreview): Record<string, string> =>
  Object.fromEntries(effects.map(({ node, change }) => [node, change]));

const withClient = async (rules: string): Promise<string> =>
  writeRefreshRepo(await tempFolder(), {
    "client.yaml": CLIENT.replace("sources:", `  model_refresh:\n${rules}sources:`),
  });

describe("lineage.refresh.preview", () => {
  it("builds attribution once after touchpoints, keeps reading orders, and leaves sales alone", async () => {
    const found = await preview("fct_attribution", { after: ["touchpoints_load"] });

    expect(found).toMatchObject({
      ok: true,
      changes: true,
      before: "Automatic, after any load it reads",
      after: "After Touchpoints succeeds",
      timezone: "America/New_York",
      activation: { available: true },
      setting: {
        path: "dbt.model_refresh.fct_attribution",
        yaml: "dbt:\n  model_refresh:\n    fct_attribution:\n      after:\n        - touchpoints_load\n",
      },
    });
    expect(found.next[0]).toBe("2026-11-19T09:00:00.000Z");
    expect(found.timing.join(" ")).toMatch(/Daily at 4:00 AM, America\/New_York/u);
    expect(found.timing.join(" ")).toMatch(/newest data Orders has by then.*refund.*next build/u);
    expect(found.timing.join(" ")).toMatch(/late or failing.*keeps the data of its last build/u);
    expect(changes(found)).toEqual({
      "model:fct_attribution": "less_often",
      "model:fct_channel_summary": "less_often",
      "model:fct_combined": "mixed",
      "cube:attribution": "less_often",
      "cube:combined": "mixed",
      "consumer:app:growth": "less_often",
      "consumer:app:board": "mixed",
    });
    expect(found.effects.at(-1)?.path.slice(0, 2)).toEqual(["fct_attribution", "fct_combined"]);
    expect(found.effects[0]?.loads).toEqual([
      {
        load: "orders_load",
        title: "Orders",
        before: "every 15 minutes",
        after: "daily, up to 25 hours old",
      },
    ]);
    const unchanged = found.unchanged.map(({ node }) => node);
    for (const node of ["model:fct_sales", "cube:sales", "consumer:app:sales-only"]) {
      expect(unchanged).toContain(node);
    }
  });

  it("says an hourly alert would repeat itself, and doesn't take it for a need", async () => {
    const routines = withRuns(memoryRoutines(), memoryWork());
    const alert = alertRoutine("credit-check", "omar@acme.com", "2026-11-01T00:00:00.000Z");
    const sql = "select 1 where attribution_count < 5";
    await routines.create({
      ...{ ...alert, schedule: "0 * * * *" },
      check: { ...alert.check, sql, query: { measures: ["attribution.count"] } },
    });
    const context = { ...refreshContext(fake, repoDir), routines };

    const found = await preview("fct_attribution", { after: ["touchpoints_load"] }, context);
    expect(found.ok).toBe(true);
    const [said] = found.findings.filter(({ code }) => code === "runs_more_often");
    expect(said).toMatchObject({ level: "warning", node: "consumer:routine:credit-check" });
    expect(said?.text).toMatch(/runs hourly .*doesn't show it needs newer data/u);
  });

  it("plans purchasing at a set time from live stock and a daily file", async () => {
    const found = await preview("fct_plan", { at: "07:30", weekdays: [1, 2, 3, 4, 5] });

    expect(found).toMatchObject({ ok: true, after: "At 7:30 AM on weekdays" });
    // Wednesday, Thursday and Friday have passed 7:30 or come next: the weekend is left out.
    expect(found.next).toEqual([
      "2026-11-19T12:30:00.000Z",
      "2026-11-20T12:30:00.000Z",
      "2026-11-23T12:30:00.000Z",
    ]);
    expect(found.effects[0]?.loads).toEqual([
      {
        load: "stock_load",
        title: "Live stock",
        before: "every 15 minutes",
        after: "every 3 days or less, up to 73 hours old",
      },
      {
        load: "suppliers_load",
        title: "Supplier file",
        before: "daily",
        after: "every 3 days or less, up to 74 hours old",
      },
    ]);
  });

  it("follows two daily loads by the date they share", async () => {
    const stock = loadOf("stock_load", "Live stock", [
      {
        ...SUPPLIERS.schedules[0],
        name: "s",
        title: "Refresh",
        when: "Daily at 9:00 PM",
        cron: "0 21 * * *",
        on: true,
      },
    ]);
    const context = refreshContext(fake, repoDir, {
      loads: [ORDERS, TOUCHPOINTS, stock, SUPPLIERS, BUDGET, BUILD],
    });
    const found = await preview("fct_plan", { after: ["stock_load", "suppliers_load"] }, context);

    expect(found).toMatchObject({
      ok: true,
      after: "After Live stock and Supplier file all succeed for the same date",
    });
    expect(found.next[0]).toBe("2026-11-20T02:00:00.000Z");
  });

  it.each<[string, string, RefreshRule, string]>([
    ["a load it doesn't read", "fct_sales", { after: ["touchpoints_load"] }, "not_upstream"],
    ["a load that doesn't exist", "fct_sales", { after: ["nope_load"] }, "unknown_load"],
    ["the build itself", "fct_sales", { after: ["dbt_build"] }, "cycle"],
    ["a load with no schedule", "fct_budget", { after: ["budget_load"] }, "load_off"],
    [
      "loads that share no single refresh a date",
      "fct_plan",
      { after: ["stock_load", "suppliers_load"] },
      "ambiguous_date",
    ],
    ["a view", "fct_recent", { after: ["orders_load"] }, "unsupported_model"],
    ["a model built in batches", "fct_batches", { after: ["orders_load"] }, "unsupported_model"],
    [
      "a model stored in a way nobody can tell",
      "fct_unsaid",
      { after: ["orders_load"] },
      "unsupported_model",
    ],
    [
      "an incremental model of unknown reach",
      "fct_events",
      { after: ["touchpoints_load"] },
      "reread_unknown",
    ],
    [
      "an incremental model that reads too little again",
      "fct_events",
      { after: ["touchpoints_load"], rereadDays: 1 },
      "reread_too_short",
    ],
    ["days to read again on a table", "fct_sales", { at: "06:00", rereadDays: 3 }, "reread_unused"],
    [
      "a limit on age the rule can't keep",
      "fct_attribution",
      { after: ["touchpoints_load"], maxAgeHours: 12 },
      "too_old",
    ],
  ])("refuses %s, and says what to do", async (_, model, rule, code) => {
    const found = await preview(model, rule);

    expect(codes(found)).toEqual([code]);
    expect(found.ok).toBe(false);
  });

  it("reads how a model is stored from its last build when its files don't say", async () => {
    const report = reportWith({ models: [built("model.acme.fct_unsaid", { kind: "table" })] });
    const context = refreshContext(fake, repoDir, {
      builds: { runs: [buildRun("a", { report })], truncated: false },
    });

    expect((await preview("fct_unsaid", { at: "06:00" }, context)).ok).toBe(true);
  });

  it("warns when an incremental model could miss one refresh too many", async () => {
    const found = await preview("fct_events", { after: ["touchpoints_load"], rereadDays: 2 });

    expect(found.ok).toBe(true);
    expect(codes(found, "warning")).toEqual(["reread_tight"]);
  });

  it("refuses when loads are off, unlisted, or builds don't follow them", async () => {
    const off = loadOf("touchpoints_load", "Touchpoints", [
      ...TOUCHPOINTS.schedules.map((schedule) => ({ ...schedule, on: false })),
    ]);
    const stopped = { ...BUILD, sensors: [{ name: "s", title: "After loads", on: false }] };
    const rule = { after: ["touchpoints_load"] };
    const among = (loads: typeof LOADS) => refreshContext(fake, repoDir, { loads });

    expect(codes(await preview("fct_attribution", rule, among([ORDERS, off, BUILD])))).toEqual([
      "load_off",
    ]);
    expect(
      codes(await preview("fct_attribution", rule, among([ORDERS, TOUCHPOINTS, STOCK, stopped]))),
    ).toEqual(["builds_off"]);
    const { loads: _, ...unlisted } = among(LOADS);
    expect(codes(await preview("fct_attribution", rule, unlisted))).toEqual(["loads_unknown"]);
  });

  it("calls out a stated limit further down, and not how often something is looked at", async () => {
    const dir = await withClient("    fct_channel_summary: { max_age_hours: 6 }\n");
    const found = await preview(
      "fct_attribution",
      { after: ["touchpoints_load"] },
      refreshContext(fake, dir),
    );

    expect(found.findings.filter(({ level }) => level === "conflict")).toEqual([
      {
        level: "conflict",
        code: "older_than_stated",
        node: "model:fct_channel_summary",
        text: "fct_channel_summary's data may be at most 6 hours old, and it would get up to 25 hours old.",
      },
    ]);
  });

  it("returns a model to Automatic, and says when nothing would change", async () => {
    const dir = await withClient("    fct_attribution: { after: [touchpoints_load] }\n");
    const context = refreshContext(fake, dir);

    const back = await preview("fct_attribution", {}, context);
    expect(back).toMatchObject({ ok: true, changes: true, next: [] });
    expect(back.setting).toEqual({ path: "dbt.model_refresh.fct_attribution" });
    expect(changes(back)).toMatchObject({
      "model:fct_attribution": "more_often",
      "consumer:app:board": "more_often",
    });
    expect(
      (await preview("fct_attribution", { after: ["touchpoints_load"] }, context)).changes,
    ).toBe(false);
  });

  it("warns that data may wait at two models in turn", async () => {
    const dir = await withClient("    fct_combined: { at: '08:00' }\n");
    const found = await preview(
      "fct_attribution",
      { after: ["touchpoints_load"] },
      refreshContext(fake, dir),
    );

    expect(found.findings.find(({ code }) => code === "waits_twice")?.node).toBe(
      "model:fct_combined",
    );
  });

  it("says what it can't see the same way, whether or not something is hidden", async () => {
    const rule = { after: ["touchpoints_load"] };
    const some = await preview("fct_attribution", rule);
    const all = await preview(
      "fct_attribution",
      rule,
      refreshContext(fake, repoDir, { cubes: ["sales", "attribution", "combined", "hidden"] }),
    );

    expect(JSON.stringify(some)).not.toMatch(/hidden|private/iu);
    expect(changes(all)["consumer:app:private"]).toBe("less_often");
    expect(some.findings).toEqual(all.findings);
    expect(codes(some, "gap")).toEqual(["others_unseen"]);
  });

  it("says a load with no regular times leaves the age unknown", async () => {
    const found = await preview("fct_budget", { at: "06:00" });

    expect(codes(found, "gap")).toEqual(["unknown_times", "others_unseen"]);
    expect(found.effects[0]).toMatchObject({ change: "less_often" });
  });

  it("changes no file, and gives the same version for the same preview", async () => {
    const read = async () =>
      Promise.all(
        (await readdir(repoDir, { recursive: true, withFileTypes: true }))
          .filter((entry) => entry.isFile())
          .map(({ parentPath, name }) => join(parentPath, name))
          .toSorted()
          .map(async (path) => [path, await readFile(path, "utf8")]),
      );
    const before = await read();
    const rule = { after: ["touchpoints_load"] };
    const later = {
      ...refreshContext(fake, repoDir),
      now: () => new Date("2026-11-18T15:31:00.000Z"),
    };

    const [one, other] = [
      await preview("fct_attribution", rule),
      await preview("fct_attribution", rule, later),
    ];
    expect(other.version).toBe(one.version);
    expect((await preview("fct_attribution", { at: "06:00" })).version).not.toBe(one.version);
    expect(await read()).toEqual(before);
    expect(fake.queries).toEqual([]);
  });

  it.each([
    [{ after: ["orders_load"], at: "06:00" }, /not both/u],
    [{ weekdays: [1] }, /time of day/u],
    [{ rereadDays: 3 }, /loads to follow/u],
  ])("refuses settings that don't go together: %j", async (rule, message) => {
    const said = await refusal("lineage.refresh.preview", { model: "fct_sales", rule });
    expect(said).toMatch(/^invalid_input/u);
    expect(said).toMatch(message);
  });

  it("points at the right place for a raw table, a cube, and a name it doesn't know", async () => {
    const said = async (model: string) => refusal("lineage.refresh.preview", { model, rule: {} });

    expect(await said("raw:raw/orders")).toContain("load.schedule.preview");
    expect(await said("cube:sales")).toContain("a model it reads");
    expect(await said("nope")).toMatch(/^not_found/u);
  });

  it("is for developers", async () => {
    const context = refreshContext(fake, repoDir, { email: "li@acme.com" });
    expect(await refusal("lineage.refresh.get", { model: "fct_sales" }, context)).toMatch(
      /^forbidden/u,
    );
  });
});

describe("how old data gets", () => {
  const SUPPLIED = {
    "transform/models/marts/fct_supplied.sql":
      "{{ config(materialized='table') }}\nselect * from {{ source('raw', 'suppliers') }}",
    "transform/models/marts/fct_supplied_too.sql":
      "{{ config(materialized='table') }}\nselect * from {{ ref('fct_supplied') }} cross join {{ source('raw', 'suppliers') }}",
  };
  const supplied = async () =>
    refreshContext(fake, await writeRefreshRepo(await tempFolder(), SUPPLIED));

  it("counts from when the load runs: an hour before it is nearly two days", async () => {
    const context = await supplied();
    const early = await preview("fct_supplied", { at: "05:00", maxAgeHours: 30 }, context);
    expect(codes(early)).toEqual(["too_old"]);
    expect(early.findings[0]?.text).toContain("up to 47 hours old");
    expect((await preview("fct_supplied", { at: "07:00", maxAgeHours: 30 }, context)).ok).toBe(
      true,
    );
  });

  it("finds two ages between tables that are both daily", async () => {
    const found = await preview("fct_supplied", { at: "05:00" }, await supplied());
    expect(changes(found)).toMatchObject({
      "model:fct_supplied": "older",
      "model:fct_supplied_too": "mixed",
    });
    expect(found.unchanged.map(({ node }) => node)).toEqual(["model:fct_plan"]);

    const dir = await withClient("    fct_sales: { at: '18:00' }\n");
    const rule = { after: ["touchpoints_load"] };
    const both = await preview("fct_attribution", rule, refreshContext(fake, dir));
    expect(changes(both)["model:fct_combined"]).toBe("less_often");
    expect(both.effects.find(({ node }) => node === "model:fct_combined")?.reason).toContain(
      "still reads two ages",
    );
  });

  it("refuses to hold rows back from an incremental model that may leave them out", async () => {
    const files = {
      "transform/models/marts/fct_down.sql":
        "{{ config(pre_hook=my_hook(), materialized='incremental') }}\nselect * from {{ ref('fct_attribution') }}",
    };
    const weekly: RefreshRule = { at: "06:00", weekdays: [1] };
    const found = await preview(
      "fct_attribution",
      weekly,
      refreshContext(fake, await writeRefreshRepo(await tempFolder(), files)),
    );
    expect(found.findings.find(({ code }) => code === "incremental_after")).toMatchObject({
      level: "blocker",
      node: "model:fct_down",
    });
    const withDays = async (days: number, more = "") => {
      const rules = `    fct_down: { after: [orders_load], reread_days: ${String(days)} }\n${more}`;
      const client = CLIENT.replace("sources:", `  model_refresh:\n${rules}sources:`);
      const dir = await writeRefreshRepo(await tempFolder(), { ...files, "client.yaml": client });
      return refreshContext(fake, dir);
    };
    expect(codes(await preview("fct_attribution", weekly, await withDays(3)))).toEqual([
      "incremental_after",
    ]);
    const safe = await preview("fct_attribution", weekly, await withDays(30));
    expect(safe.ok).toBe(true);
    // Its days going away would undo the rule upstream, though it can always be Automatic.
    const both = await withDays(30, "    fct_attribution: { after: [touchpoints_load] }\n");
    const gone = await preview("fct_down", {}, both);
    expect(gone.ok).toBe(true);
    expect(codes(gone, "warning")).toContain("rule_upstream");
  });

  it("refuses while a model downstream is stored in a way that may leave rows out", async () => {
    const reader = async (config: string) =>
      writeRefreshRepo(repoDir, {
        "transform/models/marts/fct_custom.sql": `{{ config(${config}) }}\nselect * from {{ ref('fct_attribution') }}`,
      });
    await reader("materialized='append_only'");
    const refused = await preview("fct_attribution", { after: ["touchpoints_load"] });
    expect(refused).toMatchObject({ ok: false });
    const blocked = refused.findings.filter(({ level }) => level === "blocker");
    expect(blocked.map(({ node }) => node)).toEqual(["model:fct_custom"]);

    await reader("tags=['x']");
    const unsure = await preview("fct_attribution", { after: ["touchpoints_load"] });
    expect(unsure.findings.map(({ code }) => code)).toContain("kind_unknown");
  });

  it("limits the age of a stored model only", async () => {
    const rule = { maxAgeHours: 48 };
    expect(await preview("fct_recent", rule)).toMatchObject({ ok: false });
    expect(await preview("fct_events", rule)).toMatchObject({ ok: true });
  });

  it("never takes an incremental model for a table", async () => {
    const report = reportWith({ models: [built("model.acme.fct_sales", { kind: "incremental" })] });
    const context = refreshContext(fake, repoDir, {
      builds: { runs: [buildRun("a", { report })], truncated: false },
    });
    expect(codes(await preview("fct_sales", { at: "06:00" }, context))).toEqual(["reread_unknown"]);

    const dir = await writeRefreshRepo(await tempFolder(), {
      "transform/models/marts/schema.yml":
        "models:\n  - name: fct_unsaid\n    config: { materialized: incremental }\n",
    });
    expect(codes(await preview("fct_unsaid", { at: "06:00" }, refreshContext(fake, dir)))).toEqual([
      "reread_unknown",
    ]);
  });

  it("says nothing of what changes is known while Dagster is away, not that nothing changes", async () => {
    const { loads: _, dagster: __, ...away } = refreshContext(fake, repoDir);
    const found = await preview("fct_attribution", { at: "06:00", weekdays: [1] }, away);

    expect(codes(found, "gap")).toEqual(["loads_unknown", "others_unseen"]);
    expect(changes(found)).toMatchObject({
      "model:fct_combined": "unknown",
      "consumer:app:board": "unknown",
    });
  });

  it("warns of a repeated alert only when none of its data is newer", async () => {
    const dir = await withClient("    fct_attribution: { after: [touchpoints_load] }\n");
    const routines = withRuns(memoryRoutines(), memoryWork());
    const alert = alertRoutine("credit-check", "omar@acme.com", "2026-11-01T00:00:00.000Z");
    await routines.create({
      ...{ ...alert, schedule: "0 * * * *" },
      check: { ...alert.check, sql: "select 1", query: { measures: ["attribution.count"] } },
    });
    const found = await preview("fct_attribution", {}, { ...refreshContext(fake, dir), routines });
    expect(changes(found)["consumer:routine:credit-check"]).toBe("more_often");
    expect(codes(found, "warning")).toEqual([]);
  });

  it.each(["2026-08-18", "2026-10-18", "2027-02-18"])(
    "judges a load near midnight the same way in any season: %s",
    async (day) => {
      const suppliers = loadOf("suppliers_load", "Supplier file", [
        ...SUPPLIERS.schedules.map((each) => ({ ...each, cron: "30 4 * * *", timeZone: "UTC" })),
      ]);
      const stock = loadOf("stock_load", "Live stock", [
        ...SUPPLIERS.schedules.map((each) => ({ ...each, cron: "0 21 * * *" })),
      ]);
      const context = {
        ...refreshContext(fake, repoDir, { loads: [ORDERS, stock, suppliers, BUILD] }),
        now: () => new Date(`${day}T15:00:00.000Z`),
      };
      const found = await preview("fct_plan", { after: ["stock_load", "suppliers_load"] }, context);
      expect(codes(found)).toEqual(["ambiguous_date"]);
      expect(found.findings[0]?.text).toContain("clocks change");
    },
  );
});

describe("lineage.refresh.get", () => {
  it("gives the rule now and the loads one could follow", async () => {
    const dir = await withClient(
      "    fct_budget: { at: '06:00', weekdays: [1], max_age_hours: 200 }\n",
    );
    const context = refreshContext(fake, dir);
    const answer = await runCommand("lineage.refresh.get", { model: "fct_budget" }, context);
    if (!answer.ok) {
      throw new Error(answer.error.message);
    }
    const found = Value.Parse(RefreshChoices, answer.result);

    expect(found).toMatchObject({
      node: "model:fct_budget",
      rule: { at: "06:00", weekdays: [1], maxAgeHours: 200 },
      words: "At 6:00 AM on Monday",
      kind: "table",
    });
    const loads = new Map(found.loads.map((load) => [load.load, load]));
    expect(loads.get("orders_load")).toMatchObject({ on: true, when: "Every 15 minutes" });
    expect(loads.get("orders_load")?.problem).toBeUndefined();
    expect(loads.get("budget_load")).toMatchObject({ on: false, when: "By hand" });
    expect(loads.get("budget_load")?.problem).toContain("no schedule");
  });

  it("shows the rule in lineage.get, and says when client.yaml holds one it can't read", async () => {
    const dir = await withClient("    fct_sales: { at: '06:00' }\n");
    const graph = await buildLineage(refreshContext(fake, dir));
    expect(graph.nodes.find(({ id }) => id === "model:fct_sales")?.refresh).toEqual({
      rule: "own_rule",
      on: true,
      when: ["At 6:00 AM daily"],
    });

    const wrong = refreshContext(fake, await withClient("    fct_sales: { every: 5 }\n"));
    expect(await runCommand("lineage.get", {}, wrong)).toMatchObject({ ok: true });
  });

  it.each(["{ every: 5 }", "{ at: 10:30 }", "{ maxAgeHours: 30 }", "{}"])(
    "refuses what Dipper Connectors would: %s",
    async (entry) => {
      const wrong = refreshContext(fake, await withClient(`    fct_sales: ${entry}\n`));
      expect(await refusal("lineage.refresh.get", { model: "fct_sales" }, wrong)).toContain(
        "dbt.model_refresh.fct_sales",
      );
    },
  );
});
