import { expect, it } from "bun:test";
import { collected } from "./all-rows.ts";
import type { SqlPage } from "./column-page.ts";

it("marks rows incomplete when any page left some out, not only the last", async () => {
  const columns: SqlPage["columns"] = [{ name: "orders.count", title: "Orders", type: "number" }];
  async function* pages() {
    yield await Promise.resolve({ columns, rows: [], truncated: true });
    yield { columns, rows: [{ "orders.count": 12 }], truncated: false };
  }
  expect(await collected(pages(), columns)).toEqual({
    columns,
    rows: [{ "orders.count": 12 }],
    truncated: true,
  });
});
