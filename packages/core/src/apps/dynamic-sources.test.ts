import { describe, expect, it } from "bun:test";
import type { App, DynamicSummary } from "@dipper/contracts";
import { summarySources } from "./dynamic-sources.ts";

const brief: DynamicSummary = { type: "dynamic_summary", id: "brief", prompt: "What changed?" };
const intro = { ...brief, id: "intro" };
const at = (y: number, h = 12) => ({ x: 0, y, w: 12, h });
const app: App = {
  id: "sales",
  title: "Sales",
  datasets: { orders: { measures: ["orders.count"] } },
  layout: [
    { ...intro, at: at(0, 10) },
    { id: "overview", type: "table", dataset: "orders", at: at(10) },
    { id: "sales", type: "section", title: "Sales", at: at(22, 3) },
    { id: "total", type: "kpi", dataset: "orders", field: "orders.count", at: at(25, 8) },
    { ...brief, at: at(33, 10) },
    { id: "note", type: "markdown", text: "Details", at: at(43, 4) },
    { id: "detail", type: "table", dataset: "orders", at: at(47) },
    { id: "later", type: "section", title: "More", at: at(59, 3) },
    { id: "planned", type: "table", placeholder: {}, at: at(62) },
    { id: "end", type: "table", dataset: "orders", at: at(74) },
  ],
};

const sources = (summary: DynamicSummary) => summarySources(app, summary).map(({ id }) => id);

describe("a dynamic summary's sources", () => {
  it("defaults to every data component in reading order, never summaries or placeholders", () => {
    expect(sources(brief)).toEqual(["overview", "total", "detail", "end"]);
  });

  it("reads both sides of the summary up to the surrounding headings", () => {
    expect(sources({ ...brief, context: "section" })).toEqual(["total", "detail"]);
    expect(sources({ ...intro, context: "section" })).toEqual(["overview"]);
  });

  it("reads only the selected data components, even across sections", () => {
    expect(sources({ ...brief, context: ["end", "brief", "note", "overview"] })).toEqual([
      "overview",
      "end",
    ]);
  });

  it("can be added before there is any data", () => {
    expect(summarySources({ ...app, layout: { fill: brief } }, brief)).toEqual([]);
  });
});
