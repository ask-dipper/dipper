// The @ menu beyond the open app: the apps, hubs, metrics, and pages the person can open, each
// sent as a tag, and shown in the conversation as a chip that opens it.
import { ChatCatalogProvider, EMPTY_CATALOG } from "./chat-catalog.ts";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "bun:test";
import { ACME_METRICS } from "../../../stories/sample-metrics.ts";
import { MetricsProvider, metricsByName } from "../components/metric-card.tsx";
import { AskBox } from "./ask-box.tsx";
import { copyPasteAll, typeAfter, typeIn } from "../../../test/client/chat/ask-box-fixtures.ts";
import { atOptions, type Places } from "./at-menu.ts";
import { MentionablesProvider } from "./mentions.ts";
import { PersonBubble } from "./messages.tsx";

const METRICS = metricsByName(ACME_METRICS.metrics);

const PLACES: Places = {
  apps: [
    { id: "weekly-sales", title: "Weekly sales", look: { icon: "truck", color: "sky" } },
    { id: "margins", title: "Margins" },
  ],
  hubs: [{ id: "sales", title: "Sales" }],
  notes: [{ id: "example", title: "Refund dates" }],
};

function show(metrics = METRICS) {
  const onSend = vi.fn();
  render(
    <MetricsProvider value={metrics}>
      <ChatCatalogProvider value={{ ...EMPTY_CATALOG, places: PLACES }}>
        <MentionablesProvider value={[{ id: "by_week", title: "Sales by week" }]}>
          <AskBox placeholder="Ask a question…" onSend={onSend} />
        </MentionablesProvider>
      </ChatCatalogProvider>
    </MetricsProvider>,
  );
  const box = screen.getByRole("textbox", { name: "Ask a question…" });
  const send = (): void => {
    fireEvent.keyDown(box, { key: "Enter" });
  };
  const rows = (): string[] =>
    within(screen.getByRole("listbox", { name: "Things to mention" }))
      .getAllByRole("option")
      .map((option) => option.textContent);
  return { box, onSend, send, rows };
}

describe("the @ menu", () => {
  it("inserts the exact note ID after choosing a note by keyboard", async () => {
    const { box, onSend, send } = show();
    typeIn(box, "Explain @refund d");
    send();
    await waitFor(() => {
      expect(box.querySelector('[data-mention="note:example"]')?.textContent).toBe("@Refund dates");
    });
    send();
    expect(onSend).toHaveBeenCalledWith({
      text: "Explain [Refund dates](note:example)",
      typed: "Explain",
    });
  });
  it("lists components first, then apps, hubs, metrics, and pages, each with its kind", () => {
    const { box, rows } = show();
    typeIn(box, "Make @sales");
    expect(rows().slice(0, 3)).toEqual([
      "Sales by weekOn this page",
      "Weekly salesApp",
      "SalesHub",
    ]);
    typeIn(box, "Go to @data");
    expect(rows()).toEqual(["Data healthPage"]);
  });

  it("does not offer or automatically tag unlisted metrics", () => {
    const { box, rows } = show(
      metricsByName(
        ACME_METRICS.metrics.map((metric) =>
          metric.name === "sales.net_revenue" ? { ...metric, unlisted: true } : metric,
        ),
      ),
    );
    typeIn(box, "Show @rev");
    expect(rows()).toEqual(["Gross revenueMetric in Sales", "Revenue targetMetric in Budget"]);
    typeIn(box, "Show net revenue this month");
    expect(box.querySelector('[data-metric="sales.net_revenue"]')).toBeNull();
  });

  it("says which area a metric is from, which tells two with one title apart", () => {
    const { box, rows } = show();
    typeIn(box, "Show @net rev");
    expect(rows()).toEqual(["Net revenueMetric in Sales"]);
  });

  it("sends a picked app as its tag, and shows it as a chip with its icon", async () => {
    const { box, onSend, send } = show();
    typeIn(box, "Make @weekly");
    send();
    await waitFor(() => {
      const chip = box.querySelector('[data-mention="app:weekly-sales"]');
      expect(chip?.textContent).toBe("@Weekly sales");
      expect(chip?.querySelector("svg")).not.toBeNull();
    });
    send();
    expect(onSend).toHaveBeenCalledWith({
      typed: "Make",
      text: "Make [Weekly sales](app:weekly-sales)",
    });
  });

  it("keeps an app, a hub, and a page chips when they are copied and pasted", () => {
    const { box, onSend, send } = show();
    typeIn(box, "Make @weekly");
    send();
    for (const typed of [" @Sales", " @Alerts"]) {
      typeAfter(box, typed);
      if (typed === " @Sales") {
        fireEvent.keyDown(box, { key: "ArrowDown" });
        fireEvent.keyDown(box, { key: "ArrowDown" });
      }
      send();
    }
    copyPasteAll(box);
    send();
    expect(onSend).toHaveBeenCalledWith({
      typed: "Make",
      text: "Make [Weekly sales](app:weekly-sales) [Sales](hub:sales) [Alerts](page:alerts)",
    });
  });

  it("sends each kind of pick as its own tag", () => {
    const { box, onSend, send } = show();
    for (const typed of ["@Sales", "@Net revenue", "@Alerts"]) {
      typeIn(box, `Open ${typed}`);
      // Down past the component and the app to the hub, or straight to the only match.
      if (typed === "@Sales") {
        fireEvent.keyDown(box, { key: "ArrowDown" });
        fireEvent.keyDown(box, { key: "ArrowDown" });
      }
      send();
      send();
    }
    expect(onSend.mock.calls.map(([message]: unknown[]) => message)).toEqual([
      { typed: "Open", text: "Open [Sales](hub:sales)" },
      { typed: "Open", text: "Open [Net revenue](metric:sales.net_revenue)" },
      { typed: "Open", text: "Open [Alerts](page:alerts)" },
    ]);
  });
});

describe("atOptions", () => {
  it("shows at most five of each kind but components", () => {
    const apps = Array.from({ length: 8 }, (_, index) => ({
      id: `app-${String(index)}`,
      title: `App ${String(index)}`,
    }));
    const options = atOptions(
      { components: [], places: { apps, hubs: [] }, metrics: new Map() },
      "app",
    );
    expect(options.filter(({ kind }) => kind === "app")).toHaveLength(5);
  });
});

describe("a mention in the conversation", () => {
  it("shows a sent app mention as an inline link without the @ prefix", () => {
    render(<PersonBubble>{"Make [Weekly sales](app:weekly-sales) blue"}</PersonBubble>);
    const link = screen.getByRole("link", { name: "Weekly sales" });
    expect(link.getAttribute("href")).toBe("/apps/weekly-sales");
    expect(screen.getByText(/Make/).textContent).toBe("Make Weekly sales blue");
  });

  it("shows a page Dipper doesn't know as words, with no link", () => {
    render(<PersonBubble>{"Open [Somewhere](page:nowhere)"}</PersonBubble>);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText(/Open/).textContent).toBe("Open Somewhere");
  });
});
