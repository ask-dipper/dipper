// cube.draft and the commands that read and discard a cube's draft, over a made-up client repo
// with a small dbt project and a fake Cube.
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import type { Envelope } from "../command.ts";
import { cubesIn, findCube } from "../model/model.ts";
import { runCommand } from "../registry.ts";
import { failed, supportContext } from "./client-repo.ts";
import { EVENTS, REFUNDS, repoWithMarts, SALES_DAYS } from "../test/cube-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn, resetCube } from "../test/metric-repo.ts";

const fake = fakeCube(resetCube);
let repoDir: string;

beforeAll(async () => {
  repoDir = await repoWithMarts();
});

const as = (email: string) => authorIn(fake, email, repoDir);
const draft = async (cube: unknown, email = "omar@acme.com") =>
  runCommand("cube.draft", cube, as(email));

/** Read the proposed file the same way as a published cube. */
function proposedCube(drafted: Envelope) {
  if (!drafted.ok) {
    throw new Error(drafted.error.message);
  }
  const { name, file, definition } = Value.Parse(
    Type.Object({ name: Type.String(), file: Type.String(), definition: Type.String() }),
    drafted.result,
  );
  return findCube(cubesIn(file, definition), name).cube;
}

describe("cube.draft", () => {
  it("returns the cube's file and who sees each member, and writes nothing", async () => {
    expect(await draft({ ...REFUNDS, name: "refunds_first" })).toMatchObject({
      ok: true,
      result: { name: "refunds_first", file: "model/cubes/refunds_first.yml", version: 1 },
    });
    const drafted = await draft(REFUNDS);
    expect(drafted).toMatchObject({
      ok: true,
      result: {
        name: "refunds",
        file: "model/cubes/refunds.yml",
        table: "lake.marts.fct_refunds",
        members: [
          {
            name: "refunds.refunded_at",
            title: "Refunded at",
            kind: "dimension",
            visibleTo: ["finance"],
          },
          { name: "refunds.reason", title: "Reason", kind: "dimension", visibleTo: ["finance"] },
          {
            name: "refunds.refund_count",
            title: "Refund count",
            kind: "metric",
            visibleTo: ["finance"],
          },
          {
            name: "refunds.refunded_amount",
            title: "Refunded amount",
            kind: "metric",
            visibleTo: ["finance"],
          },
        ],
        key: { column: "refund_id", tested: true },
        warnings: [],
        version: 1,
      },
    });
    const cube = proposedCube(drafted);
    expect(cube).toMatchObject({
      title: "Refunds",
      description: "One row per refund.",
      sql_table: "lake.marts.fct_refunds",
      meta: { sources: ["shopify.refunds"], date: "refunded_at", made_in_dipper: true },
      measures: [
        {
          name: "refund_count",
          type: "count",
          description: "Refunds processed.",
          meta: { better: "lower", made_in_dipper: true },
        },
        {
          name: "refunded_amount",
          type: "sum",
          sql: "amount",
          format: "currency",
          description: "The money given back.",
          meta: { aliases: ["refunds"], better: "lower", made_in_dipper: true },
        },
      ],
      dimensions: [
        { name: "refund_id", sql: "refund_id", type: "number", primary_key: true, public: false },
        {
          name: "refunded_at",
          sql: "refunded_at",
          type: "time",
          description: "When the refund was processed.",
        },
        { name: "reason", sql: "reason", type: "string", description: "Why it was refunded." },
      ],
      joins: [
        {
          name: "calendar",
          relationship: "many_to_one",
          sql: "CAST(timezone('America/New_York', {CUBE}.refunded_at::TIMESTAMPTZ) AS DATE) = {calendar}.date_key",
        },
      ],
    });
    expect(cube.access_policy).toEqual([{ group: "finance", member_level: { includes: "*" } }]);
    expect(existsSync(join(repoDir, "model", "cubes", "refunds.yml"))).toBe(false);
  });

  it("takes a key dbt doesn't test, and says Cube will count it", async () => {
    expect(await draft(EVENTS)).toMatchObject({
      ok: true,
      result: { key: { column: "event_id", tested: false } },
    });
    const { primary_key: _key, ...keyless } = EVENTS;
    expect(await draft(keyless)).toEqual(
      failed(
        "invalid_input",
        "dbt tests no column of fct_events as unique and never empty. Name the cube's key with primary_key: one column, or the columns that together are different on every row, such as the day and the market of a mart with one row for each day and market. Cube counts it before the cube is published.",
      ),
    );
  });

  it("reads only the mart's columns as the dbt project's YAML has them", async () => {
    const metric = { ...REFUNDS.metrics[1], sql: "amount - fee" };
    expect(await draft({ ...REFUNDS, metrics: [metric] })).toEqual(
      failed(
        "invalid_input",
        "fct_refunds has no column fee in the dbt project's YAML (transform/models/marts.yml). Its columns are: refund_id, order_id, refunded_at, amount, reason, customer_email.",
      ),
    );
    expect(await draft({ ...REFUNDS, mart: "fct_returns" })).toEqual(
      failed(
        "not_found",
        "The dbt project has no mart named fct_returns. See the marts with mart.list.",
      ),
    );
    expect(await draft({ ...REFUNDS, mart: "fct_visits", date: undefined })).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  });

  it("refuses SQL a metric can't hold, as metric.draft does", async () => {
    const metric = { ...REFUNDS.metrics[1], sql: "(SELECT max(cost) FROM lake.marts.fct_orders)" };
    expect(await draft({ ...REFUNDS, metrics: [metric] })).toEqual(
      failed("invalid_input", "The metric's sql can't hold a subquery."),
    );
  });

  it("calculates a metric from the cube's own metrics", async () => {
    const average = {
      title: "Average refund",
      description: "Refunded amount divided by refunds.",
      type: "number",
      sql: "{refunded_amount} / NULLIF({refund_count}, 0)",
      format: "currency",
      better: "lower",
    };
    expect(
      await draft({ ...REFUNDS, name: "refunds_avg", metrics: [...REFUNDS.metrics, average] }),
    ).toMatchObject({ ok: true });
    const other = { ...average, sql: "{orders.count} * 2" };
    expect(await draft({ ...REFUNDS, metrics: [...REFUNDS.metrics, other] })).toEqual(
      failed(
        "invalid_input",
        "{orders.count} isn't one of this cube's metrics. A calculation in a new cube names the cube's own metrics: refund_count, refunded_amount, average_refund.",
      ),
    );
  });

  it("takes the table the draft names, but never another mart's", async () => {
    expect(
      await draft({ ...REFUNDS, name: "refunds_elsewhere", table: "lake.finance.fct_refunds" }),
    ).toMatchObject({ ok: true, result: { table: "lake.finance.fct_refunds" } });
    expect(await draft({ ...REFUNDS, table: "lake.marts.fct_orders" })).toEqual(
      failed("invalid_input", "The table must be the mart's own, ending in fct_refunds."),
    );
  });

  it("checks all metric names against one reading of the model and keeps warning order", async () => {
    const metrics = REFUNDS.metrics.map((metric, i) => ({
      ...metric,
      aliases: i === 0 ? ["Order counts"] : ["Cost of goods"],
    }));
    const drafted = await draft({ ...REFUNDS, name: "refund_wording", metrics });
    expect(drafted).toMatchObject({
      ok: true,
      result: {
        warnings: [
          '"Order counts" also names orders.count, so the agent will ask which one a question means.',
          '"Cost of goods" also names orders.cogs, so the agent will ask which one a question means.',
        ],
      },
    });
    expect(fake.metaReads).toHaveLength(1);
  });

  it("refuses a name or a title the model already has", async () => {
    expect(await draft({ ...REFUNDS, name: "orders" })).toEqual(
      failed(
        "conflict",
        "The model already has a cube named orders, or the file model/cubes/orders.yml. Pick another name, or change that cube's title, description, date, and sources with cube.change.",
      ),
    );
    const orders = { ...REFUNDS.metrics[0], title: "Orders" };
    expect(await draft({ ...REFUNDS, metrics: [orders] })).toEqual(
      failed(
        "conflict",
        'orders.count is already titled "Orders". A title names one metric. Pick another.',
      ),
    );
  });

  it("reads a date column as the day's start in the client's time zone, so no day moves", async () => {
    const cube = proposedCube(await draft(SALES_DAYS));
    expect(cube.meta).toMatchObject({ date: "calendar_date" });
    expect(cube.dimensions?.find((dim) => dim.name === "calendar_date")).toMatchObject({
      title: "Calendar date",
      type: "time",
      sql: "timezone('America/New_York', calendar_date::TIMESTAMP)",
    });
    // The key still uses the unshifted day.
    const key = cube.dimensions?.find((dim) => dim.primary_key === true);
    expect(key?.sql).toContain("calendar_date");
    expect(key?.sql).not.toContain("timezone");
  });

  it("writes the day's start in Snowflake's SQL where Cube reads Snowflake", async () => {
    const omar = as("omar@acme.com");
    const snowflake = { ...omar, cube: { ...omar.cube, warehouse: "snowflake" as const } };
    const cube = proposedCube(await runCommand("cube.draft", SALES_DAYS, snowflake));
    expect(cube.dimensions?.find((dim) => dim.name === "calendar_date")?.sql).toBe(
      "CONVERT_TIMEZONE('America/New_York', 'UTC', calendar_date::TIMESTAMP_NTZ)",
    );
  });

  it("needs its date to be one of its time dimensions", async () => {
    expect(await draft({ ...REFUNDS, date: "reason" })).toEqual(
      failed(
        "invalid_input",
        "The cube's date is reason, so one of its dimensions must be a time dimension by that name.",
      ),
    );
  });

  it("matches date by time dimension name, and falls back to an unambiguous column name", async () => {
    const renamed = {
      ...REFUNDS,
      name: "refunds_renamed_date",
      date: "processed_at",
      dimensions: [
        { ...REFUNDS.dimensions[0], name: "processed_at" },
        ...REFUNDS.dimensions.slice(1),
      ],
    };
    const byName = await draft(renamed);
    expect(proposedCube(byName).meta).toMatchObject({ date: "processed_at" });

    const byColumn = await draft({
      ...renamed,
      name: "refunds_date_by_col",
      date: "refunded_at",
    });
    expect(proposedCube(byColumn).meta).toMatchObject({ date: "processed_at" });

    const twoTimeDims = {
      ...REFUNDS,
      name: "refunds_two_dates",
      dimensions: [
        { ...REFUNDS.dimensions[0], name: "processed_at" },
        { ...REFUNDS.dimensions[0], name: "refund_day", title: "Refund day" },
        ...REFUNDS.dimensions.slice(1),
      ],
    };
    const picked = await draft({ ...twoTimeDims, date: "refund_day" });
    expect(proposedCube(picked).meta).toMatchObject({ date: "refund_day" });

    expect(await draft({ ...twoTimeDims, date: "refunded_at" })).toEqual(
      failed(
        "invalid_input",
        "More than one time dimension reads refunded_at (processed_at, refund_day). Name the time dimension with date.",
      ),
    );
  });
});

describe("a complete cube in one draft", () => {
  let fullDir: string;
  beforeAll(async () => {
    fullDir = await repoWithMarts();
    // A cube with a key to join, as one written in the client repo.
    await writeFile(
      join(fullDir, "model", "cubes", "order_keys.yml"),
      `cubes:
  - name: order_keys
    sql_table: lake.marts.fct_orders
    measures:
      - { name: count, type: count }
    dimensions:
      - { name: order_id, sql: order_id, type: number, primary_key: true, public: true }
`,
    );
  });
  const inFull = async (cube: unknown) =>
    runCommand("cube.draft", cube, authorIn(fake, "omar@acme.com", fullDir));
  const FULL = {
    ...REFUNDS,
    name: "refunds_full",
    icon: "undo-2",
    dimensions: [
      ...REFUNDS.dimensions.map((each) =>
        each.column === "reason" ? { ...each, aliases: ["refund reason"] } : each,
      ),
      {
        name: "size",
        sql: "CASE WHEN amount > 100 THEN 'big' ELSE 'small' END",
        title: "Size",
        type: "string",
      },
    ],
    segments: [{ title: "Big refunds", description: "Refunds over $100.", sql: "amount > 100" }],
    joins: [{ to: "order_keys", column: "order_id", to_column: "order_id" }],
  };

  it("takes SQL dimensions, aliases, segments, an icon, and joins", async () => {
    const drafted = await inFull(FULL);
    const cube = proposedCube(drafted);
    expect(cube.meta).toMatchObject({ icon: "undo-2" });
    expect(cube.dimensions?.find((dim) => dim.name === "reason")?.meta).toMatchObject({
      aliases: ["refund reason"],
    });
    expect(cube.dimensions?.find((dim) => dim.name === "size")).toMatchObject({
      title: "Size",
      sql: "CASE WHEN amount > 100 THEN 'big' ELSE 'small' END",
    });
    expect(cube.segments).toMatchObject([{ name: "big_refunds", sql: "amount > 100" }]);
    expect(cube.joins?.find((edge) => edge.name === "order_keys")?.sql).toBe(
      "{CUBE}.order_id = {order_keys}.order_id",
    );
    expect(drafted).toHaveProperty(
      "result.members",
      expect.arrayContaining([
        {
          name: "refunds_full.big_refunds",
          title: "Big refunds",
          kind: "segment",
          visibleTo: ["finance"],
        },
      ]),
    );
  });

  it("refuses a SQL dimension with no name, a column the mart lacks, or a join to no cube", async () => {
    const unnamed = {
      sql: "CASE WHEN amount > 100 THEN 'big' ELSE 'small' END",
      title: "Size",
      type: "string",
    };
    expect(await inFull({ ...FULL, dimensions: [unnamed] })).toEqual(
      failed(
        "invalid_input",
        "Give the dimension Size a column of the mart, or sql over its columns with a name.",
      ),
    );
    const odd = await inFull({ ...FULL, segments: [{ ...FULL.segments[0], sql: "nope > 1" }] });
    expect(odd).toHaveProperty(
      "error.message",
      expect.stringContaining("fct_refunds has no column nope"),
    );
    const lost = await inFull({
      ...FULL,
      joins: [{ to: "nowhere", column: "order_id", to_column: "order_id" }],
    });
    expect(lost).toMatchObject({ ok: false });
  });
});

describe("who sees a new cube", () => {
  it("is the groups it names, which access.yaml must have", async () => {
    expect(await draft({ ...REFUNDS, groups: ["wholesale"] })).toEqual(
      failed("invalid_input", "access.yaml has no group wholesale."),
    );
  });

  it("narrows a member to some of the cube's groups, never past them", async () => {
    const [count, amount] = REFUNDS.metrics;
    const narrowed = { ...amount, groups: ["finance"] };
    const drafted = await draft({
      ...REFUNDS,
      name: "refunds_open",
      metrics: [count, narrowed],
      groups: ["everyone", "finance"],
    });
    expect(drafted).toMatchObject({
      ok: true,
      result: {
        members: [
          { name: "refunds_open.refunded_at", visibleTo: ["everyone"] },
          { name: "refunds_open.reason", visibleTo: ["everyone"] },
          { name: "refunds_open.refund_count", visibleTo: ["everyone"] },
          { name: "refunds_open.refunded_amount", visibleTo: ["finance"] },
        ],
      },
    });
    expect(proposedCube(drafted).access_policy).toEqual([
      {
        group: "everyone",
        member_level: { includes: ["refund_id", "refunded_at", "reason", "refund_count"] },
      },
      { group: "finance", member_level: { includes: "*" } },
    ]);
    const wider = { ...amount, groups: ["marketing"] };
    expect(await draft({ ...REFUNDS, metrics: [count, wider] })).toEqual(
      failed(
        "invalid_input",
        "refunded_amount is narrowed to marketing, which the cube isn't for. A metric's groups are among the cube's: finance.",
      ),
    );
  });

  it("never shows a group a column another cube on the mart hides from it", async () => {
    // The orders cube hides cogs, which reads cost, from everyone but finance.
    const second = {
      mart: "fct_orders",
      title: "Order costs",
      description: "One row per order.",
      dimensions: [],
      metrics: [
        {
          title: "Order rows",
          description: "Orders.",
          type: "count",
          format: "number",
          better: "higher",
        },
        {
          title: "Cost",
          description: "Cost.",
          type: "sum",
          sql: "cost",
          format: "currency",
          better: "lower",
        },
      ],
      groups: ["everyone", "finance"],
    };
    expect(await draft(second)).toMatchObject({
      ok: true,
      result: {
        members: [
          { name: "order_costs.order_rows", visibleTo: ["everyone"] },
          { name: "order_costs.cost", visibleTo: ["finance"] },
        ],
        warnings: [
          "cost is hidden from everyone, since another cube on the mart hides cost from it.",
        ],
      },
    });
    expect(await draft({ ...second, groups: ["everyone"] })).toEqual(
      failed("forbidden", "everyone can't see cost: another cube on the mart hides cost from it."),
    );
  });

  it("flags personal data as dbt does, and keeps metrics off it", async () => {
    const email = { column: "customer_email", title: "Email", type: "string" };
    const drafted = await draft({
      ...REFUNDS,
      name: "refunds_pii",
      date: undefined,
      dimensions: [email],
    });
    const emailField = (reply: Envelope) =>
      proposedCube(reply).dimensions?.find((dim) => dim.sql === "customer_email");
    expect(emailField(drafted)).toMatchObject({ type: "string", meta: { pii: true } });
    // dbt doesn't flag the orders mart's email, and the orders cube does.
    const orders = {
      mart: "fct_orders",
      name: "order_emails",
      title: "Order emails",
      description: "One row per order.",
      dimensions: [email],
      metrics: [
        {
          title: "Emails",
          description: "Emails.",
          type: "count",
          format: "number",
          better: "higher",
        },
      ],
      groups: ["finance"],
    };
    expect(emailField(await draft(orders))).toMatchObject({ type: "string", meta: { pii: true } });
    const reason = { column: "reason", title: "Reason", type: "string", pii: true };
    const distinct = { ...REFUNDS.metrics[1], type: "count_distinct", sql: "reason" };
    expect(
      await draft({ ...REFUNDS, dimensions: [reason], date: undefined, metrics: [distinct] }),
    ).toEqual(
      failed(
        "forbidden",
        "reason holds customer details (pii: true), which a metric made in Dipper can't read. Use a hashed key or a count instead.",
      ),
    );
  });
});

describe("a cube's stored draft", () => {
  it("is shared, counts its changes, and is discarded at the version read", async () => {
    const mine = { ...REFUNDS, name: "refunds_kept" };
    await draft(mine);
    // Nia builds here as a developer: being an admin alone no longer lets her.
    const nia = as("nia@acme.com");
    const builder = { ...nia, person: { ...nia.person, role: "developer" as const } };
    await runCommand("cube.draft", { ...mine, description: "Each refund." }, builder);
    const support = { ...as("omar@acme.com"), person: supportContext(repoDir, fake.cube).person };
    expect(
      await runCommand("draft.get", { kind: "cube", name: "refunds_kept" }, support),
    ).toMatchObject({
      ok: true,
      result: { name: "refunds_kept", by: "nia@acme.com", version: 2 },
    });
    const listed = await runCommand("draft.list", { kind: "cube" }, support);
    expect(listed).toHaveProperty(
      "result",
      expect.arrayContaining([
        {
          kind: "cube",
          name: "refunds_kept",
          title: "Refunds",
          mart: "fct_refunds",
          by: "nia@acme.com",
          at: "2026-11-18T14:00:00.000Z",
          version: 2,
        },
      ]),
    );
    const discard = { kind: "cube", name: "refunds_kept", version: 1 };
    expect(await runCommand("draft.discard", discard, support)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    expect(await runCommand("draft.discard", { ...discard, version: 2 }, support)).toMatchObject({
      ok: true,
    });
    expect(await runCommand("draft.get", { kind: "cube", name: "refunds_kept" }, support)).toEqual(
      failed(
        "not_found",
        "There is no draft of refunds_kept. Draft it with cube.draft, or see the drafts with draft.list.",
      ),
    );
  });

  it("is for developers and the support account", async () => {
    expect(await draft(REFUNDS, "li@acme.com")).toEqual(
      failed(
        "forbidden",
        "cube.draft needs the developer role or higher, or Dipper's support account.",
      ),
    );
    // Nia is an admin with the viewer role: an admin manages people, and doesn't build.
    expect(await draft({ ...REFUNDS, name: "refunds_admin" }, "nia@acme.com")).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
  });
});
