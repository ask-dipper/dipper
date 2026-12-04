// A cube's lookups over a made-up client repo and a fake Cube: cube.draft and cube.change of a cube
// that reads another dbt mart beside its own, and the commands that then read its columns.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { parse } from "yaml";
import type { Context, Envelope } from "../command.ts";
import { git } from "../repo/git.ts";
import { runCommand } from "../registry.ts";
import { cubeAnswers, repoWithMarts } from "../test/cube-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn, resetCube } from "../test/metric-repo.ts";

const fake = fakeCube(resetCube);

/** Order lines, and the item marts they can look up. */
const MARTS = `models:
  - name: fct_lines
    columns:
      - { name: line_id, data_type: bigint, data_tests: [unique, not_null] }
      - { name: item_code, data_type: varchar }
      - { name: item_number, data_type: integer }
      - { name: amount, description: What the line sold for. }
      - { name: sold_at }
      - { name: shade }
  - name: dim_items
    columns:
      - { name: item_code, data_type: varchar, data_tests: [unique, not_null] }
      - { name: family, description: The item's family. }
      - { name: shade }
      - { name: maker }
      - { name: buyer_email, meta: { pii: true } }
  - name: dim_tags
    columns:
      - { name: tag_code, data_type: varchar }
      - { name: tag_label }
  - name: dim_makers
    columns:
      - { name: maker_name, data_type: text, data_tests: [unique, not_null] }
      - { name: country }
  - name: dim_codes
    columns:
      - { name: code, data_type: "TEXT", data_tests: [unique, not_null] }
      - { name: code_label }
`;

/** A cube on the items mart that flags the maker as personal data. */
const ITEMS = `cubes:
  - name: items
    sql_table: lake.marts.dim_items
    dimensions:
      - name: item_code
        sql: item_code
        type: string
        primary_key: true
        public: true
      - name: maker
        sql: maker
        type: string
        meta: { pii: true }
`;

/** A cube on the lines mart written by hand, with one metric. */
const LINES_CUBE = `cubes:
  - name: lines
    sql_table: lake.marts.fct_lines
    measures:
      - name: amount
        sql: amount
        type: sum
    dimensions:
      - name: line_id
        sql: line_id
        type: number
        primary_key: true
`;

async function repoAs(withLines = false): Promise<{ repoDir: string; who: Context }> {
  const repoDir = await repoWithMarts();
  await writeFile(join(repoDir, "transform", "models", "lines.yml"), MARTS);
  await mkdir(join(repoDir, "model", "cubes"), { recursive: true });
  await writeFile(join(repoDir, "model", "cubes", "items.yml"), ITEMS);
  if (withLines) {
    await writeFile(join(repoDir, "model", "cubes", "lines.yml"), LINES_CUBE);
  }
  await git(repoDir, ["add", "."]);
  const setup = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];
  await git(repoDir, [...setup, "commit", "--quiet", "--message=Add lines"]);
  return { repoDir, who: authorIn(fake, "omar@acme.com", repoDir) };
}

const ON_CODE = [{ column: "item_code", to_column: "item_code" }];

const SOLD = {
  mart: "fct_lines",
  title: "Sold lines",
  description: "One row per order line.",
  date: "sold_at",
  lookups: [
    {
      mart: "dim_items",
      on: ON_CODE,
      columns: [{ column: "family", as: "item_family" }, { column: "maker" }],
    },
  ],
  dimensions: [
    { column: "sold_at", title: "Sold at", type: "time" },
    { column: "item_family", title: "Item family", type: "string" },
    { column: "maker", title: "Maker", type: "string" },
  ],
  metrics: [
    {
      title: "Line amount",
      description: "What the lines sold for.",
      type: "sum",
      sql: "amount",
      format: "currency",
      better: "higher",
    },
  ],
  groups: ["everyone"],
};

const message = (envelope: Envelope): string =>
  envelope.ok ? JSON.stringify(envelope.result) : envelope.error.message;

function definitionOf(envelope: Envelope): string {
  const result: unknown = envelope.ok ? envelope.result : undefined;
  return typeof result === "object" && result !== null && "definition" in result
    ? String(result.definition)
    : "";
}

const Written = Type.Object({
  cubes: Type.Array(
    Type.Object({
      sql: Type.Optional(Type.String()),
      sql_table: Type.Optional(Type.String()),
      meta: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
      dimensions: Type.Optional(Type.Array(Type.Record(Type.String(), Type.Unknown()))),
    }),
  ),
});
type Written = Static<typeof Written>;

function cubeIn(text: string): Written["cubes"][number] {
  return Value.Parse(Written, parse(text)).cubes[0] ?? {};
}

const { date: _date, ...UNDATED } = SOLD;

const lookup = (change: Record<string, unknown>) => ({
  ...UNDATED,
  lookups: [{ mart: "dim_items", on: ON_CODE, ...change }],
  dimensions: [{ column: "sold_at", title: "Sold at", type: "time" }],
});

describe("cube.draft with lookups", () => {
  it("writes SQL that LEFT JOINs the lookup, with meta Dipper reads back", async () => {
    const { who } = await repoAs();
    const drafted = await runCommand("cube.draft", SOLD, who);
    expect(drafted).toMatchObject({
      ok: true,
      result: { name: "sold_lines", table: "lake.marts.fct_lines" },
    });
    const cube = cubeIn(definitionOf(drafted));
    expect(cube.sql_table).toBeUndefined();
    expect(cube.sql).toBe(
      [
        "SELECT base.*, dim_items.family AS item_family, dim_items.maker AS maker",
        "FROM lake.marts.fct_lines AS base",
        "LEFT JOIN lake.marts.dim_items AS dim_items",
        "  ON base.item_code = dim_items.item_code",
      ].join("\n"),
    );
    expect(cube.meta).toMatchObject({
      mart: "fct_lines",
      table: "lake.marts.fct_lines",
      lookups: [
        {
          mart: "dim_items",
          table: "lake.marts.dim_items",
          on: ON_CODE,
          columns: [{ column: "family", as: "item_family" }, { column: "maker" }],
        },
      ],
    });
    const dimensions = cube.dimensions ?? [];
    expect(dimensions.find((each) => each["name"] === "item_family")).toMatchObject({
      sql: "item_family",
      description: "The item's family.",
    });
    // The items cube flags the maker as personal data, so it stays flagged here.
    expect(dimensions.find((each) => each["name"] === "maker")).toMatchObject({
      meta: { pii: true },
    });
    expect(message(drafted)).toContain("LEFT JOIN");
  });

  it("flags a lookup column dbt flags as personal data", async () => {
    const { who } = await repoAs();
    const drafted = await runCommand(
      "cube.draft",
      {
        ...lookup({ columns: [{ column: "buyer_email" }] }),
        dimensions: [{ column: "buyer_email", title: "Buyer email", type: "string" }],
      },
      who,
    );
    const dimensions = cubeIn(definitionOf(drafted)).dimensions ?? [];
    expect(dimensions.find((each) => each["name"] === "buyer_email")).toMatchObject({
      meta: { pii: true },
    });
  });

  it("takes every described column but the keys when none are named", async () => {
    const { who } = await repoAs();
    const drafted = await runCommand(
      "cube.draft",
      {
        ...UNDATED,
        lookups: [{ mart: "dim_tags", on: [{ column: "item_code", to_column: "tag_code" }] }],
        dimensions: [],
      },
      who,
    );
    expect(cubeIn(definitionOf(drafted)).sql).toContain(
      "SELECT base.*, dim_tags.tag_label AS tag_label\n",
    );
  });

  it.each([
    [{}, "dim_items.shade would be read as shade, which fct_lines already has. Name it with as"],
    [
      { columns: [{ column: "colour" }] },
      "dim_items has no column colour in the dbt project's YAML",
    ],
    [
      { on: [{ column: "item_number", to_column: "item_code" }], columns: [{ column: "family" }] },
      "fct_lines.item_number is integer and dim_items.item_code is varchar in dbt",
    ],
    [
      { on: [{ column: "sku", to_column: "item_code" }], columns: [{ column: "family" }] },
      "fct_lines has no column sku described in dbt",
    ],
    [
      { mart: "fct_lines", columns: [{ column: "family" }] },
      "A cube on fct_lines looks it up only under an alias of its own",
    ],
  ])("refuses %j", async (change, why) => {
    const { who } = await repoAs();
    expect(message(await runCommand("cube.draft", lookup(change), who))).toContain(why);
  });

  it("looks up one mart twice under aliases, and chains a lookup off another", async () => {
    const { who } = await repoAs();
    const drafted = await runCommand(
      "cube.draft",
      {
        ...UNDATED,
        lookups: [
          {
            mart: "dim_items",
            alias: "item",
            on: ON_CODE,
            columns: [{ column: "family" }, { column: "maker" }],
          },
          {
            mart: "dim_items",
            alias: "twin",
            on: ON_CODE,
            columns: [{ column: "family", as: "twin_family" }],
          },
          {
            mart: "dim_makers",
            on: [{ column: "maker", to_column: "maker_name", from: "item" }],
            columns: [{ column: "country", as: "maker_country" }],
          },
        ],
        dimensions: [{ column: "maker_country", title: "Maker country", type: "string" }],
      },
      who,
    );
    const text = message(drafted);
    expect(text).toContain("LEFT JOIN lake.marts.dim_items AS item");
    expect(text).toContain("LEFT JOIN lake.marts.dim_items AS twin");
    expect(text).toContain("ON item.maker = dim_makers.maker_name");
    expect(text).toContain("twin.family AS twin_family");
  });

  it("refuses a mart looked up twice under one name, and a chain from no earlier lookup", async () => {
    const { who } = await repoAs();
    const twice = await runCommand(
      "cube.draft",
      {
        ...UNDATED,
        lookups: [
          { mart: "dim_items", on: ON_CODE, columns: [{ column: "family" }] },
          { mart: "dim_items", on: ON_CODE, columns: [{ column: "family", as: "f2" }] },
        ],
        dimensions: [],
      },
      who,
    );
    expect(message(twice)).toContain(
      "dim_items is looked up twice. Give each lookup of dim_items an alias",
    );
    const lost = await runCommand(
      "cube.draft",
      lookup({
        on: [{ column: "maker", to_column: "item_code", from: "nowhere" }],
        columns: [{ column: "family" }],
      }),
      who,
    );
    expect(message(lost)).toContain("from names nowhere, which isn't a lookup before this one");
  });

  it("reads varchar and text as one type", async () => {
    const { who } = await repoAs();
    const drafted = await runCommand(
      "cube.draft",
      {
        ...UNDATED,
        lookups: [{ mart: "dim_codes", on: [{ column: "item_code", to_column: "code" }] }],
        dimensions: [],
      },
      who,
    );
    expect(drafted).toMatchObject({ ok: true });
  });

  it("has Cube count a lookup key dbt doesn't test, and refuses one that repeats", async () => {
    const { repoDir, who } = await repoAs();
    const tags = {
      ...UNDATED,
      lookups: [{ mart: "dim_tags", on: [{ column: "item_code", to_column: "tag_code" }] }],
      dimensions: [],
    };
    const drafted = await runCommand("cube.draft", tags, who);
    expect(message(drafted)).toContain("dbt doesn't test dim_tags.tag_code as unique");
    const counts = {
      "dipper_lookup_dim_tags.dipper_rows": 10,
      "dipper_lookup_dim_tags.dipper_keys": 9,
    };
    cubeAnswers(fake, "everyone", counts);
    const refused = await runCommand("draft.publish", { kind: "cube", name: "sold_lines" }, who);
    expect(message(refused)).toContain(
      "tag_code of dim_tags isn't different on every row: its 10 rows with a key hold 9 values.",
    );
    cubeAnswers(fake, "everyone", { ...counts, "dipper_lookup_dim_tags.dipper_keys": 10 });
    cubeAnswers(fake, "everyone", { "sold_lines.line_amount": 5 });
    const published = await runCommand("draft.publish", { kind: "cube", name: "sold_lines" }, who);
    expect(published.ok).toBe(true);
    const text = await readFile(join(repoDir, "model", "cubes", "sold_lines.yml"), "utf8");
    expect(text).not.toContain("dipper_rows");
    expect(JSON.stringify(fake.queries)).toContain("dipper_lookup_dim_tags.dipper_keys");
  });
});

describe("cube.change with lookups", () => {
  const linesIn = async (repoDir: string): Promise<string> =>
    readFile(join(repoDir, "model", "cubes", "lines.yml"), "utf8");

  const cubeRuns = (): void => {
    cubeAnswers(fake, "everyone", { "lines.amount": 1 });
  };

  const ADD = {
    cube: "lines",
    lookups: [
      { mart: "dim_items", on: ON_CODE, columns: [{ column: "family", as: "item_family" }] },
    ],
  };

  it("adds lookups to a cube on a table, keeps its metrics, and takes them off again", async () => {
    const { repoDir, who } = await repoAs(true);
    cubeRuns();
    const changed = await runCommand("cube.change", ADD, who);
    expect(changed).toMatchObject({
      ok: true,
      result: { name: "lines", lookups: [{ mart: "dim_items", table: "lake.marts.dim_items" }] },
    });
    const added = cubeIn(await linesIn(repoDir));
    expect(added.sql_table).toBeUndefined();
    expect(added.sql).toContain("LEFT JOIN lake.marts.dim_items AS dim_items");
    expect(added.meta).toMatchObject({ mart: "fct_lines", table: "lake.marts.fct_lines" });
    expect(await linesIn(repoDir)).toContain(
      "      - name: amount\n        sql: amount\n        type: sum\n",
    );
    // Cube ran the cube's metric from the changed file before it was written.
    expect(JSON.stringify(fake.queries)).toContain("lines.amount");
    // The cube is on its lookup mart too.
    await expect(runCommand("mart.get", { mart: "dim_items" }, who)).resolves.toMatchObject({
      ok: true,
      result: { cubes: ["items", "lines"] },
    });
    cubeRuns();
    expect((await runCommand("cube.change", { cube: "lines", lookups: [] }, who)).ok).toBe(true);
    await expect(linesIn(repoDir)).resolves.toBe(LINES_CUBE);
  });

  it("takes a dimension and a metric on a lookup column", async () => {
    const { who } = await repoAs(true);
    cubeRuns();
    expect((await runCommand("cube.change", ADD, who)).ok).toBe(true);
    const dimension = {
      cube: "lines",
      column: "item_family",
      title: "Item family",
      type: "string",
    };
    await expect(runCommand("dimension.draft", dimension, who)).resolves.toMatchObject({
      ok: true,
      result: { name: "lines.item_family" },
    });
    const metric = {
      cube: "lines",
      title: "Families sold",
      description: "Item families with a sale.",
      type: "count_distinct",
      sql: "item_family",
      format: "number",
      better: "higher",
    };
    await expect(runCommand("metric.draft", metric, who)).resolves.toMatchObject({ ok: true });
  });

  it("refuses to take away a lookup column a member reads", async () => {
    const { repoDir, who } = await repoAs(true);
    cubeRuns();
    expect((await runCommand("cube.change", ADD, who)).ok).toBe(true);
    const file = join(repoDir, "model", "cubes", "lines.yml");
    const read = (await linesIn(repoDir)).replace(
      "        primary_key: true\n",
      "        primary_key: true\n      - name: item_family\n        sql: item_family\n        type: string\n",
    );
    await writeFile(file, read);
    const refused = await runCommand("cube.change", { cube: "lines", lookups: [] }, who);
    expect(message(refused)).toContain("lines.item_family reads item_family");
    await expect(linesIn(repoDir)).resolves.toBe(read);
  });
});
