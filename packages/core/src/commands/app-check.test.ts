// app.check says what each component of an app would show, so whoever changed it sees a component
// that no longer draws (concept/agent-runtime.md#checking-an-edit).
import { beforeEach, describe, expect, it } from "vitest";
import { failed } from "./client-repo.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";

const fake = salesCube();
let repo: DraftsRepo;

beforeEach(async () => {
  fake.replies.length = 0;
  repo = await draftsRepo(fake.cube);
});

const totals = {
  annotation: {
    measures: {
      "orders.count": { title: "Orders Count", shortTitle: "Count", type: "number" },
      "orders.cogs": {
        title: "Orders COGS",
        shortTitle: "COGS",
        type: "number",
        format: "currency",
      },
    },
    dimensions: {},
    timeDimensions: {},
  },
  data: [{ "orders.count": "6", "orders.cogs": "1234.5" }],
};

const rounded = {
  op: "dataset.add",
  name: "rounded",
  dataset: { source: "derived", sql: "SELECT ROUND(orders_cogs) AS cogs FROM totals" },
};
const pointAt = (field: string) => ({
  op: "component.update",
  id: "margin",
  set: { dataset: "rounded", field },
});

describe("app.check", () => {
  it("writes what each component shows as the page formats it", async () => {
    fake.replies.push(totals);
    await expect(repo.run("li@acme.com", "app.check", { app: "sales" })).resolves.toEqual({
      ok: true,
      result: {
        components: [
          { id: "orders", type: "kpi", state: "drawn", rows: 1, shows: [["Count"], ["6"]] },
          { id: "margin", type: "kpi", state: "drawn", rows: 1, shows: [["COGS"], ["$1,235"]] },
        ],
      },
    });
  });

  it("says a sketch's placeholder is one, and queries nothing for it", async () => {
    const component = { id: "idea", type: "line", placeholder: { wants: ["orders.count"] } };
    await repo.run("li@acme.com", "app.edit", {
      app: "sales",
      ops: [{ op: "component.add", component }],
    });
    const input = { app: "sales", draft: true, components: ["idea"] };
    await expect(repo.run("li@acme.com", "app.check", input)).resolves.toEqual({
      ok: true,
      result: { components: [{ id: "idea", type: "line", state: "placeholder" }] },
    });
    expect(fake.replies).toHaveLength(0);
  });

  it("names a placeholder's gap: the members it wants that the person can't see or the model lacks", async () => {
    const placeholder = { wants: ["orders.count", "returns.rate"] };
    const component = { id: "returns", type: "kpi", placeholder };
    await repo.run("li@acme.com", "app.edit", {
      app: "sales",
      ops: [{ op: "component.add", component }],
    });
    const input = { app: "sales", draft: true, components: ["returns"] };
    await expect(repo.run("li@acme.com", "app.check", input)).resolves.toEqual({
      ok: true,
      result: {
        components: [
          { id: "returns", type: "kpi", state: "placeholder", missing: ["returns.rate"] },
        ],
      },
    });
  });

  it("writes a table's labels and totals row, with Cube's total for a measure it doesn't name", async () => {
    const component = {
      id: "all",
      type: "table",
      dataset: "totals",
      totals: { "orders.cogs": "average" },
      labels: { "orders.cogs": "Cost of goods" },
    };
    await repo.run("li@acme.com", "app.edit", {
      app: "sales",
      ops: [{ op: "component.add", component }],
    });
    fake.replies.push(totals, totals);
    const input = { app: "sales", draft: true, components: ["all"] };
    await expect(repo.run("li@acme.com", "app.check", input)).resolves.toMatchObject({
      result: {
        components: [
          {
            id: "all",
            shows: [
              ["Count", "Cost of goods"],
              ["6", "$1,235"],
            ],
            totals: ["6", "avg $1,235"],
          },
        ],
      },
    });
  });

  it("names a chart's measure by the label its legend shows", async () => {
    const component = {
      id: "costs",
      type: "bar",
      dataset: "totals",
      y: ["orders.cogs"],
      labels: { "orders.cogs": "Cost of goods" },
    };
    await repo.run("li@acme.com", "app.edit", {
      app: "sales",
      ops: [{ op: "component.add", component }],
    });
    fake.replies.push(totals);
    const input = { app: "sales", draft: true, components: ["costs"] };
    await expect(repo.run("li@acme.com", "app.check", input)).resolves.toMatchObject({
      result: { components: [{ id: "costs", shows: [["Cost of goods"], ["$1,235"]] }] },
    });
  });

  it("draws a chart whose x is a time dimension its dataset buckets by day", async () => {
    fake.members.set("everyone", [
      { name: "orders.count", kind: "measure" },
      { name: "orders.ordered_at", kind: "dimension" },
    ]);
    const dataset = {
      measures: ["orders.count", "orders.cogs"],
      timeDimension: { dimension: "orders.ordered_at", granularity: "day" },
    };
    const component = {
      id: "trend",
      type: "combo",
      dataset: "daily",
      x: "orders.ordered_at",
      bars: ["orders.count"],
      lines: ["orders.cogs"],
    };
    const edited = await repo.run("li@acme.com", "app.edit", {
      app: "sales",
      ops: [
        { op: "dataset.add", name: "daily", dataset },
        { op: "component.add", component },
      ],
    });
    expect(edited).toMatchObject({ ok: true });
    fake.replies.push({
      annotation: {
        measures: totals.annotation.measures,
        dimensions: {},
        timeDimensions: {
          "orders.ordered_at.day": {
            title: "Orders Ordered at",
            shortTitle: "Day",
            type: "time",
            granularity: {},
          },
        },
      },
      data: [
        {
          "orders.ordered_at.day": "2026-03-02T00:00:00.000",
          "orders.count": "6",
          "orders.cogs": "1234.5",
        },
      ],
    });
    const input = { app: "sales", draft: true, components: ["trend"] };
    await expect(repo.run("li@acme.com", "app.check", input)).resolves.toMatchObject({
      result: {
        components: [
          {
            id: "trend",
            state: "drawn",
            rows: 1,
            shows: [
              ["Day", "Count", "COGS"],
              ["Mar 2, 2026", "6", "$1,235"],
            ],
          },
        ],
      },
    });
  });

  it("counts a section as drawn, with nothing read for it", async () => {
    const section = { id: "top", type: "section", title: "Sales" };
    await repo.run("li@acme.com", "app.edit", {
      app: "sales",
      ops: [{ op: "component.add", component: section }],
    });
    const input = { app: "sales", draft: true, components: ["top"] };
    await expect(repo.run("li@acme.com", "app.check", input)).resolves.toEqual({
      ok: true,
      result: { components: [{ id: "top", type: "section", state: "drawn" }] },
    });
  });

  it("counts a note with text as drawn, and one with none as empty", async () => {
    const notes = [
      { id: "note", type: "markdown", text: "Net revenue counts each sale." },
      { id: "blank", type: "markdown", text: " \n" },
    ];
    await repo.run("li@acme.com", "app.edit", {
      app: "sales",
      ops: notes.map((component) => ({ op: "component.add", component })),
    });
    const input = { app: "sales", draft: true, components: ["note", "blank"] };
    await expect(repo.run("li@acme.com", "app.check", input)).resolves.toEqual({
      ok: true,
      result: {
        components: [
          { id: "note", type: "markdown", state: "drawn" },
          { id: "blank", type: "markdown", state: "empty" },
        ],
      },
    });
  });

  it("says which column a draft's component can't find, and the ones the dataset has", async () => {
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [rounded, pointAt("rev")] });
    fake.replies.push(totals);
    const input = { app: "sales", draft: true, components: ["margin"] };
    await expect(repo.run("li@acme.com", "app.check", input)).resolves.toEqual({
      ok: true,
      result: {
        components: [
          {
            id: "margin",
            type: "kpi",
            state: "failed",
            problem: "Dataset rounded has no rev. Its columns are: cogs.",
          },
        ],
      },
    });
  });

  it("shows a column the SQL renamed without the measure's format", async () => {
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [rounded, pointAt("cogs")] });
    fake.replies.push(totals);
    const input = { app: "sales", draft: true, components: ["margin"] };
    await expect(repo.run("li@acme.com", "app.check", input)).resolves.toMatchObject({
      result: { components: [{ id: "margin", state: "drawn", shows: [["cogs"], ["1,235"]] }] },
    });
  });

  it("writes a number in the format its component sets", async () => {
    const whole = { op: "component.update", id: "margin", set: { format: { decimals: 0 } } };
    const edited = await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [whole] });
    expect(edited).toMatchObject({ ok: true });
    fake.replies.push(totals);
    const input = { app: "sales", draft: true, components: ["margin"] };
    await expect(repo.run("li@acme.com", "app.check", input)).resolves.toMatchObject({
      result: { components: [{ id: "margin", state: "drawn", shows: [["COGS"], ["$1,235"]] }] },
    });
  });

  it("reports a dataset that fails, and one with no rows", async () => {
    const broken = {
      ...rounded,
      dataset: { source: "derived", sql: "SELECT no_such_column FROM totals" },
    };
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [broken, pointAt("cogs")] });
    fake.replies.push({ ...totals, data: [] });
    const result = await repo.run("li@acme.com", "app.check", { app: "sales", draft: true });
    expect(result).toMatchObject({
      result: {
        components: [
          { id: "orders", state: "empty", rows: 0 },
          { id: "margin", state: "failed" },
        ],
      },
    });
    expect(JSON.stringify(result)).toContain("no_such_column");
  });

  it("refuses a component the app doesn't have", async () => {
    await expect(
      repo.run("li@acme.com", "app.check", { app: "sales", components: ["nope"] }),
    ).resolves.toEqual(failed("not_found", "App sales has no component nope."));
  });

  it("checks a driver_tree component's visible nodes and fails when a node fails", async () => {
    const tree = {
      id: "tree",
      type: "driver_tree" as const,
      root: {
        id: "rev",
        label: "Net revenue",
        dataset: "totals",
        field: "orders.cogs",
        children: [
          {
            id: "ord",
            label: "Orders",
            dataset: "totals",
            field: "orders.count",
            collapsed: true,
            children: [
              { id: "hidden", label: "Collapsed", dataset: "totals", field: "orders.cogs" },
            ],
          },
        ],
      },
    };
    await repo.run("li@acme.com", "app.edit", {
      app: "sales",
      ops: [{ op: "component.add", component: tree }],
    });
    fake.replies.push(totals);
    const result = await repo.run("li@acme.com", "app.check", {
      app: "sales",
      draft: true,
      components: ["tree"],
    });
    expect(result).toMatchObject({
      ok: true,
      result: {
        components: [
          {
            id: "tree",
            type: "driver_tree",
            state: "drawn",
            shows: [
              ["Node", "Value"],
              ["Net revenue", "$1,235"],
              ["Orders", "6"],
            ],
          },
        ],
      },
    });
  });
});
