import { describe, expect, it } from "bun:test";
import { setWording } from "./wording-edit.ts";

const ORDERS = `# Acme's orders.
cubes:
  - name: orders
    sql_table: lake.marts.fct_orders
    measures:
      - name: count
        title: Orders
        description: Orders placed. # as finance counts them
        type: count
        meta:
          icon: shopping-cart
          aliases: [order count, number of orders] # what people say
          better: higher
      - name: value
        title: Order value
        description: >-
          What the orders were worth,
          before refunds.
        sql: order_value
        type: sum
        meta: { better: higher }
      - name: units
        title: Units
        sql: quantity
        type: sum
        meta: { aliases: [quantity], better: higher }
      - name: cogs
        sql: cost
        type: sum
      - name: returns
        title: Returns
        type: count
        meta:
          aliases: [refunds]
    dimensions:
      - name: count
        sql: n
        type: number
`;

/** The lines that differ, as "-old" and "+new", for a change that keeps the line count or not. */
function changed(before: string, after: string): string[] {
  const old = before.split("\n");
  const now = after.split("\n");
  return [
    ...old.filter((line) => !now.includes(line)).map((line) => `-${line}`),
    ...now.filter((line) => !old.includes(line)).map((line) => `+${line}`),
  ];
}

const TITLES: Readonly<Record<string, string>> = {
  count: "Orders",
  value: "Order value",
  units: "Units",
  returns: "Returns",
};

const edit = (measure: string, description: string, aliases: string[]) =>
  changed(
    ORDERS,
    setWording(
      ORDERS,
      { cube: "orders", measure },
      { title: TITLES[measure] ?? measure, description, aliases },
    ),
  );

describe("setWording", () => {
  it("replaces a description and keeps the comment after it", () => {
    expect(
      edit("count", "Orders placed, less cancelled.", ["order count", "number of orders"]),
    ).toEqual([
      "-        description: Orders placed. # as finance counts them",
      "+        description: Orders placed, less cancelled. # as finance counts them",
    ]);
  });

  it("replaces aliases in a block meta, as a list on one line", () => {
    expect(edit("count", "Orders placed.", ["order count", "sales, by order"])).toEqual([
      "-          aliases: [order count, number of orders] # what people say",
      '+          aliases: [order count, "sales, by order"] # what people say',
    ]);
  });

  it("replaces a folded description", () => {
    expect(edit("value", "What the orders were worth.", [])).toEqual([
      "-        description: >-",
      "-          What the orders were worth,",
      "-          before refunds.",
      "+        description: What the orders were worth.",
    ]);
  });

  it("writes a long description over lines Cube reads back as one", () => {
    const long = "What the orders were worth: before refunds, and after every discount. ".repeat(3);
    const after = setWording(
      ORDERS,
      { cube: "orders", measure: "value" },
      { title: "Order value", description: long.trim(), aliases: [] },
    );
    expect(after).toContain("\n        sql: order_value\n");
    expect(after.split("\n").every((line) => line.length <= 110)).toBe(true);
  });

  it("adds aliases to a meta written on one line", () => {
    expect(edit("value", "What the orders were worth, before refunds.", ["AOV total"])).toEqual([
      "-        meta: { better: higher }",
      "+        meta: { better: higher, aliases: [AOV total] }",
    ]);
  });

  it("removes aliases from a meta written on one line", () => {
    const after = setWording(
      ORDERS,
      { cube: "orders", measure: "units" },
      { title: "Units", description: "Things sold.", aliases: [] },
    );
    expect(after).toContain(`      - name: units
        title: Units
        description: Things sold.
        sql: quantity
        type: sum
        meta: { better: higher }
      - name: cogs
`);
  });

  it("adds a title, a description, and a meta to a measure that has none", () => {
    const after = setWording(
      ORDERS,
      { cube: "orders", measure: "cogs" },
      {
        title: "Cost of goods",
        description: "What the goods cost.",
        aliases: ["COGS"],
        icon: "receipt",
      },
    );
    expect(after).toContain(`      - name: cogs
        title: Cost of goods
        description: What the goods cost.
        sql: cost
        type: sum
        meta:
          aliases: [COGS]
          icon: receipt
      - name: returns
`);
  });

  it("adds aliases to a block meta that has none, and removes the only ones with their meta", () => {
    const withIcon = ORDERS.replace("          aliases: [refunds]\n", "          icon: undo\n");
    const after = setWording(
      withIcon,
      { cube: "orders", measure: "returns" },
      { title: "Returns", description: "Orders sent back.", aliases: ["refunds"] },
    );
    expect(after).toContain("          icon: undo\n          aliases: [refunds]\n    dimensions:");
    const without = setWording(
      ORDERS,
      { cube: "orders", measure: "returns" },
      { title: "Returns", description: "Orders sent back.", aliases: [] },
    );
    expect(without).toContain(`      - name: returns
        title: Returns
        description: Orders sent back.
        type: count
    dimensions:
`);
  });

  it("returns the text as it was when nothing changes", () => {
    const same = {
      title: "Orders",
      description: "Orders placed.",
      aliases: ["order count", "number of orders"],
      icon: "shopping-cart",
    };
    expect(setWording(ORDERS, { cube: "orders", measure: "count" }, same)).toBe(ORDERS);
  });

  it("sets a title and an icon, and leaves an icon alone when none is given", () => {
    const set = (measure: string, title: string, icon?: string) =>
      changed(
        ORDERS,
        setWording(
          ORDERS,
          { cube: "orders", measure },
          {
            title,
            description: "Orders placed.",
            aliases: ["order count", "number of orders"],
            icon,
          },
        ),
      );
    expect(set("count", "Orders: all", "receipt")).toEqual([
      "-        title: Orders",
      "-          icon: shopping-cart",
      '+        title: "Orders: all"',
      "+          icon: receipt",
    ]);
    expect(set("count", "Orders")).toEqual([]);
    const flowMeta = setWording(
      ORDERS,
      { cube: "orders", measure: "units" },
      { title: "Units", description: "Things sold.", aliases: [], icon: "package" },
    );
    expect(flowMeta).toContain("        meta: { better: higher, icon: package }\n");
  });

  it("refuses a measure the file doesn't hold", () => {
    expect(() =>
      setWording(
        ORDERS,
        { cube: "orders", measure: "nope" },
        { title: "x", description: "x", aliases: [] },
      ),
    ).toThrow("has no metric named nope");
  });

  it("refuses a measure written on one line", () => {
    const flow = ORDERS.replace(
      "      - name: cogs\n        sql: cost\n        type: sum\n",
      "      - { name: cogs, sql: cost, type: sum }\n",
    );
    expect(() =>
      setWording(
        flow,
        { cube: "orders", measure: "cogs" },
        { title: "x", description: "x", aliases: [] },
      ),
    ).toThrow("Edit it in the model by hand");
  });
});
