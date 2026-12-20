import { expect, it } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import type { DatasetResult } from "@dipper/core/browser";
import { comparisonColumns } from "./metro-comparison.tsx";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import type { BarSelection } from "@dipper/agent/browser";
import { PageProvider, type Page } from "../../page.ts";
import { PageChatProvider } from "../../page-chat.ts";
import { drawMap, MapContent } from "./map.tsx";

const component = {
  id: "test",
  type: "map",
  dataset: "markets",
  metro: "cbsa",
  value: "orders",
  population: "residents",
} as const;
const result: DatasetResult = {
  columns: [
    { name: "cbsa", title: "Metro", type: "string" },
    { name: "orders", title: "Orders", type: "number" },
    { name: "residents", title: "Population", type: "number" },
  ],
  current: {
    rows: [
      { cbsa: "31080", orders: 30, residents: 100 },
      { cbsa: "35620", orders: 10, residents: 100 },
    ],
    dates: null,
    truncated: false,
  },
  comparison: null,
  note: null,
};

it("fits the comparison to the card interior, not the browser window", () => {
  expect([365, 647, 648, 780, 818, 988, 1210, 1800].map(comparisonColumns)).toEqual([
    0, 0, 1, 1, 2, 3, 3, 4,
  ]);
});

it("links sorted rows and map callouts without selecting a market by default", () => {
  const { container } = render(<MapContent component={component} result={result} />);
  expect(container.querySelectorAll("path[data-metro]")).toHaveLength(2);
  expect(screen.queryByRole("tooltip")).toBeNull();
  const ny = screen.getByRole("button", { name: "New York, NY" });
  fireEvent.focus(ny);
  expect(screen.getByRole("tooltip").textContent).toContain("0.50×");
  fireEvent.click(ny);
  fireEvent.blur(ny);
  expect(ny.getAttribute("aria-pressed")).toBe("true");
  fireEvent.pointerEnter(container.querySelector('path[data-metro="31080"]') ?? document.body);
  expect(screen.getByRole("tooltip").textContent).toContain("1.50×");
  fireEvent.keyDown(ny, { key: "Escape" });
  expect(screen.queryByRole("tooltip")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Index" }));
  expect(container.querySelector("tbody tr")?.textContent).toContain("New York");
});
it("keeps additional metrics in the callout and full table with the sidebar off", () => {
  const data: DatasetResult = {
    ...result,
    columns: [
      ...result.columns,
      { name: "sales", title: "Revenue", type: "number", format: "currency" },
    ],
    current: {
      ...result.current,
      rows: result.current.rows.map((row) => ({ ...row, sales: 120 })),
    },
  };
  const { container } = render(
    <MapContent component={{ ...component, sidebar: false, metrics: ["sales"] }} result={data} />,
  );
  expect(screen.queryByRole("table")).toBeNull();
  fireEvent.focus(container.querySelector('path[data-metro="31080"]') ?? document.body);
  expect(screen.getByRole("tooltip").textContent).toContain("$120");
  fireEvent.click(screen.getByRole("button", { name: "Table" }));
  expect(screen.getByRole("table").textContent).toContain("Revenue");
  fireEvent.click(screen.getByRole("button", { name: "Map" }));
  expect(screen.queryByRole("table")).toBeNull();
});
it("keeps the chosen metric first when switching to the full table", async () => {
  const { container } = render(<MapContent component={component} result={result} />);
  fireEvent.keyDown(screen.getByRole("button", { name: "Orders relative to population" }), {
    key: "Enter",
  });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Orders by metro" }));
  expect(container.querySelector("th:nth-child(2)")?.textContent).toBe("Orders");
  fireEvent.click(screen.getByRole("button", { name: "Table" }));
  expect(container.querySelector("th:nth-child(2)")?.textContent).toBe("Orders");
});

const dates: DatasetResult["current"]["dates"] = {
  match: "in",
  periods: [{ first: "2025-02-01", last: "2025-02-28" }],
};
const page: Page = {
  app: {
    id: "reach",
    title: "Reach",
    layout: [component],
    datasets: {
      markets: {
        measures: ["orders", "sales"],
        dimensions: ["cbsa", "residents"],
        timeDimension: { dimension: "ordered_at" },
      },
    },
  },
  inputs: { channel: "Web" },
  api: fakeApi({}),
  slotMap: {},
  weekStart: "monday",
  timezone: "America/New_York",
  datasets: new Map([
    ["markets", { state: "loaded", value: { ...result, current: { ...result.current, dates } } }],
  ]),
};

function appMap(current: Page, picked: BarSelection[]) {
  return (
    <PageChatProvider
      value={{
        ask: () => {
          throw new Error("Must not send");
        },
        open: () => undefined,
        conversations: undefined,
        askAboutBar: (bar) => picked.push(bar),
      }}
    >
      <PageProvider value={current}>{drawMap(component).view}</PageProvider>
    </PageChatProvider>
  );
}
it("asks about a pinned ranking row, keeping the metro, period and weighted benchmark", () => {
  const picked: BarSelection[] = [];
  render(appMap(page, picked));
  const ny = screen.getByRole("button", { name: "New York, NY" });
  fireEvent.focus(ny);
  expect(screen.queryByRole("button", { name: "Ask Dipper about this" })).toBeNull();
  fireEvent.click(ny);
  fireEvent.click(screen.getByRole("button", { name: "Ask Dipper about this" }));
  expect(picked).toMatchObject([
    {
      app: "reach",
      component: "test",
      dataset: "markets",
      dates,
      inputs: page.inputs,
      metric: "orders",
      dateMember: "ordered_at",
      categories: [{ member: "cbsa", value: "35620" }],
      metro: {
        value: 10,
        markets: 2,
        index: { score: 0.5, population: "residents", residents: 100 },
      },
    },
  ]);
  expect(picked[0]?.label).toContain("0.50×");
  expect(picked[0]?.label).toContain("\nFeb");
});
it("explains how to ask and lets the same row dismiss its pinned comparison", () => {
  render(appMap(page, []));
  const ny = screen.getByRole("button", { name: "New York, NY" });
  fireEvent.focus(ny);
  expect(screen.getByRole("tooltip").textContent).toContain("Select to keep open");
  fireEvent.click(ny);
  const ask = screen.getByRole("button", { name: "Ask Dipper about this" });
  expect(screen.getByRole("group", { name: "New York, NY" }).textContent).toContain(
    "2-metro average",
  );
  fireEvent.blur(ask, { relatedTarget: ny });
  fireEvent.click(ny);
  expect(ny.getAttribute("aria-pressed")).toBe("false");
  expect(screen.queryByRole("button", { name: "Ask Dipper about this" })).toBeNull();
});
it("asks about the active raw measure from the map, not the population index", async () => {
  const picked: BarSelection[] = [];
  const { container } = render(appMap(page, picked));
  fireEvent.keyDown(screen.getByRole("button", { name: "Orders relative to population" }), {
    key: "Enter",
  });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Orders by metro" }));
  fireEvent.keyDown(container.querySelector('path[data-metro="31080"]') ?? document.body, {
    key: "Enter",
  });
  fireEvent.click(screen.getByRole("button", { name: "Ask Dipper about this" }));
  expect(picked[0]?.metro).toMatchObject({ value: 30, average: 20, markets: 2 });
  expect(picked[0]?.metro).not.toHaveProperty("index");
});
it("returns keyboard focus to the selected row when the question closes", () => {
  render(appMap(page, []));
  const ny = screen.getByRole("button", { name: "New York, NY" });
  ny.focus();
  fireEvent.click(ny);
  const ask = screen.getByRole("button", { name: "Ask Dipper about this" });
  expect(document.activeElement === ask).toBe(true);
  const comparison = document.getElementById(ask.getAttribute("aria-describedby") ?? "");
  expect(comparison?.textContent).toContain("0.50×");
  expect(comparison?.textContent).toContain("2-metro average");
  fireEvent.keyDown(ask, { key: "Escape" });
  expect(document.activeElement === ny).toBe(true);
  expect(screen.queryByRole("button", { name: "Ask Dipper about this" })).toBeNull();
});
it("resolves moving input dates before attaching the selection", () => {
  const picked: BarSelection[] = [];
  const current: Page = {
    ...page,
    app: {
      ...page.app,
      inputs: {
        range: {
          type: "date_range",
          label: "Dates",
          default: { operator: "in_last", count: 1, unit: "month", completed: true },
        },
      },
      datasets: {
        markets: {
          measures: ["orders"],
          dimensions: ["cbsa", "residents"],
          timeDimension: { dimension: "ordered_at", dateRange: "$range" },
        },
      },
    },
  };
  render(appMap(current, picked));
  fireEvent.click(screen.getByRole("button", { name: "New York, NY" }));
  fireEvent.click(screen.getByRole("button", { name: "Ask Dipper about this" }));
  expect(picked[0]?.inputs).toMatchObject({
    range: { operator: "between", start: "2025-02-01", end: "2025-02-28" },
  });
});
it("does not offer a selection on a draft", () => {
  render(appMap({ ...page, changed: new Set() }, []));
  fireEvent.click(screen.getByRole("button", { name: "New York, NY" }));
  expect(screen.queryByRole("button", { name: "Ask Dipper about this" })).toBeNull();
});

it("never includes an unknown area in a mapped benchmark", () => {
  render(
    <MapContent
      component={component}
      result={{
        ...result,
        current: { ...result.current, rows: [{ cbsa: "99999", orders: 10, residents: 20 }] },
      }}
    />,
  );
  expect(screen.getByText(/99999/)).toBeDefined();
});
