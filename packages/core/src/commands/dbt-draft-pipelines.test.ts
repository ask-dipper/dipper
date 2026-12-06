// dbt.draft on a client Pipelines builds: the draft writes what Pipelines' model checks ask for
// into the YAML, and Pipelines' rules check (dbt/rules-check.ts) names every one a draft breaks, on the draft it saves all the same.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Context } from "../command.ts";
import { dagsterChecks } from "../dagster/client.ts";
import { jobReplies, startFakeDagster, type FakeDagster } from "../dagster/fake.ts";
import checkPassed from "../dagster/fixtures/check-passed.json" with { type: "json" };
import checkQueued from "../dagster/fixtures/check-queued.json" with { type: "json" };
import checkRulesFailed from "../dagster/fixtures/check-rules-failed.json" with { type: "json" };
import listing from "../dagster/fixtures/listing-dbt-rules.json" with { type: "json" };
import started from "../dagster/fixtures/started.json" with { type: "json" };
import type { DbtDraftBody } from "../dbt/draft.ts";
import { memoryDrafts } from "../drafts/store.ts";
import { runCommand } from "../registry.ts";
import { repoWithMarts } from "../test/cube-repo.ts";
import { contextIn } from "./client-repo.ts";
import { runRules, RulesResult } from "../dbt/rules-check.ts";
import { git } from "../repo/git.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const OMAR = "omar@acme.com";

/** A mart with an id, a timestamp, a date, and money, declared as Pipelines asks. */
const ORDERS = {
  model: "fct_shop_orders",
  description: "One row per order.",
  owner: "Finance",
  key: ["shopify_order_id"],
  sql: "select 1 as shopify_order_id",
  columns: [
    {
      name: "shopify_order_id",
      description: "Shopify's id for the order.",
      type: "number(38,0)",
      pii: false,
      unique: true,
      notNull: true,
      identity: { kind: "source", source: "shopify" },
    },
    {
      name: "ordered_at",
      description: "When the order was placed.",
      type: "timestamp_ntz",
      pii: false,
      temporal: { kind: "instant" },
    },
    {
      name: "order_date",
      description: "The day the order was placed, in Pacific time.",
      type: "date",
      pii: false,
      temporal: { kind: "derived_date", instant: "ordered_at", timezone: "America/Los_Angeles" },
    },
    {
      name: "net_amount",
      description: "What the order brought in after discounts.",
      type: "number(18,2)",
      pii: false,
      currency: "currency_code",
    },
    { name: "currency_code", description: "The order's currency.", type: "varchar", pii: false },
  ],
};

/** The same mart with only what dbt.draft asked for before: descriptions, types, and pii. */
const BARE = {
  model: ORDERS.model,
  description: ORDERS.description,
  sql: ORDERS.sql,
  columns: ORDERS.columns.map(({ name, description, type, pii }) => ({
    name,
    description,
    type: name === "net_amount" ? "float" : type,
    pii,
  })),
};

const Drafted = Type.Object({
  result: Type.Object({
    files: Type.Array(Type.Object({ file: Type.String(), text: Type.String() })),
  }),
});

let repoDir: string;
let context: Context;
let dagster: FakeDagster;

beforeEach(async () => {
  repoDir = await repoWithMarts();
  dagster = await startFakeDagster();
  context = {
    ...contextIn(repoDir, OMAR, CUBE),
    draftStores: { dbt: memoryDrafts<DbtDraftBody>() },
  };
});

afterEach(() => {
  dagster.close();
});

/** The run started.json launched, as Dagster lists it once it has run, from a recorded check. */
function rulesRun(recorded: typeof checkPassed | typeof checkRulesFailed | typeof checkQueued) {
  const [run] = recorded.data.runsOrError.results;
  const runId = started.data.launchRun.run.runId;
  return {
    body: { data: { runsOrError: { ...recorded.data.runsOrError, results: [{ ...run, runId }] } } },
  };
}

/** The same, for a check that stopped because dbt couldn't parse the project. */
function parseFailed(missing = "node named 'stg_missing'") {
  const [run] = checkRulesFailed.data.runsOrError.results;
  const events = run?.eventConnection.events.map((event) =>
    "failureMetadata" in event
      ? {
          ...event,
          failureMetadata: {
            description: `dagster._core.definitions.events.Failure: dbt parse failed with exit code 2: Model 'model.acme.fct_shop_orders' depends on a ${missing} which was not found`,
            metadataEntries: [{ __typename: "TextMetadataEntry", label: "step", text: "parse" }],
          },
        }
      : event,
  );
  const runId = started.data.launchRun.run.runId;
  const results = [{ ...run, runId, eventConnection: { ...run?.eventConnection, events } }];
  return { body: { data: { runsOrError: { __typename: "Runs", results } } } };
}

const Ruled = Type.Object({ result: Type.Object({ rules: RulesResult }) });

/** The rules check dbt.draft returned. */
const rulesOf = (envelope: unknown) =>
  Value.Check(Ruled, envelope) ? envelope.result.rules : undefined;

/** Context where Pipelines builds the project and its Dagster runs the rules check. */
const withDagster = (): Context => ({ ...context, dbtChecks: dagsterChecks(dagster.url) });

const pipelinesBuildsIt = async () =>
  writeFile(join(repoDir, "client.yaml"), "version: 1\nwarehouse: snowflake\n");

describe("dbt.draft on a client Pipelines builds", () => {
  it("writes the key and each column's meaning into the YAML", async () => {
    await pipelinesBuildsIt();
    const drafted = await runCommand("dbt.draft", ORDERS, context);
    expect(drafted).toMatchObject({ ok: true });
    const yaml = Value.Check(Drafted, drafted) ? drafted.result.files[1]?.text : undefined;
    expect(yaml).toContain("grain: One row per order.");
    expect(yaml).toContain("owner: Finance");
    expect(yaml).toContain("shopify_order_id");
    expect(yaml).toMatch(/key:\s*(\[\s*shopify_order_id\s*\]|\n\s+- shopify_order_id)/);
    expect(yaml).toContain("identity: { kind: source, source: shopify }");
    expect(yaml).toContain("temporal: { kind: instant, timezone: UTC }");
    expect(yaml).toContain(
      "kind: derived_date, instant: ordered_at, timezone: America/Los_Angeles",
    );
    expect(yaml).toContain("currency: { column: currency_code }");
  });

  it("gives a composite key a test over it", async () => {
    await pipelinesBuildsIt();
    const [id, ordered, date, ...rest] = ORDERS.columns;
    const columns = [id, ordered, { ...date, notNull: true }, ...rest];
    const both = { ...ORDERS, key: ["shopify_order_id", "order_date"], columns };
    const drafted = await runCommand("dbt.draft", both, context);
    expect(drafted).toMatchObject({ ok: true });
    expect(JSON.stringify(drafted)).toContain("unique_combination");
    expect(JSON.stringify(drafted)).toContain("fct_shop_orders_unique_key");
  });

  it("names ref() for a cleaned table where Pipelines builds the project, and saves nothing", async () => {
    await pipelinesBuildsIt();
    const sql =
      "select order_id as shopify_order_id from {{ source('staging', 'stg_shop__orders') }}";
    const refused = await runCommand("dbt.draft", { ...ORDERS, sql }, context);
    expect(JSON.stringify(refused)).toContain("{{ ref('stg_shop__orders') }}");
    await expect(runCommand("draft.list", { kind: "dbt" }, context)).resolves.toEqual({
      ok: true,
      result: [],
    });
    const reffed = "select order_id as shopify_order_id from {{ ref('stg_shop__orders') }}";
    await expect(
      runCommand("dbt.draft", { ...ORDERS, sql: reffed }, context),
    ).resolves.toMatchObject({ ok: true });
  });

  it("takes the owner dbt_project.yml sets for the model's folder", async () => {
    await pipelinesBuildsIt();
    await writeFile(
      join(repoDir, "transform", "dbt_project.yml"),
      "name: acme\nmodels:\n  acme:\n    +meta:\n      owner: Acme\n",
    );
    const unowned = Object.fromEntries(Object.entries(ORDERS).filter(([key]) => key !== "owner"));
    const drafted = await runCommand("dbt.draft", unowned, context);
    expect(drafted).toMatchObject({ ok: true });
    const yaml = Value.Check(Drafted, drafted) ? drafted.result.files[1]?.text : undefined;
    expect(yaml).not.toContain("owner:");
  });

  it("writes the grain from the description when the draft gives none", async () => {
    const drafted = await runCommand("dbt.draft", BARE, context);
    const yaml = Value.Check(Drafted, drafted) ? drafted.result.files[1]?.text : undefined;
    expect(yaml).toContain("grain: One row per order.");
  });
});

describe("Pipelines' rules check on dbt.draft", () => {
  it("runs dbt_rules on the draft's commit and saves the draft when every check passes", async () => {
    await pipelinesBuildsIt();
    const head = await git(repoDir, ["rev-parse", "HEAD"]);
    dagster.replies.push(
      ...jobReplies(listing, "dbt_rules"),
      { body: started },
      rulesRun(checkPassed),
    );

    const drafted = await runCommand("dbt.draft", ORDERS, withDagster());

    expect(drafted).toMatchObject({
      ok: true,
      result: { version: 1, rules: { id: started.data.launchRun.run.runId, status: "succeeded" } },
    });
    const commit = await git(repoDir, ["rev-parse", "dipper/dbt-check/fct_shop_orders"]);
    expect(await git(repoDir, ["rev-parse", "HEAD"])).toBe(head);
    expect(dagster.received[2]?.variables).toMatchObject({
      params: {
        selector: { jobName: "dbt_rules" },
        runConfigData: {
          ops: { check_dbt_rules: { config: { ref: commit.trim(), name: "fct_shop_orders" } } },
        },
      },
    });
    expect(dagster.received[3]?.variables).toEqual({
      filter: {
        pipelineName: "dbt_rules",
        tags: [{ key: "dipper/dbt-draft", value: "fct_shop_orders" }],
      },
    });
  });

  it("saves a draft the model checks refuse, and returns every problem they name", async () => {
    await pipelinesBuildsIt();
    dagster.replies.push(
      ...jobReplies(listing, "dbt_rules"),
      { body: started },
      rulesRun(checkRulesFailed),
    );

    const drafted = await runCommand("dbt.draft", BARE, withDagster());

    expect(drafted).toMatchObject({
      ok: true,
      result: { version: 1, rules: { status: "failed", step: "rules" } },
    });
    const rules = rulesOf(drafted);
    expect(rules?.problems?.length).toBeGreaterThan(1);
    expect(rules?.fix).toContain("Pipelines' model checks refused this draft");
    expect(rules?.fix).toContain("model.acme.fct_returns: declare meta owner");
    expect(rules?.fix).toContain(
      "model.acme.fct_returns.refund_id: declare boolean config.meta.pii",
    );
    await expect(runCommand("draft.list", { kind: "dbt" }, context)).resolves.toMatchObject({
      result: [{ kind: "dbt", name: BARE.model, version: 1 }],
    });
  });

  it("saves a draft dbt can't parse, and returns dbt's own error", async () => {
    await pipelinesBuildsIt();
    dagster.replies.push(...jobReplies(listing, "dbt_rules"), { body: started }, parseFailed());

    const drafted = await runCommand("dbt.draft", ORDERS, withDagster());

    expect(drafted).toMatchObject({
      ok: true,
      result: { version: 1, rules: { status: "failed", step: "parse" } },
    });
    expect(rulesOf(drafted)?.fix).toContain("dbt couldn't parse the project with this draft");
    expect(rulesOf(drafted)?.fix).toContain("depends on a node named 'stg_missing'");
  });

  it("names the sources the project declares when a draft reads one it doesn't", async () => {
    await pipelinesBuildsIt();
    const sources = "sources:\n  - name: helpdesk\n    tables:\n      - name: tickets\n";
    await writeFile(join(repoDir, "transform/models/_helpdesk__sources.yml"), sources);
    const missing = parseFailed("source named 'google_sheets.item_master'");
    dagster.replies.push(...jobReplies(listing, "dbt_rules"), { body: started }, missing);

    const drafted = await runCommand("dbt.draft", ORDERS, withDagster());

    expect(drafted).toMatchObject({ ok: true, result: { rules: { step: "parse" } } });
    expect(rulesOf(drafted)?.fix).toContain(
      "which was not found. The project declares no source named google_sheets.item_master. It declares helpdesk.tickets. source.declare",
    );
    expect(rulesOf(drafted)?.fix).toContain("returns the source() to read each with.");
  });

  it("returns the rules check's run when it is still going as the wait runs out", async () => {
    await pipelinesBuildsIt();
    dagster.replies.push(
      ...jobReplies(listing, "dbt_rules"),
      { body: started },
      rulesRun(checkQueued),
    );

    const run = await runRules(
      withDagster(),
      { model: "fct_shop_orders", name: "fct_shop_orders", files: [] },
      0,
    );

    expect(run).toMatchObject({ id: started.data.launchRun.run.runId, status: "queued" });
  });

  it("runs no rules check for a client Pipelines doesn't build", async () => {
    await expect(runCommand("dbt.draft", BARE, withDagster())).resolves.toMatchObject({ ok: true });
    expect(dagster.received).toEqual([]);
  });
});
