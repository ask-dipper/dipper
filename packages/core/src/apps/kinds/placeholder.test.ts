import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { checkApp } from "../check.ts";
import { combo } from "./combo.ts";
import { Component } from "./index.ts";
import { kpi } from "./kpi.ts";
import { placeholder, STANDS_IN_FOR } from "./placeholder.ts";
import { scatter } from "./scatter.ts";
import { series } from "./series.ts";
import { table } from "./table.ts";

const SKETCH = `
id: weekly-sales
title: Weekly sales
sketch: true
layout:
  - { id: rev, type: kpi, at: { x: 0, y: 0, w: 4, h: 8 }, title: Net revenue, placeholder: { wants: [sales.net_revenue] } }
  - id: chan
    type: bar
    at: { x: 4, y: 0, w: 8, h: 18 }
    title: Net revenue by channel
    horizontal: true
    placeholder: { wants: [sales.net_revenue, orders.sales_channel], categories: [Online store, Amazon] }
  - { id: loose, type: table, at: { x: 0, y: 18, w: 12, h: 12 }, placeholder: {} }
`;

describe("a sketch's placeholders", () => {
  it("parse in an app that reads no datasets", () => {
    const checked = checkApp(parse(SKETCH), "monday");
    expect(checked).toMatchObject({ ok: true, app: { sketch: true } });
  });

  it("stand in for every kind that reads a dataset, and no other", () => {
    const kinds = [kpi, series, combo, scatter, table].flatMap(({ types }) => Object.keys(types));
    expect([...STANDS_IN_FOR].sort()).toEqual(kinds.sort());
    const note = { id: "n", type: "markdown", placeholder: {} };
    expect(Value.Check(Component, note)).toBe(false);
  });

  it("take a placeholder or a dataset, never both", () => {
    const both = { id: "k", type: "kpi", dataset: "d", field: "f", placeholder: {} };
    expect(Value.Check(Component, both)).toBe(false);
  });

  it("are never taken for the kind they stand in for", () => {
    const stand = { id: "k", type: "kpi", placeholder: { wants: ["sales.net_revenue"] } };
    expect(Value.Check(Component, stand)).toBe(true);
    expect(placeholder.is(stand)).toBe(true);
    expect(kpi.is(stand)).toBe(false);
    expect(series.is({ ...stand, type: "line" })).toBe(false);
    expect(combo.is({ ...stand, type: "combo" })).toBe(false);
    expect(scatter.is({ ...stand, type: "scatter" })).toBe(false);
    expect(table.is({ ...stand, type: "table" })).toBe(false);
  });

  it("list labels, never numbers' worth of values", () => {
    const listed = (categories: unknown[]) =>
      Value.Check(Component, { id: "b", type: "bar", placeholder: { categories } });
    expect(listed(["Online store"])).toBe(true);
    expect(listed([1200])).toBe(false);
    expect(listed(Array.from({ length: 21 }, (_, i) => `Category ${String(i)}`))).toBe(false);
  });
});

describe("a sketch's callouts", () => {
  const sketch = (callouts: unknown[]) => checkApp({ ...parse(SKETCH), callouts }, "monday");

  it("pin to the page or to a component the app has", () => {
    const checked = sketch([
      { id: "why", on: "chan", text: "Wholesale includes the pilot.", by: "sam@acme.com" },
      { id: "goal", text: "For the Monday meeting." },
    ]);
    expect(checked.ok).toBe(true);
  });

  it("never pin to a component the app doesn't have, or share an id", () => {
    const checked = sketch([
      { id: "why", on: "gone", text: "Pinned to nothing." },
      { id: "why", text: "Again." },
    ]);
    expect(checked).toEqual({
      ok: false,
      problems: [
        "Callout why is pinned to gone, which isn't a component of the app.",
        "More than one callout has the id why.",
      ],
    });
  });
});
