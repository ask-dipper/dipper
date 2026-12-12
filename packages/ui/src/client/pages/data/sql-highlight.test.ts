// How the SQL tab splits a dbt file into the pieces it colors.
import { describe, expect, it } from "bun:test";
import { sqlTokens } from "./sql-highlight.ts";

describe("sqlTokens", () => {
  it("marks keywords, functions, strings, numbers, and dbt's Jinja", () => {
    expect(sqlTokens("select sum(x), 'a' from {{ ref('b') }} limit 10")).toEqual([
      { kind: "keyword", text: "select" },
      { kind: "plain", text: " " },
      { kind: "function", text: "sum" },
      { kind: "plain", text: "(x), " },
      { kind: "string", text: "'a'" },
      { kind: "plain", text: " " },
      { kind: "keyword", text: "from" },
      { kind: "plain", text: " " },
      { kind: "jinja", text: "{{ ref('b') }}" },
      { kind: "plain", text: " " },
      { kind: "keyword", text: "limit" },
      { kind: "plain", text: " " },
      { kind: "number", text: "10" },
    ]);
  });

  it("matches keywords in any case and leaves column names plain", () => {
    expect(sqlTokens("SELECT order_id")).toEqual([
      { kind: "keyword", text: "SELECT" },
      { kind: "plain", text: " order_id" },
    ]);
  });

  it("marks SQL and Jinja comments, and keeps an unclosed piece to the end", () => {
    expect(sqlTokens("-- note\n{# skip #}/* open")).toEqual([
      { kind: "comment", text: "-- note" },
      { kind: "plain", text: "\n" },
      { kind: "comment", text: "{# skip #}" },
      { kind: "comment", text: "/* open" },
    ]);
  });

  it("keeps every character, so the text and line numbers still match", () => {
    const sql = "with a as (\n  select 'it''s' as b, \"Q\".c\n  {% if x %}1.5{% endif %}\n)";
    expect(
      sqlTokens(sql)
        .map((token) => token.text)
        .join(""),
    ).toBe(sql);
  });
});
