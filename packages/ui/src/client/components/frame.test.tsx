import type { App, DatasetResult } from "@dipper/core/browser";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "bun:test";
import { startsDrag } from "../layout/edit/handle.ts";
import { InspectionProvider, type Inspector } from "../inspection.tsx";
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

/** Opens a card's "⋯" menu, picks an item, and lets Radix finish closing the menu. */
async function pickAction(trigger: HTMLElement, item: string): Promise<void> {
  fireEvent.keyDown(trigger, { key: "Enter" });
  const menuItem = await screen.findByRole("menuitem", { name: item });
  fireEvent.click(menuItem);
  await new Promise((resolve) => setTimeout(resolve, 0));
}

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
    const trigger = await screen.findByRole("button", { name: "Actions for Orders" });
    expect(startsDrag(trigger, container)).toBe(false);
    await pickAction(trigger, "Ask about this");
    expect(askAbout).toHaveBeenCalledWith({ id: "orders", title: "Orders" });
    rerender(view({ ...app, layout: { fill: { id: "orders", type: "table", dataset: "whole" } } }));
    await pickAction(
      await screen.findByRole("button", { name: "Actions for Orders Count" }),
      "Ask about this",
    );
    expect(askAbout).toHaveBeenLastCalledWith({ id: "orders", title: "Orders Count" });
  });

  it("folds Context into the hover-revealed card actions menu", async () => {
    const inspect = vi.fn();
    const inspector: Inspector = {
      id: undefined,
      reading: false,
      inspect,
      previous: undefined,
      follow: vi.fn(),
      close: vi.fn(),
      read: vi.fn(),
      ask: undefined,
    };
    const api = fakeApi({ runDataset: async () => Promise.resolve(whole) });
    const titled: App = {
      ...app,
      layout: { fill: { id: "orders", type: "table", dataset: "whole", title: "Orders" } },
    };
    render(
      <InspectionProvider value={inspector}>
        <AppView
          app={titled}
          theme={THEME}
          weekStart="monday"
          timezone="America/New_York"
          api={api}
        />
      </InspectionProvider>,
    );
    const trigger = await screen.findByRole("button", { name: "Actions for Orders" });
    // Hidden at rest on hover-capable devices so cards don't show stray buttons.
    expect(trigger.parentElement?.className).toContain("[@media(hover:hover)]:opacity-0");
    await pickAction(trigger, "Context");
    expect(inspect).toHaveBeenCalledWith("component:sales:orders");
  });

  it("keeps focus in the chat composer after Ask about this, and returns it on Escape", async () => {
    const composer = document.createElement("textarea");
    document.body.append(composer);
    try {
      const askAbout = vi.fn(() => {
        composer.focus();
      });
      const api = fakeApi({ runDataset: async () => Promise.resolve(whole) });
      const titled: App = {
        ...app,
        layout: { fill: { id: "orders", type: "table", dataset: "whole", title: "Orders" } },
      };
      const chat = { conversations: [], ask: vi.fn(), open: vi.fn(), askAbout };
      render(
        <PageChatProvider value={chat}>
          <AppView
            app={titled}
            theme={THEME}
            weekStart="monday"
            timezone="America/New_York"
            api={api}
          />
        </PageChatProvider>,
      );
      const trigger = await screen.findByRole("button", { name: "Actions for Orders" });
      trigger.focus();
      fireEvent.keyDown(trigger, { key: "Enter" });
      await screen.findByRole("menuitem", { name: "Ask about this" });
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(document.activeElement).toBe(trigger);

      await pickAction(trigger, "Ask about this");
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(document.activeElement).toBe(composer);
    } finally {
      composer.remove();
    }
  });

  it("returns focus to the card actions button when Alert me is dismissed", async () => {
    const api = fakeApi({
      runDataset: async () => Promise.resolve(whole),
      alertFromDataset: async () => new Promise(() => undefined),
      previewAlert: async () => new Promise(() => undefined),
      createAlert: async () => new Promise(() => undefined),
    });
    const titled: App = {
      ...app,
      layout: { fill: { id: "orders", type: "table", dataset: "whole", title: "Orders" } },
    };
    render(
      <AppView
        app={titled}
        theme={THEME}
        weekStart="monday"
        timezone="America/New_York"
        api={api}
      />,
    );
    const trigger = await screen.findByRole("button", { name: "Actions for Orders" });
    await pickAction(trigger, "Alert me");
    const close = await screen.findByRole("button", { name: "Close" });
    fireEvent.click(close);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.activeElement).toBe(trigger);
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
    await pickAction(screen.getByRole("button", { name: "Card actions" }), "Ask about this");
    expect(chat.askAbout).toHaveBeenCalledWith({ id: "trend", title: "trend" });
  });

  it("has no Ask about this where there is no chat", async () => {
    const api = fakeApi({ runDataset: async () => Promise.resolve(whole) });
    render(
      <AppView app={app} theme={THEME} weekStart="monday" timezone="America/New_York" api={api} />,
    );
    await screen.findAllByText(/./);
    const trigger = screen.getAllByRole("button", { name: /^Actions for / })[0];
    if (trigger === undefined) {
      throw new Error("Expected a card actions button.");
    }
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(screen.queryByRole("menuitem", { name: "Ask about this" })).toBeNull();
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
