// Turning layout editing on and off on an app's page (concept/apps.md#layout): off until the
// editor asks for it, and already on when the app has a draft.
import type { DraftView, LiveApp } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { fakeTimers, restoreClock, currentClock } from "../../../../../../scripts/test/clock.ts";
import type { Api } from "../../api.ts";
import { draftView, liveApp } from "../../../../test/client/fake-api.ts";
import { AppPage } from "./app-page.tsx";
import { appPageApi, kpiAt } from "../../../../test/client/pages/app-page-fixtures.ts";

const kpi = (id: string, title: string, x: number) => kpiAt(id, title, { x, y: 0, w: 6, h: 8 });

const APP = {
  id: "sales",
  title: "Weekly sales",
  datasets: { totals: { measures: ["orders.count"] } },
  layout: [kpi("a", "Orders", 0), kpi("b", "New orders", 6)],
} satisfies DraftView["app"];

const PUBLISHED: LiveApp = liveApp(APP, { edit: true });

const DRAFT: DraftView = draftView(APP, {
  version: 1,
  changed: ["a"],
  changes: [
    { id: "c1", by: "maya@acme.com", at: "2026-11-10T17:30:00.000Z", summary: "resize Orders" },
  ],
});

const pageApi = (commands: Partial<Api> = {}): Api => appPageApi(PUBLISHED, commands);

/** The components marked as ones an editor can move and resize. */
const editable = (): number => document.querySelectorAll("[data-tile][data-editable]").length;

beforeEach(() => {
  fakeTimers({ shouldAdvanceTime: true, toFake: ["Date"] });
  currentClock().setSystemTime(new Date("2026-11-10T18:00:00.000Z"));
  window.history.replaceState(null, "", "/apps/sales");
});
afterEach(() => {
  restoreClock();
});

describe("the layout's edit mode", () => {
  it("marks no component editable until an editor asks to edit, and none again once done", async () => {
    render(<AppPage id="sales" api={pageApi()} />);
    const edit = await screen.findByRole("button", { name: "Edit" });
    expect(editable()).toBe(0);
    fireEvent.click(edit);
    expect(editable()).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "Done editing" }));
    expect(editable()).toBe(0);
    expect(screen.getByRole("button", { name: "Edit" })).toBeDefined();
  });

  it("opens an app that has a draft with editing already on", async () => {
    const api = pageApi({
      getApp: async () =>
        Promise.resolve({
          ...PUBLISHED,
          draft: { version: 1, changes: 1, updatedAt: DRAFT.updatedAt, published: true },
        }),
      getDraft: async () => Promise.resolve(DRAFT),
    });
    render(<AppPage id="sales" api={api} />);
    expect(await screen.findByRole("button", { name: "Done editing" })).toBeDefined();
    expect(editable()).toBe(2);
  });

  it("turns editing off when the draft is discarded", async () => {
    const discardDraft = vi.fn(async () => Promise.resolve());
    const api = pageApi({
      getApp: async () =>
        Promise.resolve({
          ...PUBLISHED,
          draft: { version: 1, changes: 1, updatedAt: DRAFT.updatedAt, published: true },
        }),
      getDraft: async () => Promise.resolve(DRAFT),
      discardDraft,
    });
    render(<AppPage id="sales" api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: "Review" }));
    fireEvent.click(await screen.findByRole("button", { name: "Discard draft…" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Discard/ }));
    await waitFor(() => {
      expect(screen.queryByRole("complementary", { name: "Draft" })).toBeNull();
    });
    await waitFor(() => {
      expect(editable()).toBe(0);
    });
  });

  it("puts Edit and Done in the heading's row, not with the filters", async () => {
    render(<AppPage id="sales" api={pageApi()} />);
    const edit = await screen.findByRole("button", { name: "Edit" });
    expect(edit.closest("header")).not.toBeNull();
    fireEvent.click(edit);
    const done = screen.getByRole("button", { name: "Done editing" });
    expect(done.closest("header")).not.toBeNull();
    expect(document.querySelector("[data-tools]")?.contains(done)).not.toBe(true);
  });

  it("puts Done beside a draft's Publish", async () => {
    const api = pageApi({
      getApp: async () =>
        Promise.resolve({
          ...PUBLISHED,
          draft: { version: 1, changes: 1, updatedAt: DRAFT.updatedAt, published: true },
        }),
      getDraft: async () => Promise.resolve(DRAFT),
    });
    render(<AppPage id="sales" api={api} />);
    const draft = await screen.findByRole("complementary", { name: "Draft" });
    const buttons = within(draft)
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(buttons.slice(-2)).toEqual(["Done", "Publish 1 change"]);
  });

  it("offers a viewer no way to edit", async () => {
    const api = pageApi({ getApp: async () => Promise.resolve(liveApp(APP)) });
    render(<AppPage id="sales" api={api} />);
    expect(await screen.findByText("Orders")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(editable()).toBe(0);
  });
});
