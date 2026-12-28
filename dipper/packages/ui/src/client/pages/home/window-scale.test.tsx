// A big screen scales up Home's windows, and a drag still keeps to the pointer.
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { DESK_NOW, desktopApi } from "../../../../stories/sample-desktop.ts";
import { HomePage } from "./home.tsx";

// happy-dom lays nothing out. This is room enough for the most Home scales up, 1.5 times.
Object.defineProperties(HTMLElement.prototype, {
  clientWidth: { configurable: true, get: () => 2400 },
  clientHeight: { configurable: true, get: () => 1300 },
});
// Animations cut off by the cleanup reject in happy-dom.
const matchMedia = window.matchMedia.bind(window);
window.matchMedia = (query) => matchMedia(query.includes("prefers-reduced-motion") ? "all" : query);

it("scales a window with Home, and moves it as far as the pointer goes on the screen", async () => {
  render(<HomePage api={desktopApi()} now={DESK_NOW} />);
  fireEvent.click(await screen.findByTitle("Weekly sales"));
  const opened = await screen.findByRole("dialog", { name: "Weekly sales" });
  expect(opened.parentElement?.style.zoom).toBe("1.5");

  const left = Number.parseFloat(opened.style.left);
  const top = Number.parseFloat(opened.style.top);
  const at = { pointerId: 1, isPrimary: true, button: 0 };
  fireEvent.pointerDown(screen.getByRole("heading", { name: "Weekly sales", level: 2 }), {
    ...at,
    clientX: 900,
    clientY: 300,
  });
  fireEvent.pointerMove(document, { ...at, clientX: 1050, clientY: 360 });
  expect(Number.parseFloat(opened.style.left) - left).toBe(100);
  expect(Number.parseFloat(opened.style.top) - top).toBe(40);
  fireEvent.pointerUp(document, { ...at, clientX: 1050, clientY: 360 });
});
