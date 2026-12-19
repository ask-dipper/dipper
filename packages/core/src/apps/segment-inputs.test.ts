import { expect, it } from "bun:test";
import { inputsRead, type App, type CubeDataset } from "@dipper/contracts";
import { bindingProblems } from "./bindings.ts";
import { inputValues } from "./inputs.ts";
import { cubeQuery } from "./query.ts";

const totals: CubeDataset = {
  measures: ["orders.count"],
  segments: ["orders.online"],
  segmentInputs: ["$buyers"],
};
const app: App = {
  id: "sales",
  title: "Sales",
  layout: [],
  inputs: {
    buyers: {
      type: "select",
      multiple: true,
      segments: true,
      options: ["orders.repeat", "orders.large"],
      default: ["orders.repeat"],
    },
  },
  datasets: { totals },
};

it("adds only selected segments to connected datasets, preserving fixed restrictions", () => {
  const query = (values: Record<string, unknown>) => {
    const { buyers } = inputValues(app, values, "monday");
    return cubeQuery(totals, { buyers: Array.isArray(buyers) ? buyers : null }, "monday");
  };
  expect(bindingProblems(app, "monday")).toEqual([]);
  expect(inputsRead({ totals }, "totals")).toEqual(["buyers"]);
  expect(query({}).segments).toEqual(["orders.online", "orders.repeat"]);
  expect(query({ buyers: ["orders.repeat", "orders.large"] }).segments).toEqual([
    "orders.online",
    "orders.repeat",
    "orders.large",
  ]);
  expect(query({ buyers: null }).segments).toEqual(["orders.online"]);
  expect(() => query({ buyers: ["orders.private"] })).toThrow();
  expect(
    cubeQuery({ measures: ["orders.count"] }, { buyers: ["orders.repeat"] }, "monday").segments,
  ).toBeUndefined();
});

it("rejects unrelated cubes and ordinary select inputs as segment connections", () => {
  expect(
    bindingProblems(
      { ...app, datasets: { totals: { ...totals, measures: ["ads.cost"] } } },
      "monday",
    ),
  ).toHaveLength(1);
  expect(
    bindingProblems(
      {
        ...app,
        inputs: { buyers: { type: "select", multiple: true, options: ["orders.repeat"] } },
      },
      "monday",
    ),
  ).toHaveLength(1);
});
