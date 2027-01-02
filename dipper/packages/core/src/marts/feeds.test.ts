import { describe, expect, it } from "bun:test";
import { readsOf } from "./feeds.ts";

describe("readsOf", () => {
  it.each([
    ["a -- inside a block comment", "/* old -- note */ select * from {{ ref('a') }} /* end */"],
    ["a -- inside a Jinja comment", "{# old -- note #} select * from {{ ref('a') }} {# end #}"],
    [
      "a -- inside text",
      "select * from x where mark <> '--' and id in (select id from {{ ref('a') }})",
    ],
    ["a /* inside text", "select '/*' as mark from {{ ref('a') }} -- */"],
    ["a /* inside a line comment", "-- /*\nselect * from {{ ref('a') }}\n-- */"],
    ["a version", "select * from {{ ref('a', v=2) }}"],
    ["a package and a version", "select * from {{ ref('pkg', 'a', version='2',) }}"],
    ["dashes, in an SQL comment dbt renders", "-- depends_on: {{ ref('a', v=1) }}\nselect 1"],
    ["an apostrophe in an SQL comment", "select 1 /* it's\n{{ ref('a') }} */"],
    ["a Jinja comment's opener in quotes", "select {{ f('{#') }} from {{ ref('a') }} -- #}"],
  ])("finds a model beside %s", (_what, sql) => {
    expect(readsOf(sql).models).toEqual(["a"]);
  });

  it.each([
    "select 1 -- it's ref('a')",
    "select 1 /* it's\nref('a') */",
    "select 1 {# it's\n{{ ref('a') }} #}",
  ])("leaves out a model dbt never renders a ref() to: %s", (sql) => {
    expect(readsOf(sql).models).toEqual([]);
  });

  it("finds a source in an SQL comment, as dbt does", () => {
    expect(readsOf("-- {{ source('web', 'views') }}\nselect 1").sources).toEqual(["web.views"]);
  });
});
