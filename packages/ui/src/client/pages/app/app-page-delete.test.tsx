// @vitest-environment happy-dom
import type { App } from "@dipper/core/browser";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import { draftView, liveApp } from "../../../../test/client/fake-api.ts";
import {
  menuOf,
  pageApi,
  sentOps,
  startEditing,
} from "../../../../test/client/pages/hand-edit-page.tsx";
import { ApiError } from "../../api.ts";
import { AppPage } from "./app-page.tsx";

const note = { id: "notes", type: "markdown", title: "Notes", text: "Read me." } as const;
const card = { ...note, at: { x: 0, y: 3, w: 12, h: 6 } };
const section = {
  id: "more",
  type: "section",
  title: "More",
  at: { x: 0, y: 0, w: 12, h: 3 },
} as const;
const app = { id: "sales", title: "Weekly sales", layout: [section, card] } satisfies App;

beforeEach(() => {
  window.history.replaceState(null, "", "/apps/sales");
});

it("deletes the last card once and restores it with Undo without reopening Edit", async () => {
  const one = { ...app, layout: [{ ...card, at: { ...card.at, y: 0 } }] };
  const editApp = sentOps().mockResolvedValue(
    draftView(
      { ...one, layout: [] },
      {
        changes: [
          {
            id: "c1",
            by: "maya@acme.com",
            at: "2026-11-10T17:30:00.000Z",
            summary: "remove Notes",
          },
        ],
      },
    ),
  );
  const undoChange = async () => Promise.resolve(draftView(one, { version: 2 }));
  render(<AppPage id="sales" api={pageApi({ editApp, undoChange }, one)} />);
  await startEditing();
  const menu = await menuOf("Notes");
  const button = within(menu).getByRole("button", { name: /Delete/ });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(await screen.findByText("Nothing here yet")).toBeDefined();
  expect(editApp).toHaveBeenCalledExactlyOnceWith("sales", { op: "component.remove", id: "notes" });
  expect(menu.isConnected).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(await screen.findByText("Read me.")).toBeDefined();
  expect(screen.queryByRole("complementary", { name: "Edit Notes" })).toBeNull();
});

it("removes a section without deleting the card below it", async () => {
  const editApp = sentOps({ ...app, layout: [card] });
  render(<AppPage id="sales" api={pageApi({ editApp }, app)} />);
  await startEditing();
  fireEvent.click(screen.getByRole("button", { name: "Delete section More" }));
  expect(await screen.findByRole("complementary", { name: "Draft" })).toBeDefined();
  expect(editApp).toHaveBeenCalledExactlyOnceWith("sales", { op: "component.remove", id: "more" });
  expect(screen.queryByRole("textbox", { name: "Section title" })).toBeNull();
  expect(screen.getByText("Read me.")).toBeDefined();
});

it("keeps the chart and reports a refused deletion", async () => {
  const editApp = sentOps().mockRejectedValue(new ApiError("Cannot remove this chart"));
  render(<AppPage id="sales" api={pageApi({ editApp })} />);
  await startEditing();
  fireEvent.click(within(await menuOf("By status")).getByRole("button", { name: "Delete chart" }));
  expect(await screen.findByText(/Cannot remove this chart/)).toBeDefined();
  expect(screen.getByRole("button", { name: "Edit By status" })).toBeDefined();
});

it.each([true, false])("offers no deletion in read mode (edit permission: %s)", async (edit) => {
  const getApp = async () => Promise.resolve(liveApp(app, { edit }));
  render(<AppPage id="sales" api={pageApi({ getApp }, app)} />);
  expect(await screen.findByText("More")).toBeDefined();
  expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Edit Notes" })).toBeNull();
});

it("keeps deletion out of a full-page component's Edit menu", async () => {
  render(<AppPage id="sales" api={pageApi({}, { ...app, layout: { fill: note } })} />);
  await startEditing();
  expect(within(await menuOf("Notes")).queryByRole("button", { name: /Delete/ })).toBeNull();
});
