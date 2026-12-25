import { expect, it } from "bun:test";
import { exactCall } from "./exact-call.ts";

it("writes every value, with long text readable and nested under its key", () => {
  const sql = "SELECT true\nFROM orders\nload: other";
  expect(exactCall("alert.create", { name: "Always", sql, days: [1, 2] })).toBe(
    [
      "alert.create",
      "  name: Always",
      "  sql: |-",
      "    SELECT true",
      "    FROM orders",
      "    load: other",
      "  days:",
      "    - 1",
      "    - 2",
    ].join("\n"),
  );
});

it("writes out characters that wouldn't show", () => {
  expect(exactCall("app.set", { title: "a\u202eb\u200b" })).toBe(
    String.raw`app.set
  title: a\u202eb\u200b`,
  );
});
