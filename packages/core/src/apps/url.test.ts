import { describe, expect, it } from "bun:test";
import type { App } from "@dipper/contracts";
import { inputValues } from "./inputs.ts";
import { inputsFromSearch, inputsToSearch } from "./url.ts";

const app: App = {
  id: "sales",
  title: "Sales",
  inputs: {
    range: { type: "date_range" },
    channel: { type: "select", options: ["online", "wholesale"] },
    target: { type: "number" },
  },
  layout: [],
};

const RANGE = { operator: "in_last", count: 8, unit: "week", compare: "previous_period" };

describe("inputsToSearch", () => {
  it("writes dates as JSON, a select as its text, a number as digits, and null as empty", () => {
    const search = inputsToSearch(app, { range: RANGE, channel: "online", target: 5 });
    expect(search.get("range")).toBe(JSON.stringify(RANGE));
    expect(search.get("channel")).toBe("online");
    expect(search.get("target")).toBe("5");
    expect(inputsToSearch(app, { channel: null }).toString()).toBe("channel=");
    expect(inputsToSearch(app, { channel: undefined }).toString()).toBe("");
  });

  it("leaves out inputs the app doesn't have", () => {
    expect(inputsToSearch(app, { other: 1 }).toString()).toBe("");
  });
});

describe("inputsFromSearch", () => {
  it("round-trips multiple selected values, including punctuation", () => {
    const shape: Pick<App, "inputs"> = {
      inputs: {
        channel: { type: "select", multiple: true, options: ["in store", "online, direct"] },
      },
    };
    const values = { channel: ["in store", "online, direct"] };
    expect(inputsFromSearch(shape, inputsToSearch(shape, values))).toEqual(values);
  });

  it("reads back what inputsToSearch wrote", () => {
    const values = { range: RANGE, channel: "online", target: 5, other: null };
    const search = inputsToSearch(app, values);
    expect(inputsFromSearch(app, search)).toEqual({ range: RANGE, channel: "online", target: 5 });
  });

  it("reads an empty value as a cleared input and ignores other parameters", () => {
    const search = new URLSearchParams("channel=&as=sam@acme.com");
    expect(inputsFromSearch(app, search)).toEqual({ channel: null });
  });

  it("drops unreadable date and number links but still rejects invalid direct requests", () => {
    const search = new URLSearchParams("range=last+week&target=many&channel=online");
    expect(inputsFromSearch(app, search)).toEqual({ channel: "online" });
    expect(() => inputValues(app, { range: "last week" }, "monday")).toThrow();
    expect(() => inputValues(app, { target: "many" }, "monday")).toThrow("needs a number");
  });

  it("preserves literal single choices in both legacy and new links", () => {
    const choices = [
      "[1]",
      '["US"]',
      "~~West",
      "~rule:North",
      '~rule:{"op":"set","args":[]}',
      '{"op":"set","args":[]}',
    ];
    for (const options of [choices, { dimension: "orders.region" }]) {
      const shape: App = { ...app, inputs: { x: { type: "select", options } } };
      for (const x of choices) {
        const values = { x };
        expect(inputValues(shape, values, "monday")).toEqual(values);
        expect(inputsFromSearch(shape, new URLSearchParams(values))).toEqual(values);
        expect(
          inputsFromSearch(shape, new URLSearchParams(inputsToSearch(shape, values).toString())),
        ).toEqual(values);
      }
      const rule = { x: { op: "set", args: [] } };
      expect(inputsFromSearch(shape, inputsToSearch(shape, rule))).toEqual(rule);
    }
  });

  it("keeps empty dynamic text distinct from an explicit clear and an omitted value", () => {
    const shape: App = {
      ...app,
      inputs: { x: { type: "select", options: { dimension: "orders.region" } } },
    };
    for (const values of [{ x: "" }, { x: null }, {}]) {
      expect(inputsFromSearch(shape, inputsToSearch(shape, values))).toEqual(values);
    }
  });

  it("does not reinterpret a tagged multiple choice as dynamic scalar text", () => {
    const options = { dimension: "orders.region" };
    const multi: App = { ...app, inputs: { x: { type: "select", multiple: true, options } } };
    const single: App = { ...app, inputs: { x: { type: "select", options } } };
    const link = inputsToSearch(multi, { x: ["US"] });
    expect(inputsFromSearch(multi, link)).toEqual({ x: ["US"] });
    expect(inputsFromSearch(multi, new URLSearchParams({ x: '["US"]' }))).toEqual({ x: ["US"] });
    expect(inputsFromSearch(multi, inputsToSearch(single, { x: '["US"]' }))).toEqual({});
    expect(inputsFromSearch(multi, inputsToSearch(multi, { x: [] }))).toEqual({ x: null });
    expect(inputsFromSearch(single, link)).toEqual({});
    expect(inputsFromSearch(single, new URLSearchParams({ x: '["US"]' }))).toEqual({ x: '["US"]' });
  });

  it("uses the displayed defaults after a select becomes a number or a date", () => {
    const link = inputsToSearch(app, { channel: "online" });
    for (const input of [
      { type: "number", default: 5 },
      { type: "date_range", default: { operator: "in_current", unit: "month" } },
    ] as const) {
      const changed: App = { ...app, inputs: { channel: input } };
      const read = inputsFromSearch(changed, link);
      expect(read).toEqual({});
      expect(inputValues(changed, read, "monday")).toEqual({ channel: input.default });
      expect(() => inputValues(changed, { channel: "online" }, "monday")).toThrow();
    }
  });

  it("rejects stale date bounds and respects the app's start of week", () => {
    const reversed = { operator: "between", start: "2026-10-20", end: "2026-10-01" };
    expect(inputsFromSearch(app, inputsToSearch(app, { range: reversed }))).toEqual({});
    const range = { operator: "is", unit: "week", values: ["2026-11-15"] };
    const search = inputsToSearch(app, { range });
    expect(inputsFromSearch(app, search, "sunday")).toEqual({ range });
    expect(inputsFromSearch(app, search, "monday")).toEqual({});
  });
});
