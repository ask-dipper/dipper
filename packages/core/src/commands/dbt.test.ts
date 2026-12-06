import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Context } from "../command.ts";
import { dagsterChecks } from "../dagster/client.ts";
import { jobReplies, startFakeDagster, type FakeDagster } from "../dagster/fake.ts";
import checkFailed from "../dagster/fixtures/check-failed.json" with { type: "json" };
import checkRulesFailed from "../dagster/fixtures/check-rules-failed.json" with { type: "json" };
import checkNone from "../dagster/fixtures/check-none.json" with { type: "json" };
import checkPassed from "../dagster/fixtures/check-passed.json" with { type: "json" };
import listing from "../dagster/fixtures/listing-dbt-check.json" with { type: "json" };
import started from "../dagster/fixtures/started.json" with { type: "json" };
import type { DbtDraftBody } from "../dbt/draft.ts";
import { memoryDrafts } from "../drafts/store.ts";
import { runCommand } from "../registry.ts";
import { git } from "../repo/git.ts";
import { contextIn, supportContext } from "./client-repo.ts";
import { repoWithMarts } from "../test/cube-repo.ts";
import { scratchName } from "../dbt/draft-checks.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };

const RETURNS = {
  model: "fct_returns",
  description: "One row per returned order line.",
  sql: "select refund_id, order_id, amount\nfrom {{ ref('fct_refunds') }}\nwhere amount > 0",
  columns: [
    {
      name: "refund_id",
      description: "The refund.",
      type: "bigint",
      pii: false,
      unique: true,
      notNull: true,
    },
    {
      name: "order_id",
      description: "The order.",
      type: "bigint",
      pii: false,
      references: { model: "fct_orders", column: "order_id" },
    },
    { name: "amount", description: "The money given back.", type: "decimal(18,2)", pii: false },
  ],
};

let repoDir: string;
let dagster: FakeDagster;
let drafts: ReturnType<typeof memoryDrafts<DbtDraftBody>>;

beforeEach(async () => {
  repoDir = await repoWithMarts();
  dagster = await startFakeDagster();
  drafts = memoryDrafts<DbtDraftBody>();
});

afterEach(() => {
  dagster.close();
});

/** A person's context in the repo, sharing the drafts and the fake Dagster. */
const as = (email: string): Context => ({
  ...contextIn(repoDir, email, CUBE),
  draftStores: { dbt: drafts },
  dbtChecks: dagsterChecks(dagster.url),
});

const OMAR = "omar@acme.com";

const Drafted = Type.Object({
  result: Type.Object({
    files: Type.Array(Type.Object({ file: Type.String(), text: Type.String() })),
  }),
});
const Checked = Type.Object({ result: Type.Object({ commit: Type.String() }) });

/** A time in a recorded reply, in seconds, as an ISO instant. */
const instant = (seconds = 0): string => new Date(seconds * 1000).toISOString();

/** The files dbt.draft returned. */
const filesOf = (envelope: unknown) =>
  Value.Check(Drafted, envelope) ? envelope.result.files : [];

describe("dbt.draft", () => {
  it("saves a new model's draft and returns the files publishing would write", async () => {
    const drafted = await runCommand("dbt.draft", RETURNS, as(OMAR));
    expect(drafted).toMatchObject({
      ok: true,
      result: { model: "fct_returns", changes: false, refs: ["fct_refunds"], sources: [] },
    });
    expect(filesOf(drafted)).toEqual([
      {
        file: "transform/models/marts/fct_returns.sql",
        text: `${RETURNS.sql}\n`,
      },
      {
        file: "transform/models/marts/fct_returns.yml",
        text: `models:
  - name: fct_returns
    description: One row per returned order line.
    config:
      meta:
        grain: One row per returned order line.
    columns:
      - name: refund_id
        description: The refund.
        data_type: bigint
        config: { meta: { pii: false } }
        data_tests: [unique, not_null]
      - name: order_id
        description: The order.
        data_type: bigint
        config: { meta: { pii: false } }
        data_tests:
          - relationships:
              arguments:
                to: ref('fct_orders')
                field: order_id
      - name: amount
        description: The money given back.
        data_type: decimal(18,2)
        config: { meta: { pii: false } }
`,
      },
    ]);
    await expect(runCommand("draft.list", { kind: "dbt" }, as(OMAR))).resolves.toMatchObject({
      ok: true,
      result: [{ kind: "dbt", name: "fct_returns", by: OMAR, version: 1 }],
    });
  });

  it("takes column names and types in any case, as Snowflake writes them", async () => {
    const drafted = await runCommand(
      "dbt.draft",
      {
        ...RETURNS,
        key: ["REFUND_ID"],
        columns: [
          {
            name: "REFUND_ID",
            description: "The refund.",
            type: "NUMBER(38,0)",
            pii: false,
            unique: true,
            notNull: true,
          },
          { name: "Order_Id", description: "The order.", type: "VARCHAR", pii: false },
          {
            name: "AMOUNT",
            description: "The money given back.",
            type: "NUMBER(38,2)",
            pii: false,
            currency: "CURRENCY",
          },
        ],
      },
      as(OMAR),
    );
    expect(drafted).toMatchObject({ ok: true, result: { model: "fct_returns" } });
    const yaml = filesOf(drafted).find(({ file }) => file.endsWith(".yml"))?.text;
    expect(yaml).toContain("- name: REFUND_ID");
    expect(yaml).toContain("data_type: NUMBER(38,0)");
    expect(yaml).toContain("data_type: VARCHAR");
  });

  it("still refuses a type that isn't a type's name", async () => {
    const [first, ...rest] = RETURNS.columns;
    await expect(
      runCommand(
        "dbt.draft",
        { ...RETURNS, columns: [{ ...first, type: "bigint; drop table x" }, ...rest] },
        as(OMAR),
      ),
    ).resolves.toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });

  it("changes only the model's own entry in the YAML that describes it", async () => {
    const refunds = { ...RETURNS, model: "fct_refunds", sql: "select 1 as refund_id" };
    const drafted = await runCommand("dbt.draft", refunds, as(OMAR));
    expect(drafted).toMatchObject({ ok: true, result: { changes: true } });
    const [sql, yaml] = filesOf(drafted);
    expect(sql?.file).toBe("transform/models/fct_refunds.sql");
    expect(yaml?.file).toBe("transform/models/marts.yml");
    const before = await readFile(join(repoDir, "transform", "models", "marts.yml"), "utf8");
    const [head, rest = ""] = before.split("  - name: fct_refunds");
    expect(yaml?.text.startsWith(head ?? "")).toBe(true);
    expect(yaml?.text).toContain(
      "  - name: fct_refunds\n    description: One row per returned order line.",
    );
    expect(yaml?.text.endsWith(rest.slice(rest.indexOf("  - name: fct_events")))).toBe(true);
  });

  it("writes an accepted_values test for a column's allowed values", async () => {
    const status = {
      name: "status",
      description: "Where the refund is.",
      type: "varchar",
      pii: false,
      notNull: true,
      acceptedValues: ["pending", "paid"],
    };
    const drafted = await runCommand(
      "dbt.draft",
      { ...RETURNS, sql: `${RETURNS.sql}, status`, columns: [...RETURNS.columns, status] },
      as(OMAR),
    );
    expect(filesOf(drafted)[1]?.text).toContain(`      - name: status
        description: Where the refund is.
        data_type: varchar
        config: { meta: { pii: false } }
        data_tests:
          - not_null
          - accepted_values:
              arguments:
                values:
                  - pending
                  - paid
`);
  });

  it("keeps what a changed model's YAML holds that the draft has no field for", async () => {
    const folder = join(repoDir, "transform", "models");
    await writeFile(join(folder, "fct_returns.sql"), "select 1 as refund_id\n");
    await writeFile(
      join(folder, "fct_returns.yml"),
      `models:
  - name: fct_returns
    description: Old.
    tags: [finance]
    config:
      materialized: table
      meta: { grain: Old., reviewed_by: finance, owner: Finance }
    data_tests:
      - dbt_utils.expression_is_true:
          arguments: { expression: "amount >= 0" }
    columns:
      - name: refund_id
        description: Old.
        data_type: bigint
        quote: true
        config: { meta: { pii: false, source_field: id } }
        data_tests:
          - unique
          - dbt_utils.not_constant
      - name: dropped
        description: Gone from the select.
`,
    );
    const drafted = await runCommand("dbt.draft", RETURNS, as(OMAR));
    expect(drafted).toMatchObject({ ok: true, result: { changes: true } });
    expect(filesOf(drafted)[1]?.text).toBe(`models:
  - name: fct_returns
    description: One row per returned order line.
    config:
      materialized: table
      meta:
        reviewed_by: finance
        grain: One row per returned order line.
    tags:
      - finance
    data_tests:
      - dbt_utils.expression_is_true:
          arguments:
            expression: amount >= 0
    columns:
      - name: refund_id
        description: The refund.
        data_type: bigint
        config: { meta: { source_field: id, pii: false } }
        quote: true
        data_tests: [dbt_utils.not_constant, unique, not_null]
      - name: order_id
        description: The order.
        data_type: bigint
        config: { meta: { pii: false } }
        data_tests:
          - relationships:
              arguments:
                to: ref('fct_orders')
                field: order_id
      - name: amount
        description: The money given back.
        data_type: decimal(18,2)
        config: { meta: { pii: false } }
`);
  });

  it("allows safe dbt Jinja in a draft and edits existing models that contain Jinja", async () => {
    await writeFile(
      join(repoDir, "transform", "models", "fct_refunds.sql"),
      "{% set legacy = true %}\nselect 1 as refund_id\n",
    );
    const sql = `{# Incremental refunds #}
{{ config(materialized='incremental', unique_key='refund_id') }}
select {{ dbt_utils.generate_surrogate_key(['refund_id']) }} as refund_id
from {{ ref('dbt_dtc', 'stg_shopify__refunds') }}
{% if is_incremental() %}
where updated_at > (select max(updated_at) from {{ this }})
{% endif %}`;
    const drafted = await runCommand(
      "dbt.draft",
      { ...RETURNS, model: "fct_refunds", sql },
      as(OMAR),
    );
    expect(drafted).toMatchObject({
      ok: true,
      result: { model: "fct_refunds", changes: true, refs: ["stg_shopify__refunds"], sources: [] },
    });
  });

  it("refuses unsafe Jinja, and saves nothing", async () => {
    const draft = { ...RETURNS, sql: "{{ config(post_hook='drop table orders') }} select 1" };
    await expect(runCommand("dbt.draft", draft, as(OMAR))).resolves.toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
    await expect(runCommand("draft.list", { kind: "dbt" }, as(OMAR))).resolves.toEqual({
      ok: true,
      result: [],
    });
  });

  it("refuses a draft over a version someone changed since", async () => {
    await runCommand("dbt.draft", RETURNS, as(OMAR));
    await runCommand("dbt.draft", RETURNS, as(OMAR));
    await expect(
      runCommand("dbt.draft", { ...RETURNS, version: 1 }, as(OMAR)),
    ).resolves.toMatchObject({ ok: false, error: { code: "conflict" } });
  });

  it.each(["nia@acme.com", "maya@acme.com", "li@acme.com"])(
    "refuses anyone but a developer or the support account (%s)",
    async (email) => {
      await expect(runCommand("dbt.draft", RETURNS, as(email))).resolves.toMatchObject({
        ok: false,
        error: { code: "forbidden" },
      });
    },
  );

  it("lets the support account draft", async () => {
    const support = { ...supportContext(repoDir, CUBE), draftStores: { dbt: drafts } };
    await expect(runCommand("dbt.draft", RETURNS, support)).resolves.toMatchObject({ ok: true });
  });
});

describe("draft.check", () => {
  it("commits the draft beside the history and starts dbt_check on that commit", async () => {
    await runCommand("dbt.draft", RETURNS, as(OMAR));
    const head = await git(repoDir, ["rev-parse", "HEAD"]);
    dagster.replies.push(...jobReplies(listing, "dbt_check"), { body: started });

    const checked = await runCommand(
      "draft.check",
      { kind: "dbt", name: "fct_returns", version: 1 },
      as(OMAR),
    );

    expect(checked).toMatchObject({ ok: true, result: { run: { status: "queued" }, version: 1 } });
    const commit = Value.Check(Checked, checked) ? checked.result.commit : "";
    expect(await git(repoDir, ["rev-parse", "dipper/dbt-check/fct_returns"])).toBe(`${commit}\n`);
    expect(await git(repoDir, ["rev-parse", "HEAD"])).toBe(head);
    expect(await git(repoDir, ["status", "--porcelain"])).toBe("");
    expect(await git(repoDir, ["show", `${commit}:transform/models/marts/fct_returns.sql`])).toBe(
      `${RETURNS.sql}\n`,
    );
    expect(await git(repoDir, ["log", "-1", "--format=%ae %P", commit])).toBe(`${OMAR} ${head}`);
    expect(dagster.received[2]?.variables).toMatchObject({
      params: {
        selector: { jobName: "dbt_check" },
        runConfigData: {
          ops: { check_dbt_draft: { config: { ref: commit, name: "fct_returns" } } },
        },
        executionMetadata: {
          tags: [
            { key: "dipper/dbt-draft", value: "fct_returns" },
            { key: "dipper/dbt-draft-version", value: "1" },
            { key: "dipper/started-by", value: OMAR },
            { key: "dipper/surface", value: "cli" },
          ],
        },
      },
    });
  });

  it("refuses a version the draft no longer has, and starts nothing", async () => {
    await runCommand("dbt.draft", RETURNS, as(OMAR));
    await expect(
      runCommand("draft.check", { kind: "dbt", name: "fct_returns", version: 2 }, as(OMAR)),
    ).resolves.toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(dagster.received).toEqual([]);
  });

  it("says checks aren't set up where there is no Dagster", async () => {
    const context = { ...contextIn(repoDir, OMAR, CUBE), draftStores: { dbt: drafts } };
    await runCommand("dbt.draft", RETURNS, context);
    await expect(
      runCommand("draft.check", { kind: "dbt", name: "fct_returns" }, context),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: "not_set_up" },
    });
  });
});

describe("draft.check.get", () => {
  beforeEach(async () => {
    await runCommand("dbt.draft", RETURNS, as(OMAR));
  });

  it("returns a passed check's models with the rows each wrote", async () => {
    dagster.replies.push({ body: checkPassed });
    await expect(
      runCommand("draft.check.get", { kind: "dbt", name: "fct_returns" }, as(OMAR)),
    ).resolves.toEqual({
      ok: true,
      result: {
        version: 1,
        check: {
          run: {
            id: checkPassed.data.runsOrError.results[0]?.runId,
            status: "succeeded",
            startedAt: instant(checkPassed.data.runsOrError.results[0]?.startTime),
            endedAt: instant(checkPassed.data.runsOrError.results[0]?.endTime),
          },
          version: 3,
          current: false,
          commit: "0123456789abcdef0123456789abcdef01234567",
          namespace: "local_check_fct_refunds",
          failed: 0,
          problems: [],
          nodes: [{ node: "model.acme.fct_refunds", status: "success", rows: 12 }],
        },
      },
    });
    expect(dagster.received[0]?.variables).toEqual({
      filter: {
        pipelineName: "dbt_check",
        tags: [{ key: "dipper/dbt-draft", value: "fct_returns" }],
      },
    });
  });

  it("returns why a check failed, how many rows broke each test, and dbt's message", async () => {
    dagster.replies.push({ body: checkFailed });
    const got = await runCommand("draft.check.get", { kind: "dbt", name: "fct_returns" }, as(OMAR));
    expect(got).toMatchObject({
      ok: true,
      result: {
        check: {
          run: { status: "failed" },
          failed: 1,
          reason: "dbt build failed",
          nodes: [
            { node: "model.acme.fct_refunds", status: "success", rows: 12 },
            {
              node: "test.acme.unique_fct_refunds_refund_id",
              status: "fail",
              failures: 2,
              message: "Got 2 results, configured to fail if != 0; owner (masked)",
            },
          ],
        },
      },
    });
    expect(JSON.stringify(got)).not.toContain("sam@acme.com");
  });

  it("returns every model check a draft broke, and the step that stopped it", async () => {
    dagster.replies.push({ body: checkRulesFailed });
    const got = await runCommand("draft.check.get", { kind: "dbt", name: "fct_returns" }, as(OMAR));
    expect(got).toMatchObject({
      ok: true,
      result: {
        check: {
          run: { status: "failed" },
          step: "rules",
          problems: [
            {
              rule: "model_declarations",
              node: "model.acme.fct_returns",
              message: "model.acme.fct_returns: declare meta owner",
            },
            {
              rule: "pii",
              node: "model.acme.fct_returns",
              message: "model.acme.fct_returns.refund_id: declare boolean config.meta.pii",
            },
          ],
          nodes: [],
        },
      },
    });
    expect(JSON.stringify(got)).toContain("2 model checks failed");
  });

  it("returns no check for a draft nobody has checked", async () => {
    dagster.replies.push({ body: checkNone });
    await expect(
      runCommand("draft.check.get", { kind: "dbt", name: "fct_returns" }, as(OMAR)),
    ).resolves.toEqual({
      ok: true,
      result: { version: 1 },
    });
  });
});

describe("scratchName", () => {
  it("keeps a short name and shortens a long one within Pipelines' 40 characters", () => {
    expect(scratchName("fct_refunds")).toBe("fct_refunds");
    const long = scratchName(`fct_${"a".repeat(50)}`);
    expect(long).toMatch(/^fct_a{27}_[0-9a-f]{8}$/);
    expect(long).not.toBe(scratchName(`fct_${"a".repeat(51)}`));
  });
});
