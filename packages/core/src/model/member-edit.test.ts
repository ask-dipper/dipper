// editMember over cube files written by hand: what a change keeps, and what it refuses.
import { describe, expect, it } from "bun:test";
import { editMember } from "./member-edit.ts";

const FILE = `cubes:
  - name: orders
    sql_table: lake.marts.fct_orders
    measures:
      - name: revenue # in dollars
        title: "Revenue"
        description: >-
          Money in,
          before refunds.
        sql: amount
        type: sum
        format: currency
        filters:
          - sql: "{CUBE}.paid" # paid only
        rolling_window: { trailing: 7 day }
        meta:
          owner: finance
          better: higher
      - { name: count, type: count }
`;

const at = (name: string) => ({ place: { cube: "orders", list: "measures" as const }, name });

describe("editMember", () => {
  it("writes over what changed, takes out what the draft dropped, and keeps the rest", () => {
    const to = {
      name: "revenue",
      title: "Net revenue",
      description: "Money in, before refunds.",
      sql: "amount - discount",
      type: "sum",
      meta: { aliases: ["sales"], made_in_dipper: true },
    };
    expect(editMember(FILE, at("revenue"), to)).toBe(`cubes:
  - name: orders
    sql_table: lake.marts.fct_orders
    measures:
      - name: revenue # in dollars
        title: Net revenue
        description: >-
          Money in,
          before refunds.
        sql: amount - discount
        type: sum
        rolling_window: { trailing: 7 day }
        meta:
          owner: finance
          aliases: [sales]
      - { name: count, type: count }
`);
  });

  it("changes nothing when the member already says it all", () => {
    const to = {
      name: "revenue",
      title: "Revenue",
      description: "Money in, before refunds.",
      sql: "amount",
      type: "sum",
      format: "currency",
      filters: [{ sql: "{CUBE}.paid" }],
      meta: { better: "higher" },
    };
    expect(editMember(FILE, at("revenue"), to)).toBe(FILE);
  });

  it("refuses a member written on one line", () => {
    expect(() => editMember(FILE, at("count"), { name: "count", title: "Orders" })).toThrow(
      "writes count on one line. Edit it in the model by hand",
    );
  });

  it("sets meta.unlisted when drafted and removes it when left out", () => {
    const base = {
      name: "revenue",
      title: "Revenue",
      description: "Money in, before refunds.",
      sql: "amount",
      type: "sum",
      format: "currency",
      filters: [{ sql: "{CUBE}.paid" }],
    };
    const unlisted = editMember(FILE, at("revenue"), {
      ...base,
      meta: { better: "higher", unlisted: true },
    });
    expect(unlisted).toContain("          better: higher\n          unlisted: true\n");
    expect(editMember(unlisted, at("revenue"), { ...base, meta: { better: "higher" } })).toBe(FILE);
  });
});
