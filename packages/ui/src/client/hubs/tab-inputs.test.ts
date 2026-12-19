import type { App, HubTab } from "@dipper/core/browser";
import { expect, test } from "bun:test";
import { tabInputs, type Filters } from "./tab-inputs.ts";

const APP: App = {
  id: "ads",
  title: "Ads",
  inputs: {
    period: { type: "date_range", default: { operator: "in_last", count: 4, unit: "week" } },
    channel: { type: "select", options: ["Web", "POS"], default: "Web" },
    top: { type: "number", default: 10 },
  },
  datasets: {},
  layout: [],
};

const FILTERS: Filters = {
  range: { type: "date_range", default: { operator: "in_last", count: 8, unit: "week" } },
  channel: { type: "select", label: "Sales channel", options: ["Web", "POS"], default: "all" },
  region: { type: "select", options: ["North", "South"] },
};

const TAB: HubTab = {
  app: "ads",
  title: "Ads",
  inputs: { range: "period", channel: "channel" },
  unbound: ["region"],
};

test("a renamed hub override cannot change a locked date or clear a required choice", () => {
  const app: App = {
    ...APP,
    inputs: {
      period: { type: "date_range", locked: true },
      channel: { type: "select", options: ["Web"], required: true, default: "Web" },
    },
  };
  const mapped = tabInputs(app, FILTERS, TAB, "monday");
  expect(mapped.valuesOf({ range: null, channel: null })).toEqual({});
  expect(mapped.app.inputs?.["channel"]?.default).toBe("Web");
});
test("a valid shared default replaces the required choice without allowing a clear", () => {
  const app: App = {
    ...APP,
    inputs: {
      channel: { type: "select", options: ["Web", "POS"], required: true, default: "Web" },
    },
  };
  const mapped = tabInputs(
    app,
    { channel: { type: "select", options: ["Web", "POS"], default: "POS" } },
    TAB,
    "monday",
  );
  expect(mapped.app.inputs?.["channel"]).toMatchObject({ required: true, default: "POS" });
  expect(mapped.valuesOf({ channel: null })).toEqual({ channel: "POS" });
  expect(mapped.valuesOf({ channel: "Web" })).toEqual({ channel: "Web" });
});

test("the hub's filters take the place of the inputs they replace, first and in the hub's order", () => {
  const { app } = tabInputs(APP, FILTERS, TAB, "monday");
  expect(Object.keys(app.inputs ?? {})).toEqual(["period", "channel", "top"]);
  expect(app.inputs?.["period"]).toMatchObject({ default: { count: 8 }, label: "Dates" });
  // A select that starts at `all` starts cleared.
  expect(app.inputs?.["channel"]).toEqual({
    type: "select",
    label: "Sales channel",
    options: ["Web", "POS"],
  });
});

test("the URL holds filters by the hub's names, and the app's own inputs by theirs", () => {
  const { shape, urlName } = tabInputs(APP, FILTERS, TAB, "monday");
  expect(Object.keys(shape.inputs ?? {})).toEqual(["range", "channel", "region", "top"]);
  expect(urlName("period")).toBe("range");
  expect(urlName("top")).toBe("top");
});

test("a filter without a value in the URL takes the hub's default, not the app's", () => {
  const { valuesOf } = tabInputs(APP, FILTERS, TAB, "monday");
  expect(valuesOf({})).toEqual({
    period: { operator: "in_last", count: 8, unit: "week" },
    channel: null,
  });
  expect(valuesOf({ channel: "POS", top: 5, region: "North" })).toEqual({
    period: { operator: "in_last", count: 8, unit: "week" },
    channel: "POS",
    top: 5,
  });
});
