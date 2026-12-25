import { afterEach, expect, it, vi } from "bun:test";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { appSummary } from "../../../test/client/fake-api.ts";
import { api } from "../api.ts";
import type { MenuCallbacks } from "./types.ts";
import { MenuDialog } from "./dialogs.tsx";

const real = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = real;
});

function openDetails() {
  const app = appSummary("sales", "Weekly sales", {
    description: "Sales by week",
    icon: "tag",
    color: "sky",
  });
  const requests: unknown[] = [];
  globalThis.fetch = async (path, init) => {
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body;
    requests.push({ path, body });
    return Promise.resolve(Response.json({ ok: true, result: app }));
  };
  const preview = vi.fn();
  const onClose = vi.fn();
  const callbacks: MenuCallbacks = {
    onSet: async (patch, save) => {
      preview(patch(app));
      await save();
    },
    onChanged: vi.fn(),
    onPinned: vi.fn(),
    onArchived: vi.fn(),
  };
  render(
    <MenuDialog
      dialog={{ kind: "details", app, callbacks }}
      api={api}
      notify={vi.fn()}
      onClose={onClose}
      returnFocusTo={{ current: null }}
    />,
  );
  edit("Search icons", "shopping cart");
  const save = screen.getByText("Save");
  return { save, requests, app, preview, onClose };
}

const edit = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const pick = (name: string) => fireEvent.click(screen.getByTitle(name));

it("saves all four app details together and rejects a blank name", async () => {
  const { save, requests, app, preview, onClose } = openDetails();
  expect(save.hasAttribute("disabled")).toBe(true);
  edit("Name", "   ");
  edit("Description", " Daily totals ");
  pick("Teal");
  pick("Shopping cart");
  expect(save.hasAttribute("disabled")).toBe(true);
  edit("Name", " Daily sales ");
  fireEvent.click(save);
  await waitFor(() => {
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  const details = {
    title: "Daily sales",
    description: "Daily totals",
    icon: "shopping-cart",
    color: "teal",
  };
  expect(requests).toEqual([{ path: "/api/commands/app.set", body: { app: "sales", ...details } }]);
  expect(preview).toHaveBeenCalledWith({ ...app, ...details });
});

it("clears description and color while leaving other details untouched", async () => {
  const { save, requests, onClose } = openDetails();
  edit("Description", " ");
  pick("No color");
  fireEvent.click(save);
  await waitFor(() => {
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  expect(requests).toEqual([
    { path: "/api/commands/app.set", body: { app: "sales", description: null, color: null } },
  ]);
});
