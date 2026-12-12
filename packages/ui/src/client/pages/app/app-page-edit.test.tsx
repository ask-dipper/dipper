// An app's page for an editor: undo of the person's own last change (concept/apps.md#layout).
import type { DraftView, LiveApp } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { fakeTimers, restoreClock, currentClock } from "../../../../../../scripts/test/clock.ts";
import type { Api } from "../../api.ts";
import { draftView, liveApp } from "../../../../test/client/fake-api.ts";
import { AppPage } from "./app-page.tsx";
import { appPageApi, kpiAt } from "../../../../test/client/pages/app-page-fixtures.ts";

/** Orders and New orders side by side, Orders this many columns wide. */
const row = (w: number) => [
  kpiAt("a", "Orders", { x: 0, y: 0, w, h: 8 }),
  kpiAt("b", "New orders", { x: w, y: 0, w: 12 - w, h: 8 }),
];

const APP = {
  id: "sales",
  title: "Weekly sales",
  datasets: { totals: { measures: ["orders.count"] } },
  layout: row(6),
} satisfies DraftView["app"];

const PUBLISHED: LiveApp = liveApp(APP, { edit: true });

/** The draft once Orders is eight columns wide. */
const RESIZED: DraftView = draftView(
  { ...APP, layout: row(8) },
  {
    version: 1,
    changed: ["a", "b"],
    changes: [
      { id: "c1", by: "maya@acme.com", at: "2026-11-10T17:30:00.000Z", summary: "resize Orders" },
    ],
  },
);

const pageApi = (commands: Partial<Api> = {}): Api => appPageApi(PUBLISHED, commands);

/** The page of an app whose draft already holds the resize. */
const drafted = (commands: Partial<Api> = {}): Api =>
  pageApi({
    getApp: async () =>
      Promise.resolve({
        ...PUBLISHED,
        draft: { version: 1, changes: 1, updatedAt: RESIZED.updatedAt, published: true },
      }),
    getDraft: async () => Promise.resolve(RESIZED),
    ...commands,
  });

/** How many columns the component's tile spans, as the grid places it. */
const columnsOf = (id: string): string | undefined =>
  document
    .querySelector<HTMLElement>(`[data-tile="${id}"]`)
    ?.style.getPropertyValue("--tile-columns");

beforeEach(() => {
  fakeTimers({ shouldAdvanceTime: true, toFake: ["Date"] });
  currentClock().setSystemTime(new Date("2026-11-10T18:00:00.000Z"));
  window.history.replaceState(null, "", "/apps/sales");
});
afterEach(() => {
  restoreClock();
});

describe("undo", () => {
  const undone = draftView(APP, { version: 2 });

  it("takes out the person's own last change from the heading", async () => {
    const undoChange = vi.fn(async () => Promise.resolve(undone));
    render(<AppPage id="sales" api={drafted({ undoChange })} />);
    const banner = await screen.findByRole("complementary", { name: "Draft" });
    fireEvent.click(within(banner).getByRole("button", { name: "Undo" }));
    expect(undoChange).toHaveBeenCalledWith("sales");
    await waitFor(() => {
      expect(within(banner).queryByRole("button", { name: "Undo" })).toBeNull();
    });
    await waitFor(() => {
      expect(columnsOf("a")).toBe("1 / span 6");
    });
  });

  it("undoes on Ctrl+Z, but not while typing in a field or with nothing to undo", async () => {
    const undoChange = vi.fn(async () => Promise.resolve(undone));
    render(<AppPage id="sales" api={drafted({ undoChange })} />);
    await screen.findByRole("complementary", { name: "Draft" });
    const field = document.body.appendChild(document.createElement("input"));
    fireEvent.keyDown(field, { key: "z", ctrlKey: true });
    fireEvent.keyDown(window, { key: "z", ctrlKey: true, shiftKey: true });
    expect(undoChange).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(undoChange).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    });
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(undoChange).toHaveBeenCalledTimes(1);
    field.remove();
  });

  it("undoes on a Ctrl+Z pressed the moment the draft shows", async () => {
    const undoChange = vi.fn(async () => Promise.resolve(undone));
    // Presses in the microtask right after React puts the banner on screen, before the macrotask
    // in which React runs passive effects: the moment findByRole can hand the page to a test.
    const watch = new MutationObserver(() => {
      if (screen.queryByRole("complementary", { name: "Draft" }) !== null) {
        watch.disconnect();
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true }));
      }
    });
    watch.observe(document.body, { childList: true, subtree: true });
    render(<AppPage id="sales" api={drafted({ undoChange })} />);
    await screen.findByRole("complementary", { name: "Draft" });
    watch.disconnect();
    expect(undoChange).toHaveBeenCalledTimes(1);
  });

  it("sends one undo for two quick Ctrl+Z presses", async () => {
    const pending = Promise.withResolvers<DraftView>();
    const undoChange = vi.fn(async () => pending.promise);
    render(<AppPage id="sales" api={drafted({ undoChange })} />);
    await screen.findByRole("complementary", { name: "Draft" });
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(undoChange).toHaveBeenCalledTimes(1);
    pending.resolve(undone);
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    });
    expect(undoChange).toHaveBeenCalledTimes(1);
  });
});
