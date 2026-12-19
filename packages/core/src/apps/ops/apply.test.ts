import { readFile } from "node:fs/promises";
import { describe, expect, it } from "bun:test";
import { isMap, isSeq, parseDocument, type Document } from "yaml";
import { applyOp } from "./apply.ts";
import type { AppOp } from "@dipper/contracts";

const APP = `# Sales, for tests.
id: sales
title: Sales
inputs:
  range: { type: date_range } # the dates
  floor: { type: number }
datasets:
  totals:
    measures: [orders.count]
    timeDimension: { dimension: orders.ordered_at, dateRange: $range }
    compare: true # also fetches the comparison
  spare:
    measures: [orders.net_revenue] # one for now
layout:
  - { id: a, type: kpi, at: { x: 0, y: 0, w: 6, h: 8 }, dataset: totals, field: orders.count }
  - { id: b, type: kpi, at: { x: 6, y: 0, w: 6, h: 8 }, dataset: totals, field: orders.count } # keep me
  - { id: c, type: table, at: { x: 0, y: 8, w: 8, h: 22 }, dataset: totals }
  - { id: d, type: kpi, at: { x: 8, y: 8, w: 4, h: 8 }, dataset: totals, field: orders.count }
  - { id: e, type: kpi, at: { x: 8, y: 16, w: 4, h: 8 }, dataset: totals, field: orders.count }
`;

const kpi = (id: string) => ({
  id,
  type: "kpi" as const,
  dataset: "totals",
  field: "orders.count",
});

/** Applies ops in turn to the test app. */
function edit(...ops: AppOp[]): Document {
  let doc: Document = parseDocument(APP);
  for (const op of ops) {
    doc = applyOp(doc, op, "monday");
  }
  return doc;
}

/** The layout in short, in the file's order: each component's id, column and row, and size. */
function shape(doc: Document): string[] {
  const layout = doc.get("layout", true);
  return (isSeq(layout) ? layout.items : []).map((node) => {
    const at = isMap(node) ? node.get("at", true) : undefined;
    const part = (name: string): string => String(isMap(at) ? at.get(name) : "?");
    const id = String(isMap(node) ? node.get("id") : "?");
    return `${id} ${part("x")},${part("y")} ${part("w")}x${part("h")}`;
  });
}

const START = ["a 0,0 6x8", "b 6,0 6x8", "c 0,8 8x22", "d 8,8 4x8", "e 8,16 4x8"];

describe("applyOp", () => {
  it("adds a component at the first free place, at its kind's usual size, and keeps comments", () => {
    const doc = edit({ op: "component.add", component: kpi("x") });
    expect(shape(doc)).toEqual([...START, "x 8,24 4x8"]);
    const text = String(doc);
    expect(text).toContain("# Sales, for tests.");
    expect(text).toContain("# the dates");
    expect(text).toContain("# keep me");
    expect(text).toContain(
      "{ id: x, type: kpi, at: { x: 8, y: 24, w: 4, h: 8 }, dataset: totals, field: orders.count }",
    );
  });

  it("adds a section at the full width, renames it, and keeps its title", () => {
    const section = { id: "top", type: "section" as const, title: "Sales" };
    const added: AppOp = { op: "component.add", component: section, at: { x: 0, y: 0 } };
    expect(shape(edit(added))).toEqual([
      "top 0,0 12x3",
      "a 0,3 6x8",
      "b 6,3 6x8",
      "c 0,11 8x22",
      "d 8,11 4x8",
      "e 8,19 4x8",
    ]);
    expect(shape(edit({ ...added, at: { y: 0, h: 9 } }))).toEqual(shape(edit(added)));
    expect(() => edit(added, { op: "layout.resize", id: "top", h: 8 })).toThrow("fixed height");
    const renamed = edit(added, { op: "component.update", id: "top", set: { title: "Orders" } });
    expect(String(renamed)).toContain(
      "type: section, at: { x: 0, y: 0, w: 12, h: 3 }, title: Orders }",
    );
    expect(() => edit(added, { op: "component.update", id: "top", set: { title: null } })).toThrow(
      "That change would leave the app with problems",
    );
    expect(() => edit(added, { op: "layout.resize", id: "top", w: 6 })).toThrow(
      "top is 6 wide, and needs a w of at least 12: set it with { op: layout.resize, id: top, w: 12 }.",
    );
  });

  it("adds a full-width summary, edits its sources and keeps fixed nulls", () => {
    const added: AppOp = {
      op: "component.add",
      component: { id: "brief", type: "dynamic_summary", prompt: "Explain orders." },
    };
    expect(shape(edit(added))).toEqual([...START, "brief 0,30 12x10"]);
    const set = {
      prompt: "What changed?\nStart with orders.",
      context: ["a", "c"],
      refresh: { kind: "daily", time: "08:15" },
      fixed: { range: null, floor: 10 },
    };
    const updated: AppOp = { op: "component.update", id: "brief", set };
    const doc = parseDocument(String(edit(added, updated)));
    const brief = doc.getIn(["layout", START.length], true);
    expect(isMap(brief) ? brief.toJS(doc) : undefined).toMatchObject(set);
    expect(() =>
      edit(added, { ...updated, set: { refresh: { kind: "daily", time: "25:00" } } }),
    ).toThrow(/refresh/);
    expect(() => edit(added, updated, { op: "component.remove", id: "a" })).toThrow(
      "Summary brief: a isn't a component that reads a dataset.",
    );
    expect(() => edit(added, { op: "layout.resize", id: "brief", w: 2 })).toThrow("at least 3");
    expect(() => edit(added, { op: "layout.resize", id: "brief", h: 5 })).toThrow("at least 6");
  });

  it("uses the displayed row when inserting below a taller legacy section", () => {
    const doc = parseDocument(
      "id: sales\ntitle: Sales\nlayout:\n  - {id: top, type: section, title: Sales, at: {x: 0, y: 0, w: 12, h: 8}}\n  - {id: notes, type: markdown, text: Details, at: {x: 0, y: 8, w: 12, h: 8}}",
    );
    const next = applyOp(
      doc,
      {
        op: "component.add",
        component: { id: "new_note", type: "markdown", text: "" },
        at: { x: 0, y: 3, w: 12, h: 8 },
      },
      "monday",
    );
    expect(shape(next)).toEqual(["top 0,0 12x3", "new_note 0,3 12x8", "notes 0,11 12x8"]);
  });

  it("leaves the document it was given unchanged", () => {
    const original = parseDocument(APP);
    applyOp(original, { op: "component.remove", id: "a" }, "monday");
    expect(String(original)).toBe(String(parseDocument(APP)));
  });

  it("refuses a change that would leave the app with problems", () => {
    expect(() => edit({ op: "component.add", component: kpi("x"), at: { x: 10, y: 0 } })).toThrow(
      "That change would leave the app with problems: x reaches past the 12th column: x 10 + w 4 is more than 12.",
    );
    expect(() => edit({ op: "component.add", component: kpi("a") })).toThrow(
      "A component already has the id a.",
    );
    expect(() => edit({ op: "layout.move", id: "nope", x: 0, y: 0 })).toThrow(
      "There is no component nope.",
    );
  });

  it("adds a component at a place that was asked for, and moves what was there below", () => {
    const doc = edit({
      op: "component.add",
      component: kpi("x"),
      at: { x: 0, y: 0, w: 12 },
    });
    expect(shape(doc)).toEqual([
      "x 0,0 12x8",
      "a 0,8 6x8",
      "b 6,8 6x8",
      "c 0,16 8x22",
      "d 8,16 4x8",
      "e 8,24 4x8",
    ]);
  });

  it("adds a component in a column that was asked for, at the first free row there", () => {
    expect(shape(edit({ op: "component.add", component: kpi("x"), at: { x: 9, w: 3 } }))).toEqual([
      ...START,
      "x 9,24 3x8",
    ]);
  });

  it("starts the list of a new app's first component", () => {
    const empty = parseDocument(
      "id: one\ntitle: One\ndatasets: { totals: { measures: [orders.count] } }\nlayout: []\n",
    );
    const doc = applyOp(empty, { op: "component.add", component: kpi("x") }, "monday");
    expect(String(doc)).toContain(
      "layout:\n  - { id: x, type: kpi, at: { x: 0, y: 0, w: 4, h: 8 }, dataset: totals, field: orders.count }\n",
    );
  });

  it("updates a component's fields, and null removes one", () => {
    const doc = edit({
      op: "component.update",
      id: "d",
      set: { title: "Orders", dataset: "spare", field: "orders.net_revenue" },
    });
    expect(doc.getIn(["layout", 3, "title"])).toBe("Orders");
    const cleared = edit(
      { op: "component.update", id: "c", set: { title: "T" } },
      { op: "component.update", id: "c", set: { title: null } },
    );
    expect(cleared.getIn(["layout", 2, "title"])).toBeUndefined();
    expect(() => edit({ op: "component.update", id: "c", set: { id: "z" } })).toThrow(
      "Ops find components by id, so it can't change.",
    );
    expect(() =>
      edit({ op: "component.update", id: "c", set: { at: { x: 0, y: 0, w: 8, h: 22 } } }),
    ).toThrow("A component's place changes with layout.move and its size with layout.resize.");
    expect(() => edit({ op: "component.update", id: "c", set: { dataset: "nope" } })).toThrow(
      /would leave the app with problems: .*nope/,
    );
  });

  it("removes a component, and what was below it floats up", () => {
    // The table is held down by b, which shares its columns.
    expect(shape(edit({ op: "component.remove", id: "a" }))).toEqual(START.slice(1));
    expect(
      shape(edit({ op: "component.remove", id: "a" }, { op: "component.remove", id: "b" })),
    ).toEqual(["c 0,0 8x22", "d 8,0 4x8", "e 8,8 4x8"]);
  });

  it("moves a component, pushing what it lands on below and floating everything up", () => {
    const doc = edit({ op: "layout.move", id: "e", x: 8, y: 0 });
    expect(shape(doc)).toEqual([
      "a 0,0 6x8",
      "e 8,0 4x8",
      "b 6,8 6x8",
      "c 0,16 8x22",
      "d 8,16 4x8",
    ]);
    // Only the numbers that changed are rewritten, so b keeps its comment.
    expect(String(doc)).toContain(
      "at: { x: 6, y: 8, w: 6, h: 8 }, dataset: totals, field: orders.count } # keep me",
    );
    // Below the table, the component stays there, and leaves its old room empty beside b.
    expect(shape(edit({ op: "layout.move", id: "a", x: 0, y: 30 }))).toEqual([
      ...START.slice(1),
      "a 0,30 6x8",
    ]);
    // Dropped on the table, it floats back up to where it was, and so does the table.
    expect(shape(edit({ op: "layout.move", id: "a", x: 0, y: 20 }))).toEqual(START);
  });

  it("resizes a component, pushing what it grows over below", () => {
    expect(shape(edit({ op: "layout.resize", id: "a", w: 12 }))).toEqual([
      "a 0,0 12x8",
      "b 6,8 6x8",
      "c 0,16 8x22",
      "d 8,16 4x8",
      "e 8,24 4x8",
    ]);
    expect(shape(edit({ op: "layout.resize", id: "d", w: 2, h: 10 }))).toEqual([
      "a 0,0 6x8",
      "b 6,0 6x8",
      "c 0,8 8x22",
      "d 8,8 2x10",
      "e 8,18 4x8",
    ]);
    // What was below a component that got shorter rises.
    expect(
      shape(edit({ op: "layout.resize", id: "d", h: 10 }, { op: "layout.resize", id: "d", h: 8 })),
    ).toEqual(START);
    expect(() => edit({ op: "layout.resize", id: "a", w: 1 })).toThrow(
      "That would be too small to draw: a is 1 wide, and needs a w of at least 2: set it with { op: layout.resize, id: a, w: 2 }.",
    );
    expect(() => edit({ op: "layout.resize", id: "d", w: 6 })).toThrow(
      "d reaches past the 12th column: x 8 + w 6 is more than 12.",
    );
    expect(() => edit({ op: "layout.resize", id: "a" })).toThrow("Give a w, an h, or both.");
  });

  it("updates fields, keeping their comments, their form, and every other line", () => {
    const doc = edit(
      { op: "dataset.update", name: "totals", set: { compare: false } },
      { op: "dataset.update", name: "spare", set: { measures: ["orders.count", "orders.cogs"] } },
    );
    expect(String(doc)).toBe(
      APP.replace("compare: true # also", "compare: false # also").replace(
        "measures: [orders.net_revenue] # one",
        "measures: [orders.count, orders.cogs] # one",
      ),
    );
  });

  it("prints the fixture apps as they are written, apart from the changed line", async () => {
    const file = new URL(
      "../../../../../fixtures/client/apps/weekly-sales/app.yaml",
      import.meta.url,
    );
    const text = await readFile(file, "utf8");
    const op: AppOp = { op: "dataset.update", name: "totals", set: { compare: false } };
    expect(String(applyOp(parseDocument(text), op, "monday"))).toBe(
      text.replace("compare: true #", "compare: false #"),
    );
  });

  it("adds, updates, and removes datasets", () => {
    const doc = edit(
      { op: "dataset.add", name: "by_day", dataset: { measures: ["orders.count"] } },
      { op: "dataset.update", name: "by_day", set: { limit: 10 } },
    );
    expect(doc.toJS()).toMatchObject({
      datasets: { by_day: { measures: ["orders.count"], limit: 10 } },
    });
    expect(edit({ op: "dataset.remove", name: "spare" }).hasIn(["datasets", "spare"])).toBe(false);
    expect(() =>
      edit({ op: "dataset.add", name: "spare", dataset: { measures: ["orders.count"] } }),
    ).toThrow("The app already has dataset named spare.");
    expect(() => edit({ op: "dataset.remove", name: "totals" })).toThrow(
      /would leave the app with problems/,
    );
    expect(() => edit({ op: "dataset.update", name: "nope", set: { limit: 1 } })).toThrow(
      "The app has no dataset named nope.",
    );
  });

  it("adds a dataset's segments, changes them, and takes them off", () => {
    const segments = ["orders.returning_customers"];
    const added = edit({ op: "dataset.update", name: "spare", set: { segments } });
    expect(added.toJS()).toMatchObject({ datasets: { spare: { segments } } });
    const changed = edit(
      { op: "dataset.update", name: "spare", set: { segments } },
      { op: "dataset.update", name: "spare", set: { segments: ["orders.new_customers"] } },
    );
    expect(changed.toJS()).toMatchObject({
      datasets: { spare: { segments: ["orders.new_customers"] } },
    });
    const removed = edit(
      { op: "dataset.update", name: "spare", set: { segments } },
      { op: "dataset.update", name: "spare", set: { segments: null } },
    );
    expect(String(removed)).toBe(APP);
    expect(() =>
      edit({ op: "dataset.update", name: "spare", set: { segments: "orders.big" } }),
    ).toThrow(/segments/);
  });

  it("saves an optional segment filter, its connections and its shared default in a draft", () => {
    const input = {
      type: "select",
      multiple: true,
      segments: true,
      options: ["orders.repeat"],
    } as const;
    const doc = edit(
      { op: "input.add", name: "buyers", input: { ...input, options: [...input.options] } },
      { op: "dataset.update", name: "totals", set: { segmentInputs: ["$buyers"] } },
      { op: "input.update", name: "buyers", set: { default: ["orders.repeat"] } },
    );
    expect(doc.toJS()).toMatchObject({
      inputs: { buyers: { ...input, default: ["orders.repeat"] } },
      datasets: { totals: { segmentInputs: ["$buyers"] } },
    });
    expect(() => applyOp(doc, { op: "input.remove", name: "buyers" }, "monday")).toThrow(/buyers/);
  });

  it("adds, updates, and removes inputs", () => {
    const doc = edit(
      { op: "input.add", name: "channel", input: { type: "select", options: ["online"] } },
      { op: "input.update", name: "floor", set: { default: 100 } },
      { op: "input.remove", name: "channel" },
    );
    expect(doc.toJS()).toMatchObject({ inputs: { floor: { type: "number", default: 100 } } });
    expect(() => edit({ op: "input.remove", name: "range" })).toThrow(
      /would leave the app with problems/,
    );
    expect(() => edit({ op: "input.update", name: "floor", set: { default: "high" } })).toThrow(
      /would leave the app with problems/,
    );
  });

  it("grows a KPI given a sparkline to fit the line under its number", () => {
    const on: AppOp = { op: "component.update", id: "a", set: { sparkline: true } };
    expect(shape(edit(on))).toEqual([
      "a 0,0 6x11",
      "b 6,0 6x8",
      "d 8,8 4x8",
      "c 0,11 8x22",
      "e 8,16 4x8",
    ]);
    // A card already tall enough keeps its size, and one made shorter afterward stays so.
    const tall: AppOp = { op: "layout.resize", id: "a", h: 14 };
    expect(shape(edit(tall, on))[0]).toBe("a 0,0 6x14");
    const shorter: AppOp = { op: "layout.resize", id: "a", h: 9 };
    expect(shape(edit(on, shorter))[0]).toBe("a 0,0 6x9");
    const titled: AppOp = { op: "component.update", id: "a", set: { title: "Orders" } };
    expect(shape(edit(on, shorter, titled))[0]).toBe("a 0,0 6x9");
    // Switching the line off leaves the size alone.
    const off: AppOp = { op: "component.update", id: "b", set: { sparkline: false } };
    expect(shape(edit(off))).toEqual(START);
  });

  it("refuses layout changes when one component fills the page", () => {
    const fill = parseDocument(
      "id: one\ntitle: One\nlayout:\n  fill: { id: n, type: markdown, text: Read me. }\n",
    );
    expect(() => applyOp(fill, { op: "component.add", component: kpi("x") }, "monday")).toThrow(
      /fills the page with one component/,
    );
    const updated = applyOp(
      fill,
      { op: "component.update", id: "n", set: { title: "Notes" } },
      "monday",
    );
    expect(updated.getIn(["layout", "fill", "title"])).toBe("Notes");
  });

  it("adds a driver tree filling an empty page, or on the grid in block YAML", () => {
    const treeComponent = {
      id: "rev_tree",
      type: "driver_tree" as const,
      title: "Revenue tree",
      root: {
        id: "net_rev",
        dataset: "totals",
        field: "orders.count",
        children: [{ id: "sub", dataset: "spare", field: "orders.net_revenue" }],
      },
    };
    const empty = parseDocument(
      "id: one\ntitle: One\ndatasets:\n  totals: { measures: [orders.count] }\n  spare: { measures: [orders.net_revenue] }\nlayout: []\n",
    );
    const filled = applyOp(
      empty,
      { op: "component.add", component: treeComponent, fill: true },
      "monday",
    );
    expect(String(filled)).toContain("layout:\n  fill:\n    id: rev_tree\n    type: driver_tree");
    expect(String(filled)).not.toContain("at:");

    expect(() =>
      applyOp(
        empty,
        { op: "component.add", component: treeComponent, fill: true, at: { x: 0 } },
        "monday",
      ),
    ).toThrow(/fill: true/);

    const onGrid = edit({ op: "component.add", component: treeComponent });
    expect(String(onGrid)).toContain("id: rev_tree\n    type: driver_tree");
    expect(shape(onGrid)).toContain("rev_tree 0,30 12x24");
  });
});
