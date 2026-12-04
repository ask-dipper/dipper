// @vitest-environment happy-dom
// A section on an app's page (concept/apps.md#components): an editor renames it in place while the
// layout is edited, which ends in the op the agent calls.
import type { DraftView, LiveApp } from "@dipper/core/browser";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { draftView, fakeApi, liveApp, CALENDAR, THEME } from "../../../../test/client/fake-api.ts";
import { AppPage } from "./app-page.tsx";

const app = (title: string) =>
  ({
    id: "sales",
    title: "Weekly sales",
    layout: [{ id: "top", type: "section", title, at: { x: 0, y: 0, w: 12, h: 3 } }],
  }) satisfies DraftView["app"];

const PUBLISHED: LiveApp = liveApp(app("Sales"), { edit: true });

const RENAMED: DraftView = draftView(app("Orders"), {
  version: 1,
  changed: ["top"],
  changes: [
    { id: "c1", by: "maya@acme.com", at: "2026-11-10T17:30:00.000Z", summary: "update top" },
  ],
});

beforeEach(() => {
  window.history.replaceState(null, "", "/apps/sales");
});

it("renames a section from its text box, and starts the draft", async () => {
  const editApp = vi.fn(async () => Promise.resolve(RENAMED));
  const api = fakeApi({
    getApp: async () => Promise.resolve(PUBLISHED),
    theme: async () => Promise.resolve(THEME),
    calendar: async () => Promise.resolve(CALENDAR),
    listPins: async () => Promise.resolve([]),
    editApp,
  });
  render(<AppPage id="sales" api={api} />);
  expect(await screen.findByRole("heading", { level: 2, name: "Sales" })).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "Section title" })).toBeNull();
  fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
  const box = await screen.findByRole("textbox", { name: "Section title" });
  fireEvent.change(box, { target: { value: "Orders" } });
  fireEvent.blur(box);
  expect(editApp).toHaveBeenCalledExactlyOnceWith("sales", {
    op: "component.update",
    id: "top",
    set: { title: "Orders" },
  });
  expect((await screen.findByRole("complementary", { name: "Draft" })).textContent).toContain(
    "1 change",
  );
  expect(await screen.findByDisplayValue("Orders")).toBeTruthy();
});
