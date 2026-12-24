// Editing Home by drag, by keyboard and in a note, while saves are slow or fail.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { DESK_NOW, desktopApi } from "../../../../stories/sample-desktop.ts";
import type { Api } from "../../api.ts";
import { HomePage } from "./home.tsx";

const show = (api: Api) => render(<HomePage api={api} now={DESK_NOW} name="Maya" />);
const placeOf = (element: HTMLElement) =>
  element.closest("[data-tile]")?.getAttribute("style") ?? "";

// happy-dom lays nothing out. A 1200 by 600 grid makes every cell 100 pixels square.
HTMLElement.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 1200, 600);
const PRIMARY = { pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0 };
const press = (element: Element, clientX: number, clientY: number) =>
  fireEvent.pointerDown(element, { ...PRIMARY, clientX, clientY });
function drop(element: Element, clientX: number, clientY: number): void {
  fireEvent.pointerMove(element, { ...PRIMARY, clientX, clientY });
  fireEvent.pointerUp(element, { ...PRIMARY, clientX, clientY });
}

const tick = async () => new Promise((resolve) => setTimeout(resolve, 0));

/** Saves wait for `release`. */
function slow() {
  const base = desktopApi();
  const versions: number[] = [];
  const waiting: (() => void)[] = [];
  const api = desktopApi(
    {},
    {
      getHomeLayout: base.getHomeLayout,
      editHomeLayout: async (previous, changes) => {
        versions.push(previous.version);
        await new Promise<void>((resolve) => waiting.push(resolve));
        return base.editHomeLayout(previous, changes);
      },
    },
  );
  const release = async (): Promise<void> =>
    act(async () => {
      await tick();
      waiting.shift()?.();
      await tick();
    });
  return { api, versions, release };
}

it("saves a drag that started before the last save finished", async () => {
  const { api, versions, release } = slow();
  show(api);
  const first = await screen.findByRole("button", { name: "Weekly sales app" });
  const second = screen.getByRole("button", { name: /^Returns app/ });
  fireEvent.keyDown(first, { key: "ArrowRight", altKey: true });
  press(second, 50, 250);
  await release();
  drop(second, 350, 250);
  await release();
  expect(versions).toEqual([0, 1]);
  expect(placeOf(first)).toContain("left: 8.33");
  expect(placeOf(second)).toContain("left: 25%");
});

it("keeps the pointer for the pressed item, so a widget’s frame can’t take it", async () => {
  show(desktopApi());
  const shortcut = await screen.findByRole("button", { name: "Weekly sales app" });
  press(shortcut, 50, 50);
  expect(shortcut.hasPointerCapture(1)).toBe(true);
});
