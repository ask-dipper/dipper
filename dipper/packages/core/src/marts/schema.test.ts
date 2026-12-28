import { expect, it } from "bun:test";
import { schemaOf } from "./schema.ts";

it("looks up the schema along one model's path without scanning its siblings", () => {
  let reads = 0;
  const reports = {
    "+schema": "shared",
    orders: { schema: "sales" },
    archive: { "+schema": "{{ target.name }}" },
    get unrelated() {
      reads++;
      return {};
    },
  };
  const project = { name: "store", models: { store: { reports } } };
  expect(schemaOf(project, ["reports", "orders"], "")).toBe("sales");
  expect(schemaOf(project, ["reports", "products"], "")).toBe("shared");
  expect(schemaOf(project, ["reports", "archive", "orders"], "")).toBeUndefined();
  expect(schemaOf(project, ["reports", "orders"], "{{ config(schema='own') }}")).toBe("own");
  expect(reads).toBe(0);
});
