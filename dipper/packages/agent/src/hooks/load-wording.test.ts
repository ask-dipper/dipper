import { expect, test } from "bun:test";
import { LOAD_WORDINGS } from "./load-wording.ts";

test("Confirming an emptied table names the source, the table and the rows that go.", () => {
  const input = { source: "bigquery", connection: "vendor", table: "items", preview: "p" };
  const ask = (rows: number) => LOAD_WORDINGS["source.table.empty.apply"]?.({ ...input, rows });
  expect(ask(1234)?.question).toBe(
    "Delete the 1,234 rows of items of bigquery.vendor, which its source has emptied? It can't be undone.",
  );
  expect(ask(1)?.question).toContain("the 1 row of items");
});
