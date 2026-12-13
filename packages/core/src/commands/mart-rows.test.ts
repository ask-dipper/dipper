import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { failed, fixtureRepo } from "./client-repo.ts";
import { modelTable } from "./mart-rows.ts";

const cube = fakeCube();

const MEMBERS = [
  ...["table_catalog", "table_schema", "table_name", "column_name", "data_type"],
  ...["ordinal_position", "c0", "c1", "row_count"],
].map((name) => `dipper_raw_look.${name}`);

/** Cube's answer with these rows. */
const reply = (data: Record<string, unknown>[]) => ({
  annotation: {
    measures: {},
    dimensions: Object.fromEntries(MEMBERS.map((name) => [name, { type: "string", title: name }])),
    timeDimensions: {},
  },
  data,
});

/** One line of the warehouse's list of columns: a column of fct_orders in this dataset. */
const listed = (schema: string, column: string, position: number) => ({
  "dipper_raw_look.table_catalog": "lake",
  "dipper_raw_look.table_schema": schema,
  "dipper_raw_look.table_name": "fct_orders",
  "dipper_raw_look.column_name": column,
  "dipper_raw_look.data_type": "VARCHAR",
  "dipper_raw_look.ordinal_position": position,
});

const IN_MARTS = [listed("marts", "order_id", 1), listed("marts", "sales_channel", 2)];
const ROWS = reply([{ "dipper_raw_look.c0": "o-1", "dipper_raw_look.c1": "web" }]);

describe("mart.rows", () => {
  let acme: string;
  let drafts: string;

  beforeAll(async () => {
    acme = await fixtureRepo();
    drafts = await mkdtemp(join(tmpdir(), "dipper-drafts-"));
  });

  const as = (email: string): Context => {
    cube.members.set(
      "everyone",
      MEMBERS.map((name) => ({ name, kind: "dimension" as const, type: "string" })),
    );
    return { ...cube.as(email, acme), cubeDrafts: drafts };
  };

  it("reads a model's rows from the dataset its cube reads, never a check's scratch build", async () => {
    cube.replies.push(
      reply([...IN_MARTS, listed("development_check_orders_marts", "order_id", 1)]),
      ROWS,
    );
    const answer = await runCommand(
      "mart.rows",
      { mart: "fct_orders", rows: 1 },
      as("omar@acme.com"),
    );
    expect(answer).toEqual({
      ok: true,
      result: {
        mart: "fct_orders",
        table: "marts.fct_orders",
        columns: { order_id: "VARCHAR", sales_channel: "VARCHAR" },
        rows: [{ order_id: "o-1", sales_channel: "web" }],
      },
    });
    expect(cube.queries[1]).toMatchObject({ limit: 1 });
  });

  it("cuts long text at 200 characters, or at as many as asked for up to 4,000", async () => {
    const long = (text: string) =>
      reply([{ "dipper_raw_look.c0": "o-1", "dipper_raw_look.c1": text }]);
    const read = async (characters?: number) => {
      const asked = characters === undefined ? {} : { characters };
      return runCommand("mart.rows", { mart: "fct_orders", ...asked }, as("omar@acme.com"));
    };
    cube.replies.push(reply(IN_MARTS), long("w".repeat(4001)));
    expect(await read()).toMatchObject({
      result: { rows: [{ sales_channel: `${"w".repeat(200)}…` }] },
    });
    expect(cube.queries.at(-1)).toMatchObject({ limit: 5 });
    cube.replies.push(reply(IN_MARTS), long("w".repeat(4000)));
    expect(await read(4000)).toMatchObject({
      result: { rows: [{ sales_channel: "w".repeat(4000) }] },
    });
    cube.replies.push(reply(IN_MARTS), long("w".repeat(4001)));
    expect(await read(4000)).toMatchObject({
      result: { rows: [{ sales_channel: `${"w".repeat(4000)}…` }] },
    });
  });

  it("keeps grouped values as text and counts as numbers, even when text is cut", async () => {
    cube.replies.push(
      reply(IN_MARTS),
      reply([
        { "dipper_raw_look.c0": "retail", "dipper_raw_look.row_count": "42" },
        { "dipper_raw_look.c0": null, "dipper_raw_look.row_count": "0" },
      ]),
    );
    const answer = await runCommand(
      "mart.rows",
      { mart: "fct_orders", group_by: ["SALES_CHANNEL"], characters: 3 },
      as("omar@acme.com"),
    );
    expect(answer).toMatchObject({
      ok: true,
      result: {
        columns: { sales_channel: "VARCHAR", count: "BIGINT" },
        rows: [
          { sales_channel: "ret…", count: 42 },
          { sales_channel: null, count: 0 },
        ],
      },
    });
    expect(cube.queries.at(-1)).toMatchObject({
      dimensions: ["dipper_raw_look.c0", "dipper_raw_look.row_count"],
    });
  });

  it("leaves the count out when only distinct values were requested", async () => {
    cube.replies.push(reply(IN_MARTS), ROWS);
    const answer = await runCommand(
      "mart.rows",
      { mart: "fct_orders", group_by: ["order_id", "sales_channel"], count: false },
      as("omar@acme.com"),
    );
    expect(answer).toEqual({
      ok: true,
      result: {
        mart: "fct_orders",
        table: "marts.fct_orders",
        columns: { order_id: "VARCHAR", sales_channel: "VARCHAR" },
        rows: [{ order_id: "o-1", sales_channel: "web" }],
      },
    });
    expect(cube.queries.at(-1)).toMatchObject({
      dimensions: ["dipper_raw_look.c0", "dipper_raw_look.c1"],
    });
  });

  it("says so when dbt hasn't built the model, and when the project has no such model", async () => {
    cube.replies.push(reply([]));
    expect(await runCommand("mart.rows", { mart: "fct_orders" }, as("omar@acme.com"))).toEqual(
      failed(
        "not_found",
        "The warehouse has no table named fct_orders yet. dbt builds it on its next run.",
      ),
    );
    expect(await runCommand("mart.rows", { mart: "fct_payroll" }, as("omar@acme.com"))).toEqual(
      failed(
        "not_found",
        "The dbt project has no model named fct_payroll. See the models with mart.list.",
      ),
    );
    expect(cube.queries).toHaveLength(1);
  });

  it("is for developers only, and only the Models page reads it: the agent has warehouse.query", async () => {
    for (const email of ["sam@acme.com", "li@acme.com"]) {
      expect(await runCommand("mart.rows", { mart: "fct_orders" }, as(email))).toMatchObject({
        error: { code: "forbidden" },
      });
    }
    const chat = { ...as("omar@acme.com"), surface: { name: "chat" } as const };
    expect(await runCommand("mart.rows", { mart: "fct_orders" }, chat)).toMatchObject({
      error: { code: "unknown_command" },
    });
  });
});

describe("a model's table among the tables by its name", () => {
  const table = (schema: string) => ({ catalog: "DB", schema, name: "FCT_ORDERS", columns: {} });
  const found = [table("DEVELOPMENT_MARTS"), table("PRODUCTION_MARTS")];

  it("is the only one, the one its cubes read, or the one named", () => {
    const one = { mart: "fct_orders", cubes: [] };
    expect(modelTable([found[0] ?? table("")], one).schema).toBe("DEVELOPMENT_MARTS");
    expect(modelTable(found, { ...one, cubes: ["production_marts"] }).schema).toBe(
      "PRODUCTION_MARTS",
    );
    expect(modelTable(found, { ...one, dataset: "development_marts" }).schema).toBe(
      "DEVELOPMENT_MARTS",
    );
  });

  it("asks which where the warehouse has it in several and no cube says", () => {
    expect(() => modelTable(found, { mart: "fct_orders", cubes: [] })).toThrow(
      "The warehouse has fct_orders in more than one dataset: DEVELOPMENT_MARTS, PRODUCTION_MARTS. Name one with dataset.",
    );
    expect(() => modelTable(found, { mart: "fct_orders", dataset: "raw", cubes: [] })).toThrow(
      "The warehouse has no table named fct_orders in raw.",
    );
  });
});
