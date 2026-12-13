import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import type { Load } from "../loads/runner.ts";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { messageOf, setUp } from "../test/sources.ts";

const ORDERS: Load = {
  name: "shopify_orders_dlt_load",
  title: "Shopify orders",
  location: "ingestion",
  dataset: "SHOPIFY_ORDERS_RAW",
  settings: [],
  schedules: [],
};

const cube = fakeCube();

/** One line of the warehouse's list of columns, as Cube answers it. */
const listed = (table: string, column: string, type: string, position: number) => ({
  "dipper_raw_look.table_catalog": "DIPPER_SAMPLE_SHOP",
  "dipper_raw_look.table_schema": "SHOPIFY_ORDERS_RAW",
  "dipper_raw_look.table_name": table,
  "dipper_raw_look.column_name": column,
  "dipper_raw_look.data_type": type,
  "dipper_raw_look.ordinal_position": position,
});

const MEMBERS = [
  ...["table_catalog", "table_schema", "table_name", "column_name", "data_type"],
  ...["ordinal_position", "c0", "c1"],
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

const COLUMNS = [
  listed("ORDERS__TAGS", "TAG", "TEXT", 2),
  listed("ORDERS", "ID", "NUMBER", 1),
  listed("ORDERS__TAGS", "ORDER_ID", "TEXT", 1),
];

/** A context whose Dagster lists the orders load and whose Cube reads drafts. */
async function looking(email = "omar@acme.com"): Promise<Context> {
  const { context, loads } = await setUp(email);
  loads.list.mockReset().mockResolvedValue([ORDERS]);
  cube.members.set(
    "everyone",
    MEMBERS.map((name) => ({ name, kind: "dimension" as const, type: "string" })),
  );
  const cubeDrafts = await mkdtemp(join(tmpdir(), "dipper-drafts-"));
  return { ...context, cube: cube.cube, cubeDrafts };
}

describe("source.raw.look", () => {
  it("lists the tables the load wrote, by name, with their columns in order", async () => {
    const context = await looking();
    cube.replies.push(reply(COLUMNS));
    expect(await runCommand("source.raw.look", { load: ORDERS.name }, context)).toEqual({
      ok: true,
      result: {
        dataset: "SHOPIFY_ORDERS_RAW",
        tables: [
          { name: "ORDERS", columns: { ID: "NUMBER" }, sample: [] },
          { name: "ORDERS__TAGS", columns: { ORDER_ID: "TEXT", TAG: "TEXT" }, sample: [] },
        ],
      },
    });
    expect(cube.queries).toHaveLength(1);
  });

  it("gives one table's rows as they are, long text cut, without the pii scope too", async () => {
    const context = await looking();
    expect(context.person.scopes ?? []).not.toContain("pii");
    cube.replies.push(
      reply(COLUMNS),
      reply([
        { "dipper_raw_look.c0": "gid://shopify/Order/1", "dipper_raw_look.c1": "wholesale" },
        { "dipper_raw_look.c0": "gid://shopify/Order/2", "dipper_raw_look.c1": null },
        { "dipper_raw_look.c0": "gid://shopify/Order/3", "dipper_raw_look.c1": "n".repeat(201) },
      ]),
    );
    const input = { load: ORDERS.name, table: "orders__tags", rows: 2 };
    expect(await runCommand("source.raw.look", input, context)).toEqual({
      ok: true,
      result: {
        dataset: "SHOPIFY_ORDERS_RAW",
        table: "ORDERS__TAGS",
        tables: [
          {
            name: "ORDERS__TAGS",
            columns: { ORDER_ID: "TEXT", TAG: "TEXT" },
            sample: [
              { ORDER_ID: "gid://shopify/Order/1", TAG: "wholesale" },
              { ORDER_ID: "gid://shopify/Order/2", TAG: null },
              { ORDER_ID: "gid://shopify/Order/3", TAG: `${"n".repeat(200)}…` },
            ],
          },
        ],
      },
    });
    expect(cube.queries[1]).toMatchObject({
      dimensions: ["dipper_raw_look.c0", "dipper_raw_look.c1"],
      limit: 2,
    });
  });

  it("lists columns Cube cannot read and skips the sample if none are readable", async () => {
    const context = await looking();
    cube.replies.push(reply([listed("ORDERS", "{id}", "NUMBER", 1)]));
    const input = { load: ORDERS.name, table: "orders" };
    expect(await runCommand("source.raw.look", input, context)).toMatchObject({
      ok: true,
      result: { tables: [{ columns: { "{id}": "NUMBER" }, sample: [] }] },
    });
    expect(cube.queries).toHaveLength(1);
  });

  it("gives values up to the characters asked for, cut past them", async () => {
    const context = await looking();
    cube.replies.push(
      reply(COLUMNS),
      reply([
        { "dipper_raw_look.c0": "gid://shopify/Order/1", "dipper_raw_look.c1": "w".repeat(4000) },
        { "dipper_raw_look.c0": "gid://shopify/Order/2", "dipper_raw_look.c1": "n".repeat(4001) },
      ]),
    );
    const input = { load: ORDERS.name, table: "orders__tags", characters: 4000 };
    const answer = await runCommand("source.raw.look", input, context);
    expect(cube.queries.at(-1)).toMatchObject({ limit: 5 });
    expect(answer).toMatchObject({
      ok: true,
      result: {
        tables: [
          {
            sample: [{ TAG: "w".repeat(4000) }, { TAG: `${"n".repeat(4000)}…` }],
          },
        ],
      },
    });
  });

  it("gives no more than 4,000 characters of a value", async () => {
    const input = { load: ORDERS.name, table: "orders__tags", characters: 4001 };
    expect(await runCommand("source.raw.look", input, await looking())).toMatchObject({
      error: { code: "invalid_input" },
    });
  });

  it("says so when the load wrote no such table, and has no tables before a first load", async () => {
    const context = await looking();
    cube.replies.push(reply(COLUMNS), reply([]));
    const missing = await runCommand(
      "source.raw.look",
      { load: ORDERS.name, table: "refunds" },
      context,
    );
    expect(messageOf(missing)).toBe(
      "shopify_orders_dlt_load wrote no table named refunds. Leave the table out to list the ones it wrote.",
    );
    expect(await runCommand("source.raw.look", { load: ORDERS.name }, context)).toEqual({
      ok: true,
      result: { dataset: "SHOPIFY_ORDERS_RAW", tables: [] },
    });
  });

  it("refuses a load there isn't, and one whose dataset Dagster doesn't name", async () => {
    const { context, loads } = await setUp();
    loads.list.mockReset().mockResolvedValue([ORDERS]);
    const made = { ...context, cubeDrafts: tmpdir() };
    const missing = await runCommand("source.raw.look", { load: "klaviyo_load" }, made);
    expect(messageOf(missing)).toBe(
      "There is no load named klaviyo_load. load.list gives the loads' names.",
    );
    const { dataset: _none, ...unnamed } = ORDERS;
    loads.list.mockResolvedValue([unnamed]);
    const answer = await runCommand("source.raw.look", { load: ORDERS.name }, made);
    expect(messageOf(answer)).toContain("doesn't say which dataset");
  });

  it("is for developers only: not an admin, and not without a drafts folder", async () => {
    const input = { load: ORDERS.name };
    expect(await runCommand("source.raw.look", input, await looking("sam@acme.com"))).toMatchObject(
      { error: { code: "forbidden" } },
    );
    const { cubeDrafts: _left, ...without } = await looking();
    expect(await runCommand("source.raw.look", input, without)).toMatchObject({
      error: { code: "not_set_up" },
    });
  });

  it("is the Raw tables page's alone: the agent reads the warehouse with warehouse.query", async () => {
    const chat = { ...(await looking()), surface: { name: "chat" } as const };
    expect(await runCommand("source.raw.look", { load: ORDERS.name }, chat)).toMatchObject({
      error: { code: "unknown_command" },
    });
  });
});
