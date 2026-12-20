import type { QueryResult, ThemeResult } from "@dipper/core/browser";
import { render } from "@testing-library/react";
import { expect, it } from "bun:test";
import { QueryView } from "./query-view.tsx";

const THEME: ThemeResult = { chart: { light: {}, dark: {} }, colors: {} };

const BY_CHANNEL: QueryResult = {
  columns: [
    { name: "sales.channel", title: "Channel", type: "string" },
    { name: "sales.revenue", title: "Revenue", type: "number", format: "currency" },
  ],
  rows: [
    { "sales.channel": "Online", "sales.revenue": 1200 },
    { "sales.channel": "Store", "sales.revenue": 800 },
  ],
  truncated: false,
};

const LIST: QueryResult = {
  columns: [
    { name: "orders.id", title: "Order", type: "string" },
    { name: "orders.status", title: "Status", type: "string" },
  ],
  rows: [{ "orders.id": "A1", "orders.status": "Shipped" }],
  truncated: false,
};

for (const [name, result] of [
  ["a chart", BY_CHANNEL],
  ["a table", LIST],
] as const) {
  it(`signs ${name} with the bird and says it was made with Dipper`, () => {
    const { container } = render(
      <QueryView result={result} theme={THEME} asOf={null} timezone="America/New_York" />,
    );
    const footer = container.querySelector("section > footer");
    expect(footer?.textContent).toBe("Made with Dipper");
    const birds = footer?.querySelectorAll("svg");
    expect(birds).toHaveLength(1);
    expect(birds?.[0]?.getAttribute("width")).toBe("16");
    expect(birds?.[0]?.getAttribute("aria-hidden")).toBe("true");
  });
}
