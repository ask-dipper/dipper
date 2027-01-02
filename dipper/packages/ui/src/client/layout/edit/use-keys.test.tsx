import type { App } from "@dipper/core/browser";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import type { SendOp } from "../../data/app-edit.ts";
import { PageProvider } from "../../page.ts";
import { Layout } from "../layout.tsx";
import { previewOp } from "./preview.ts";

function notes(w: number, h: number): App {
  return {
    id: "sales",
    title: "Sales",
    layout: [{ id: "note", type: "markdown", text: "Hi", at: { x: 0, y: 0, w, h } }],
  };
}

function editing() {
  const app = notes(4, 8);
  const edit = vi.fn<SendOp>();
  render(
    <PageProvider
      value={{
        app,
        api: fakeApi({}),
        datasets: new Map(),
        inputs: {},
        slotMap: {},
        weekStart: "monday",
        timezone: "America/New_York",
      }}
    >
      <Layout layout={app.layout} edit={edit} />
    </PageProvider>,
  );
  return edit;
}

function resize(name: RegExp, key: string) {
  const edit = editing();
  fireEvent.keyDown(screen.getByRole("separator", { name }), { key });
  expect(edit).toHaveBeenCalledTimes(1);
  const op = edit.mock.calls[0]?.[0];
  if (op === undefined) {
    throw new Error("The handle didn't send a resize.");
  }
  return op;
}

it("widens a card from the keyboard without undoing another editor's height change", () => {
  const op = resize(/right edge/, "ArrowRight");
  expect(previewOp(notes(4, 12), op)).toEqual(notes(5, 12));
  expect(op).toEqual({ op: "layout.resize", id: "note", w: 5 });
});

it("makes a card taller from the keyboard without undoing another editor's width change", () => {
  const op = resize(/bottom edge/, "ArrowDown");
  expect(previewOp(notes(6, 8), op)).toEqual(notes(6, 10));
  expect(op).toEqual({ op: "layout.resize", id: "note", h: 10 });
});

it("announces a blocked move without sending an edit", () => {
  const edit = editing();
  fireEvent.keyDown(screen.getByRole("button", { name: "Move note" }), { key: "ArrowLeft" });
  expect(edit).not.toHaveBeenCalled();
  const announcement = screen.getByText("note can't go further that way.");
  expect(announcement.getAttribute("role")).toBe("status");
});

it.each([{ altKey: true }, { ctrlKey: true }, { metaKey: true }])(
  "leaves an arrow key with %j to the browser",
  (held) => {
    const edit = editing();
    const handle = screen.getByRole("separator", { name: /right edge/ });
    // True while nothing took the key from the browser, whose Alt+Left goes back a page.
    expect(fireEvent.keyDown(handle, { key: "ArrowRight", ...held })).toBe(true);
    expect(edit).not.toHaveBeenCalled();
  },
);
