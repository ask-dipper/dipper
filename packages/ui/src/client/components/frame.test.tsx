import type { App, DatasetResult } from "@dipper/core/browser";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "bun:test";
import { startsDrag } from "../layout/edit/handle.ts";
import { PageChatProvider } from "../page-chat.ts";
import { fakeApi, THEME } from "../../../test/client/fake-api.ts";
import { AppView } from "../app-view/app-view.tsx";
import { Loaded } from "../states/loaded.tsx";

const app: App = {
  id: "sales",
  title: "Sales",
  datasets: { cut: { measures: ["orders.count"] }, whole: { measures: ["orders.count"] } },
  layout: [
    {
      id: "cut-kpi",
      type: "kpi",
      at: { x: 0, y: 0, w: 4, h: 8 },
      dataset: "cut",
      field: "orders.count",
    },
    { id: "cut-table", type: "table", at: { x: 4, y: 0, w: 4, h: 8 }, dataset: "cut" },
    {
      id: "whole-kpi",
      type: "kpi",
      at: { x: 8, y: 0, w: 4, h: 8 },
      dataset: "whole",
      field: "orders.count",
    },
  ],
};

const dates = { match: "in" as const, periods: [{ first: "2026-11-01", last: "2026-11-17" }] };

/** A result whose comparison period, but not its current one, has rows left out. */
const cutComparison: DatasetResult = {
  columns: [{ name: "orders.count", title: "Orders Count", type: "number" }],
  current: { dates, rows: [{ "orders.count": 3 }], truncated: false },
  comparison: {
    compare: "previous_period",
    dates,
    rows: [{ "orders.count": 2 }],
    truncated: true,
  },
  note: null,
};

const whole: DatasetResult = { ...cutComparison, comparison: null };

const NOTICE = "Showing the first 10,000 rows. Download the CSV for all of them.";

describe("Frame", () => {
  it("asks the chat about a component, by the title it shows", async () => {
    const askAbout = vi.fn();
    const api = fakeApi({ runDataset: async () => Promise.resolve(whole) });
    const titled: App = {
      ...app,
      layout: { fill: { id: "orders", type: "table", dataset: "whole", title: "Orders" } },
    };
    const chat = { conversations: [], ask: vi.fn(), open: vi.fn(), askAbout };
    const view = (shown: App) => (
      <PageChatProvider value={chat}>
        <AppView
          app={shown}
          theme={THEME}
          weekStart="monday"
          timezone="America/New_York"
          api={api}
        />
      </PageChatProvider>
    );
    const { container, rerender } = render(view(titled));
    const ask = await screen.findByRole("button", { name: "Ask about this" });
    expect(startsDrag(ask, container)).toBe(false);
    fireEvent.click(ask);
    expect(askAbout).toHaveBeenCalledWith({ id: "orders", title: "Orders" });
    rerender(view({ ...app, layout: { fill: { id: "orders", type: "table", dataset: "whole" } } }));
    fireEvent.click(await screen.findByRole("button", { name: "Ask about this" }));
    expect(askAbout).toHaveBeenLastCalledWith({ id: "orders", title: "Orders Count" });
  });

  it("shows a heading for a note only when it has a title", async () => {
    const note = (extra: { title?: string }) => ({
      ...app,
      layout: {
        fill: { id: "note", type: "markdown" as const, text: "Rates are directional.", ...extra },
      },
    });
    const view = (shown: App) => (
      <AppView
        app={shown}
        theme={THEME}
        weekStart="monday"
        timezone="America/New_York"
        api={fakeApi({})}
      />
    );
    const { rerender } = render(view(note({})));
    expect(await screen.findByText("Rates are directional.")).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
    rerender(view(note({ title: "Notes" })));
    expect(screen.getByRole("heading", { level: 2, name: "Notes" })).toBeTruthy();
  });

  it("keeps the actions without an empty heading when a chart fails to load", async () => {
    // A chart takes its title from its measures, which a dataset that failed doesn't say.
    const api = fakeApi({ runDataset: async () => Promise.reject(new Error("Unavailable")) });
    const chart = {
      id: "trend",
      type: "line" as const,
      dataset: "whole",
      x: "orders.created_at",
      y: ["orders.count"],
    };
    const chat = { conversations: [], ask: vi.fn(), open: vi.fn(), askAbout: vi.fn() };
    render(
      <PageChatProvider value={chat}>
        <AppView
          app={{ ...app, layout: { fill: chart } }}
          theme={THEME}
          weekStart="monday"
          timezone="America/New_York"
          api={api}
        />
      </PageChatProvider>,
    );
    await screen.findByRole("alert");
    expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ask about this" }));
    expect(chat.askAbout).toHaveBeenCalledWith({ id: "trend", title: "trend" });
  });

  it("has no Ask about this where there is no chat", async () => {
    const api = fakeApi({ runDataset: async () => Promise.resolve(whole) });
    render(
      <AppView app={app} theme={THEME} weekStart="monday" timezone="America/New_York" api={api} />,
    );
    await screen.findAllByText(/./);
    expect(screen.queryByRole("button", { name: "Ask about this" })).toBeNull();
  });

  it("says when a component's dataset has rows left out, in every component that uses it", async () => {
    const api = fakeApi({
      runDataset: async (_app, dataset) =>
        Promise.resolve(dataset === "cut" ? cutComparison : whole),
    });
    const { container } = render(
      <AppView app={app} theme={THEME} weekStart="monday" timezone="America/New_York" api={api} />,
    );
    const component = (id: string): HTMLElement => {
      const element = container.querySelector<HTMLElement>(`[data-component="${id}"]`);
      if (element === null) {
        throw new Error(`No component ${id}.`);
      }
      return element;
    };
    // Wait until both datasets have loaded.
    expect(await within(component("whole-kpi")).findByText("3")).toBeDefined();
    expect(await within(component("cut-kpi")).findByText(NOTICE)).toBeDefined();
    expect(within(component("cut-table")).getByText(NOTICE)).toBeDefined();
    expect(within(component("whole-kpi")).queryByText(NOTICE)).toBeNull();
    expect(screen.getAllByText(NOTICE)).toHaveLength(2);
  });
});

it("does not offer retry when the caller supplies no retry action", () => {
  render(<Loaded load={{ state: "failed", message: "Unavailable" }}>{() => null}</Loaded>);
  expect(screen.getByRole("alert").textContent).toBe("Couldn’t load this.Unavailable");
  expect(screen.queryByRole("button")).toBeNull();
});
