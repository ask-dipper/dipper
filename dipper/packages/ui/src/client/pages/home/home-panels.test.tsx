// What closes a Home window or dialog, and where the keyboard goes afterwards.
import { arrange } from "@dipper/core/browser";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it } from "bun:test";
import { DESK_NOW, desktopApi, sampleLayout } from "../../../../stories/sample-desktop.ts";
import type { Api } from "../../api.ts";
import { HomePage } from "./home.tsx";

const show = (api: Api) =>
  render(
    <>
      <HomePage api={api} now={DESK_NOW} name="Maya" />
      <aside aria-label="Ask Dipper">
        <button type="button">Send</button>
      </aside>
    </>,
  );
const press = (element: Element): void => {
  // A press that never ends opens the item's menu.
  fireEvent.pointerDown(element);
  fireEvent.pointerUp(element);
  fireEvent.click(element);
};
const focused = () => document.activeElement?.closest("[data-tile]")?.getAttribute("data-tile");

// happy-dom lays nothing out, and Home opens a window only on a stage with some size.
Object.defineProperties(HTMLElement.prototype, {
  clientWidth: { configurable: true, get: () => 1200 },
  clientHeight: { configurable: true, get: () => 800 },
});
const matchMedia = window.matchMedia.bind(window);
window.matchMedia = (query) => matchMedia(query.includes("prefers-reduced-motion") ? "all" : query);

it("keeps a window open for a click in the chat, and closes it for a click on Home", async () => {
  show(desktopApi());
  press(await screen.findByRole("button", { name: "Weekly sales app" }));
  await screen.findByRole("button", { name: "Close window" });
  press(screen.getByRole("button", { name: "Send" }));
  // Long enough for a closed window to go.
  await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(screen.queryByRole("button", { name: "Close window" })).not.toBeNull();
  press(screen.getByRole("main", { name: "Home" }));
  await waitFor(() => {
    expect(screen.queryByRole("button", { name: "Close window" })).toBeNull();
  });
});

async function renameFromMenu(name: string): Promise<void> {
  const options = await screen.findByRole("button", { name: `Options for ${name}` });
  options.focus();
  fireEvent.keyDown(options, { key: "Enter" });
  const rename = await screen.findByRole("menuitem", { name: "Rename on Home" });
  rename.focus();
  fireEvent.click(rename);
  await screen.findByRole("textbox", { name: "Name" });
}

it("returns the keyboard to the item when a dialog from its menu closes", async () => {
  show(desktopApi());
  await renameFromMenu("Weekly sales");
  fireEvent.keyDown(screen.getByRole("textbox", { name: "Name" }), { key: "Escape" });
  await waitFor(() => {
    expect(focused()).toBe("pin-1");
  });
});

it("returns the keyboard to the folder for a shortcut inside it", async () => {
  const layout = arrange(sampleLayout(), { op: "file", id: "pin-3", into: "pin-1" });
  const folder = layout.items.find((item) => item.kind === "folder");
  show(desktopApi({ layout }));
  press(await screen.findByRole("button", { name: /folder, 3 waiting$/ }));
  await renameFromMenu("Weekly sales");
  fireEvent.keyDown(screen.getByRole("textbox", { name: "Name" }), { key: "Escape" });
  await waitFor(() => {
    expect(focused()).toBe(folder?.id ?? "no folder");
  });
});

it("moves the keyboard to Add when the item itself was removed", async () => {
  const layout = arrange(sampleLayout(), {
    op: "add",
    item: { kind: "note", text: "Keep", id: "memo" },
  });
  show(desktopApi({ layout }));
  const box = await screen.findByRole("group", { name: "Note widget" });
  box.focus();
  fireEvent.keyDown(box, { key: "Delete" });
  const remove = await screen.findByRole("button", { name: "Remove from Home" });
  remove.focus();
  fireEvent.click(remove);
  await waitFor(() => {
    expect(document.activeElement?.textContent).toBe("Add");
  });
});

it("reads the period and the layout again with the numbers", async () => {
  const base = desktopApi();
  let last = "2026-11-05";
  let layouts = 0;
  const api = desktopApi(
    {},
    {
      getHomeLayout: async () => {
        layouts += 1;
        return base.getHomeLayout();
      },
      listHomeMetrics: async () => {
        const home = await base.listHomeMetrics();
        return { ...home, period: { ...home.period, current: { first: "2026-10-30", last } } };
      },
    },
  );
  show(api);
  const refresh = await screen.findByRole("button", { name: "Refresh the numbers" });
  await screen.findByTitle(/Oct 30.+Nov 5/);
  last = "2026-11-06";
  fireEvent.click(refresh);
  await screen.findByTitle(/Oct 30.+Nov 6/);
  expect(layouts).toBe(2);
});
