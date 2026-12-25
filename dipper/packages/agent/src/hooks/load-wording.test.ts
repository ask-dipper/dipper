import { expect, test } from "bun:test";
import { LOAD_WORDINGS } from "./load-wording.ts";

test("Checking a key names the columns, the table and the days, and says the source bills.", () => {
  const wording = LOAD_WORDINGS["source.table.key.check"]?.({
    source: "bigquery",
    connection: "vendor",
    table: "shipments",
    primary_key: ["order_id", "line_id"],
    window_column: "updated_at",
    from: "2026-11-01",
    to: "2026-11-03",
  });
  expect(wording?.question).toBe(
    "Check the key order_id and line_id on shipments of bigquery.vendor, from 2026-11-01 to 2026-11-03?",
  );
  expect(wording?.allowing).toContain("bills for the read");
});

test("Confirming an emptied table names the source, the table and the rows that go.", () => {
  const input = { source: "bigquery", connection: "vendor", table: "items", preview: "p" };
  const ask = (rows: number) => LOAD_WORDINGS["source.table.empty.apply"]?.({ ...input, rows });
  expect(ask(1234)?.question).toBe(
    "Delete the 1,234 rows of items of bigquery.vendor, which its source has emptied? It can't be undone.",
  );
  expect(ask(1)?.question).toContain("the 1 row of items");
});
