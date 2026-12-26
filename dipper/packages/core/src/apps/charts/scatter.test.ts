import { describe, expect, it } from "bun:test";
import { scatter, type Column, type DatasetResult, type ScatterComponent } from "@dipper/contracts";
import { scatterData } from "./scatter.ts";

const text = (name: string): Column => ({ name, title: name, type: "string" });
const number = (name: string): Column => ({ name, title: name, type: "number" });

const RESULT: DatasetResult = {
  comparison: null,
  note: null,
  columns: [text("product"), text("category"), text("finish"), number("age"), number("sold")],
  current: {
    dates: null,
    rows: [{ product: "Hyena", category: "Other", finish: "Foil", age: 3.8, sold: 0.1 }],
    truncated: false,
  },
};
const plot: ScatterComponent = {
  ...{ id: "ages", type: "scatter", dataset: "products", x: "age", y: "sold", group: "category" },
};
const drawn = (set: Partial<ScatterComponent>) => scatterData({ ...plot, ...set }, RESULT, {});

describe("a scatter plot's point", () => {
  it("is named by the dimensions its tooltip doesn't list", () => {
    expect(drawn({ tooltip: ["finish"] })?.rows[0]?.["label"]).toBe("Hyena · Other");
  });

  it("is named by its title's fields, whatever colors it", () => {
    const data = drawn({ tooltip_title: ["product"], tooltip: ["category"] });
    expect(data?.rows[0]?.["label"]).toBe("Hyena");
    expect(data?.groups.map(({ label }) => label)).toEqual(["Other"]);
    expect(data?.extras?.map(({ label }) => label)).toEqual(["category"]);
  });

  it("joins a title's fields in order, measures too, and writes none of them again", () => {
    const formats = { sold: { style: "percent", decimals: 0 } } as const;
    const data = drawn({
      ...{ tooltip_title: ["finish", "product", "sold"], tooltip: ["product", "category"] },
      formats,
    });
    expect(data?.rows[0]?.["label"]).toBe("Foil · Hyena · 10%");
    expect(data?.extras?.map(({ label }) => label)).toEqual(["category"]);
  });

  it("reads its title's fields from the dataset, each once", () => {
    const bound = scatter.bind({ ...plot, tooltip_title: ["product", "product"] });
    expect(bound.fields).toContain("product");
    expect(bound.fieldProblems).toEqual(["ages's tooltip_title names product more than once."]);
  });
});
