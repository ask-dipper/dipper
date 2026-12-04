// Runs warehouse.query against the real Cube in the local stack (compose.yaml), so a developer's
// SELECT reaches Acme's DuckLake through a draft cube, and its rows come back in its order, each
// value as its own type. `pnpm test:stack` starts the stack first.
import Type from "typebox";
import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import type { Envelope } from "../command.ts";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { runCommand } from "../registry.ts";

const config = readTestStack();

async function query(sql: string): Promise<Envelope> {
  const context = await contextFor(config, "dev@acme.com", { name: "chat" });
  return runCommand("warehouse.query", { sql }, context);
}

const Counted = Type.Object({
  ok: Type.Literal(true),
  result: Type.Object({ rows: Type.Array(Type.Object({ n: Type.Number() })) }),
});

describe("warehouse.query against Cube", () => {
  it("finds a model's duplicates, in the query's order", async () => {
    const outcome = await query(
      "select product_type, count(*) as n from lake.marts.dim_products group by 1 having count(*) > 1 order by n desc, product_type",
    );
    expect(outcome).toMatchObject({ ok: true, result: { truncated: false } });
    const counts = Value.Parse(Counted, outcome).result.rows.map((row) => row.n);
    expect(counts.length).toBeGreaterThan(0);
    expect(counts).toEqual(counts.toSorted((a, b) => b - a));
  });

  it("keeps each value's type, a long whole number as its digits, and says when rows were left out", async () => {
    await expect(
      query(
        "select 1.5::double as d, 12345678901234567890::hugeint as big, null as none, [1, 2] as list",
      ),
    ).resolves.toEqual({
      ok: true,
      result: {
        rows: [{ d: 1.5, big: "12345678901234567890", none: null, list: [1, 2] }],
        truncated: false,
      },
    });
    const many = await query("select i from (select unnest(range(500)) as i) order by i desc");
    expect(many).toMatchObject({ ok: true, result: { truncated: true } });
  });

  it("finds tables through information_schema", async () => {
    const outcome = await query(
      "select table_schema from information_schema.tables where table_catalog = 'lake' and table_name = 'dim_products'",
    );
    expect(outcome).toMatchObject({ ok: true, result: { rows: [{ table_schema: "marts" }] } });
  });
});
