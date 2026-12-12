import { describe, expect, it } from "bun:test";
import type { App } from "@dipper/contracts";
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

  it("keeps text it can't read, so dataset.run can say what is wrong with it", () => {
    const search = new URLSearchParams("range=last+week&target=many");
    expect(inputsFromSearch(app, search)).toEqual({ range: "last week", target: "many" });
  });
});
