// Runs warehouse.query against the real Cube in the local stack (compose.yaml), so a developer's
// SELECT reaches Acme's warehouse through a draft cube, and its rows come back in its order, each
// value as its own type. `pnpm test:stack` starts the stack first.
import Type from "typebox";
import { Value } from "typebox/value";
import { describe, expect, it } from "bun:test";
import type { Envelope } from "../calls/command.ts";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { runCommand } from "../registry.ts";
import { memoryAudit } from "../usage/audit.ts";

const config = readTestStack();

const query = async (sql: string): Promise<Envelope> =>
  runCommand(
    "warehouse.query",
    { sql },
    await contextFor(config, "dev@acme.com", { name: "chat" }),
  );

/** Saves a file, which only the CLI does, and only when it can be recorded. */
async function save(sql: string): Promise<Envelope> {
  const surface = { name: "cli", via: "process", scope: "write" } as const;
  const context = await contextFor(config, "dev@acme.com", surface);
  return runCommand("warehouse.export", { sql }, { ...context, audit: memoryAudit() });
}

const Counted = Type.Object({
  ok: Type.Literal(true),
  result: Type.Object({ rows: Type.Array(Type.Object({ n: Type.Number() })) }),
});

const Saved = Type.Object({ result: Type.Object({ csv: Type.String() }) });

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
    expect(
      await query(
        "select 1.5::double as d, 12345678901234567890::hugeint as big, null as none, [1, 2] as list",
      ),
    ).toEqual({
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

  it("saves what an answer would leave out or cut, in the query's order", async () => {
    const sql =
      "select i, repeat('x', 300) as note from (select unnest(range(500)) as i) order by i desc";
    const rows = Array.from({ length: 500 }, (_, i) => `${String(499 - i)},${"x".repeat(300)}`);
    expect(await save(sql)).toMatchObject({
      ok: true,
      result: { csv: `${["i,note", ...rows].join("\r\n")}\r\n` },
    });
  });

  it("saves a result of several pages, each row once", async () => {
    const sql = "select i from (select unnest(range(120000)) as i) order by i desc";
    const rows = Array.from({ length: 120_000 }, (_, i) => String(119_999 - i));
    const saved = await save(sql);
    expect(saved).toMatchObject({ ok: true });
    expect(Value.Parse(Saved, saved).result.csv === `${["i", ...rows].join("\r\n")}\r\n`).toBe(
      true,
    );
  });

  it("refuses a result whose rows differ from page to page", async () => {
    const sql = "select i, random() as r from (select unnest(range(60000)) as i)";
    expect(await save(sql)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
  });
});
