// What closes a Home window or dialog, and where the keyboard goes afterwards.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it } from "bun:test";
import { DESK_NOW, desktopApi } from "../../../../stories/sample-desktop.ts";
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
